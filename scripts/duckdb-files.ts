import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Plugin } from "vite";

const ID = "virtual:duckdb-files";
const require = createRequire(import.meta.url);

// DuckDB-WASM loads Parquet as an extension, and the engine asks for this exact path. The page
// cannot reach extensions.duckdb.org under its CSP, so the pack holds the file.
const EXTENSION = {
	path: "v1.5.4/wasm_eh/parquet.duckdb_extension.wasm",
	sha256: "4845705bbd69fc9ad52878d96a505c73cae4a6c509822079cc2413e5eb437f95",
};

/** The extension file. The first build downloads it, checks the digest, and keeps it. */
async function extensionFile(root: string): Promise<string> {
	const file = path.join(root, "node_modules/.cache/trebi-elements/duckdb", EXTENSION.path);
	const digest = (b: Buffer) => createHash("sha256").update(b).digest("hex");
	if (existsSync(file) && digest(readFileSync(file)) === EXTENSION.sha256) return file;
	const res = await fetch(`https://extensions.duckdb.org/${EXTENSION.path}`);
	if (!res.ok) throw new Error(`The DuckDB extension download failed: HTTP ${res.status}`);
	const body = Buffer.from(await res.arrayBuffer());
	if (digest(body) !== EXTENSION.sha256) {
		throw new Error("The DuckDB extension does not match its pinned digest");
	}
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, body);
	return file;
}

/**
 * Gives the URLs of the DuckDB WASM file, the worker script, and the folder of the Parquet
 * extension. A library build inlines assets as data: URLs, and a page cannot load those under
 * its CSP. So the build emits the files next to the chunks, and the dev server serves them
 * from node_modules.
 */
export function duckdbFiles(): Plugin {
	let serve = false;
	let root = process.cwd();
	const file = (name: string) => require.resolve(`@duckdb/duckdb-wasm/dist/${name}`);
	return {
		name: "trebi-duckdb-files",
		configResolved(config) {
			serve = config.command === "serve";
			root = config.root;
		},
		resolveId(id) {
			return id === ID ? `\0${ID}` : undefined;
		},
		async load(id) {
			if (id !== `\0${ID}`) return undefined;
			const names = { wasmUrl: "duckdb-eh.wasm", workerUrl: "duckdb-browser-eh.worker.js" };
			const lines = Object.entries(names).map(([key, name]) => {
				if (serve) return `export const ${key} = ${JSON.stringify(`/@fs${file(name)}`)};`;
				const ref = this.emitFile({ type: "asset", name, source: readFileSync(file(name)) });
				return `export const ${key} = import.meta.ROLLUP_FILE_URL_${ref};`;
			});
			const ext = await extensionFile(root);
			if (serve) {
				const dir = path.join(root, "node_modules/.cache/trebi-elements/duckdb");
				lines.push(`export const extensionsUrl = ${JSON.stringify(`/@fs${dir}`)};`);
			} else {
				const ref = this.emitFile({
					type: "asset",
					fileName: `assets/duckdb-ext/${EXTENSION.path}`,
					source: readFileSync(ext),
				});
				const rel = EXTENSION.path
					.split("/")
					.slice(1)
					.map(() => "..")
					.join("/");
				lines.push(
					`export const extensionsUrl = new URL(${JSON.stringify(rel)}, import.meta.ROLLUP_FILE_URL_${ref}).href.replace(/\\/$/, "");`,
				);
			}
			return lines.join("\n");
		},
	};
}
