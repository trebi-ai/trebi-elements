// Writes the embed tree that trebi vendors: one folder for each pack, named <lib>@<major>.
// Each folder has manifest.json. A file over 32 KiB is stored as gzip.
//
//   pnpm build && node scripts/pack.mjs [--version 1.2.3] [--out pack]
//
// Output: <out>/elements@1/, <out>/react@1/, <out>/ssr@1/, trebi-elements_<version>.tar.gz, SHA256SUMS, and
// <lib>-<major>.manifest.json, a copy of each manifest.json for the release files.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const flag = (name, fallback) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : fallback;
};

const version = flag(
	"version",
	JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version,
);
const out = path.resolve(root, flag("out", "pack"));
const GZIP_OVER = 32 * 1024;

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

function walk(dir, base = dir) {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const full = path.join(dir, e.name);
		return e.isDirectory()
			? walk(full, base)
			: [path.relative(base, full).split(path.sep).join("/")];
	});
}

/** Tailwind v3 browser build with the shadcn config after it, as one classic script. */
function tailwindScript() {
	const dir = path.join(root, "kits/react");
	const vendor = readdirSync(path.join(dir, "vendor")).find((f) => /^tailwind-.*\.js$/.test(f));
	if (!vendor) throw new Error("kits/react/vendor has no tailwind-<version>.js");
	return Buffer.concat([
		readFileSync(path.join(dir, "vendor", vendor)),
		Buffer.from("\n"),
		readFileSync(path.join(dir, "tailwind-config.js")),
	]);
}

function writePack(lib, major, sources, extra = {}) {
	const dir = path.join(out, `${lib}@${major}`);
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	for (const src of sources) cpSync(src, dir, { recursive: true });
	for (const [name, data] of Object.entries(extra)) {
		mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
		writeFileSync(path.join(dir, name), data);
	}
	const files = {};
	for (const name of walk(dir).sort()) {
		const file = path.join(dir, name);
		const raw = readFileSync(file);
		const entry = {
			sha256: sha256(raw),
			size: raw.length,
			immutable: name.startsWith("chunks/") || name.startsWith("assets/"),
		};
		if (raw.length > GZIP_OVER) {
			const packed = gzipSync(raw, { level: 9 });
			writeFileSync(file, packed);
			Object.assign(entry, {
				sha256: sha256(packed),
				raw_sha256: sha256(raw),
				size: packed.length,
				encoding: "gzip",
			});
		}
		files[name] = entry;
	}
	const manifest = `${JSON.stringify({ lib, major, version, files }, null, "\t")}\n`;
	writeFileSync(path.join(dir, "manifest.json"), manifest);
	// A release file name with "@" can change on GitHub. Trebi Cloud reads this copy.
	// It is not in SHA256SUMS, because vendor-elements.sh checks only the tarball.
	writeFileSync(path.join(out, `${lib}-${major}.manifest.json`), manifest);
	return { dir, files };
}

for (const d of ["dist", "dist-react", "dist-ssr"]) {
	if (!existsSync(path.join(root, d))) throw new Error(`${d}/ is missing. Run pnpm build first.`);
}

const reactSrc = path.join(root, "kits/react");
const elements = writePack("elements", "1", [path.join(root, "dist")]);
const react = writePack("react", "1", [path.join(root, "dist-react")], {
	"importmap.json": readFileSync(path.join(reactSrc, "importmap.json")),
	"theme.css": readFileSync(path.join(reactSrc, "theme.css")),
	"tailwind.js": tailwindScript(),
});
// trebi runs ssr@1/chart.js in goja. It is a separate pack, because a share uploads each file of elements@1.
const ssr = writePack("ssr", "1", [path.join(root, "dist-ssr")]);

// Each local entry of the import map must be a packed file.
const trees = { "elements@1": elements.files, "react@1": react.files, "ssr@1": ssr.files };
const imports = JSON.parse(readFileSync(path.join(reactSrc, "importmap.json"), "utf8")).imports;
for (const [name, url] of Object.entries(imports)) {
	const m = /^\/_t\/([^/]+)\/(.+)$/.exec(url);
	if (m && !trees[m[1]]?.[m[2]])
		throw new Error(`import map "${name}" names ${url}, which is not packed`);
}

// Each path of preload.json must be a packed file of elements@1.
const preload = JSON.parse(readFileSync(path.join(root, "dist/preload.json"), "utf8"));
for (const [group, lists] of [
	["entries", preload.entries],
	["lazy", preload.lazy],
]) {
	for (const [name, list] of Object.entries(lists)) {
		for (const file of list) {
			if (!elements.files[file])
				throw new Error(`preload.json ${group}["${name}"] names ${file}, which is not packed`);
		}
	}
}

const tarball = `trebi-elements_${version}.tar.gz`;
execFileSync(
	"tar",
	["-czf", path.join(out, tarball), "-C", out, "elements@1", "react@1", "ssr@1"],
	{
		env: { ...process.env, COPYFILE_DISABLE: "1" },
	},
);
writeFileSync(
	path.join(out, "SHA256SUMS"),
	`${sha256(readFileSync(path.join(out, tarball)))}  ${tarball}\n`,
);

for (const [name, files] of Object.entries(trees)) {
	const bytes = Object.values(files).reduce((n, f) => n + f.size, 0);
	console.log(
		`${name}: ${Object.keys(files).length} files, ${(bytes / 1024).toFixed(0)} KB stored`,
	);
}
console.log(`${tarball}: ${(statSync(path.join(out, tarball)).size / 1024).toFixed(0)} KB`);
