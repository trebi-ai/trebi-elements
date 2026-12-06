// A small stand-in for the trebi daemon. It serves the packed elements and react trees at
// /_t/<lib>@<major>/ and the pages of a test at /a/<id>/, with the headers of trebi.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { buildSync } from "esbuild";

const root = path.resolve(import.meta.dirname, "../..");

interface Manifest {
	files: Record<string, { sha256: string; encoding?: string; immutable: boolean }>;
}

const types: Record<string, string> = {
	".js": "text/javascript",
	".css": "text/css",
	".json": "application/json",
	".html": "text/html; charset=utf-8",
	".wasm": "application/wasm",
};

/** Mirrors artifacts.ContentCSP in trebi: the policy of a page and its files. */
export function contentCSP(origin: string, id: string): string {
	const base = `${origin}/a/${id}/`;
	const runtime = `${origin}/_t/`;
	const cdn =
		"https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://cdn.tailwindcss.com https://fonts.googleapis.com https://fonts.gstatic.com";
	return [
		"sandbox allow-scripts",
		"default-src 'none'",
		`script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' ${base} ${runtime} ${cdn}`,
		`style-src 'unsafe-inline' ${base} ${runtime} ${cdn}`,
		`font-src data: ${base} ${runtime} ${cdn}`,
		`img-src data: blob: ${base}`,
		`media-src data: blob: ${base}`,
		`worker-src blob: ${base} ${runtime}`,
		`connect-src ${base} ${runtime}`,
		"form-action 'none'",
		"base-uri 'none'",
		"frame-src 'none'",
	].join("; ");
}

/** The shell page of a React page. The trebi side builds the same HTML. */
export function shellPage(
	title: string,
	imports: Record<string, string>,
	extra: { head?: string; body?: string } = {},
): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<script type="importmap">${JSON.stringify({ imports })}</script>
<link rel="stylesheet" href="/_t/react@1/theme.css">
<link rel="stylesheet" href="__build/app.css">
<script src="/_t/react@1/tailwind.js"></script>
${extra.head ?? ""}
</head>
<body>
<div id="root"></div>
<script type="module">
import { mount } from "/_t/react@1/boot.js";
import * as page from "./__build/app.js";
mount(page, document.getElementById("root"));
</script>
${extra.body ?? ""}
</body>
</html>
`;
}

/** The compile step of trebi: bundle one file, keep every bare import for the import map. */
function compile(source: string, file: string): string {
	const loader = file.endsWith(".tsx") ? "tsx" : "jsx";
	const result = buildSync({
		stdin: { contents: source, loader, sourcefile: file, resolveDir: root },
		bundle: true,
		format: "esm",
		jsx: "automatic",
		packages: "external",
		write: false,
	});
	return result.outputFiles[0]?.text ?? "";
}

export interface PackServer {
	origin: string;
	close(): Promise<void>;
}

export async function startPackServer(packDir: string): Promise<PackServer> {
	const manifests = new Map<string, Manifest>();
	for (const tree of ["elements@1", "react@1"]) {
		manifests.set(
			tree,
			JSON.parse(readFileSync(path.join(packDir, tree, "manifest.json"), "utf8")),
		);
	}
	const imports = JSON.parse(
		readFileSync(path.join(packDir, "react@1/importmap.json"), "utf8"),
	).imports;
	const pages = new Map<string, Map<string, { body: Buffer | string; type: string }>>();
	let origin = "";

	const send = (
		res: ServerResponse,
		status: number,
		body: Buffer | string,
		headers: Record<string, string> = {},
	) => {
		res.writeHead(status, { "Access-Control-Allow-Origin": "*", ...headers });
		res.end(body);
	};

	const serveRuntime = (req: IncomingMessage, res: ServerResponse, tree: string, name: string) => {
		const entry = manifests.get(tree)?.files[name];
		if (!entry) return send(res, 404, "not found");
		let body = readFileSync(path.join(packDir, tree, name));
		const headers: Record<string, string> = {
			"Content-Type": types[path.extname(name)] ?? "application/octet-stream",
			"Cross-Origin-Resource-Policy": "cross-origin",
			"X-Content-Type-Options": "nosniff",
			"Cache-Control": entry.immutable ? "public, max-age=31536000, immutable" : "no-cache",
			ETag: `"${entry.sha256}"`,
		};
		if (entry.encoding === "gzip") {
			if (String(req.headers["accept-encoding"]).includes("gzip"))
				headers["Content-Encoding"] = "gzip";
			else body = gunzipSync(body);
		}
		send(res, 200, body, headers);
	};

	const servePage = (res: ServerResponse, id: string, name: string) => {
		const file = pages.get(id)?.get(name === "" ? "index.html" : name);
		if (!file) return send(res, 404, "not found");
		send(res, 200, file.body, {
			"Content-Type": file.type,
			"Content-Security-Policy": contentCSP(origin, id),
			"X-Content-Type-Options": "nosniff",
			"Cache-Control": "no-store",
		});
	};

	// POST /__pages/<id> {file, source}: compile a React page and keep its files.
	const register = (req: IncomingMessage, res: ServerResponse, id: string) => {
		const chunks: Buffer[] = [];
		req.on("data", (c: Buffer) => chunks.push(c));
		req.on("end", () => {
			try {
				const { file, source, head, body } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
				const files = new Map<string, { body: Buffer | string; type: string }>();
				files.set("index.html", {
					body: shellPage(file, imports, { head, body }),
					type: types[".html"] as string,
				});
				files.set("__build/app.js", { body: compile(source, file), type: types[".js"] as string });
				files.set("__build/app.css", { body: "", type: types[".css"] as string });
				pages.set(id, files);
				send(res, 200, "ok");
			} catch (err) {
				send(res, 422, String(err));
			}
		});
	};

	const server: Server = createServer((req, res) => {
		const url = new URL(req.url ?? "/", "http://x");
		if (req.method === "OPTIONS") {
			return send(res, 204, "", {
				"Access-Control-Allow-Headers": "*",
				"Access-Control-Allow-Methods": "*",
			});
		}
		let m = /^\/_t\/([^/]+)\/(.+)$/.exec(url.pathname);
		if (m) return serveRuntime(req, res, m[1] as string, decodeURIComponent(m[2] as string));
		m = /^\/a\/([^/]+)\/(.*)$/.exec(url.pathname);
		if (m) return servePage(res, m[1] as string, m[2] as string);
		m = /^\/__pages\/([^/]+)$/.exec(url.pathname);
		if (m && req.method === "POST") return register(req, res, m[1] as string);
		send(res, 404, "not found");
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	return { origin, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

/** Builds both packs and writes the embed tree to dir. */
export function buildPacks(dir: string): void {
	// vitest sets NODE_ENV=test. The build needs production.
	execFileSync("pnpm", ["build"], {
		cwd: root,
		stdio: "inherit",
		env: { ...process.env, NODE_ENV: "production" },
	});
	execFileSync(process.execPath, ["scripts/pack.mjs", "--out", dir], {
		cwd: root,
		stdio: "inherit",
	});
}
