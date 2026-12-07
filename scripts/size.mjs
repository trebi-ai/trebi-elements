// Budget gate. Each entry counts with the chunks that it imports at load time.
// A chunk that only a dynamic import() loads (chart, DuckDB) does not count.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "dist");

// Limits in bytes of gzip output.
const budgets = {
	"trebi.js": 12 * 1024,
	"index.js": 60 * 1024,
	// The doc viewer imports the elements, so its figure holds them too.
	"doc.js": 60 * 1024,
	// The canvas viewer imports no elements. It holds Play.
	"canvas.js": 10 * 1024,
	// Each board page of a canvas loads it.
	"board.js": 1024,
};

const STATIC_IMPORT = /(?:^|[;}\s])(?:import|export)\s*(?:[^"'();]*?\bfrom\s*)?["']([^"']+)["']/g;

function staticClosure(entry, dist) {
	const seen = new Set();
	const visit = (file) => {
		if (seen.has(file)) return;
		seen.add(file);
		const src = readFileSync(path.join(dist, file), "utf8");
		for (const m of src.matchAll(STATIC_IMPORT)) {
			const spec = m[1];
			if (!spec.startsWith(".")) continue;
			visit(path.normalize(path.join(path.dirname(file), spec)));
		}
	};
	visit(entry);
	return [...seen];
}

const gz = (f, dir = dist) => gzipSync(readFileSync(path.join(dir, f)), { level: 9 }).length;

// The chunks that only a dynamic import() loads. ECharts is here. A page loads the forms that it draws.
const LAZY_LIMIT = 320 * 1024;

// The lazy chunks with their own limit. A page that reads data loads hyparquet. Only a t-query
// with sql loads DuckDB. A t-markdown loads the Markdown parser and the sanitizer.
const dataChunks = {
	"chunks/markdown-": 24 * 1024,
	"chunks/hyparquet-": 32 * 1024,
	"chunks/duckdb-": 64 * 1024,
};

// The files that DuckDB loads from assets/. The limits are gzip sizes in bytes.
const dataAssets = {
	"duckdb-eh-": ["wasm", 8.6 * 1024 * 1024],
	"duckdb-browser-eh.worker-": ["js", 200 * 1024],
};
const extensionLimit = 800 * 1024;

let failed = false;
const report = (name, bytes, limit, count) => {
	const ok = bytes <= limit;
	failed ||= !ok;
	console.log(
		`${ok ? "ok  " : "FAIL"} ${name}: ${(bytes / 1024).toFixed(2)} KB gz of ${(limit / 1024).toFixed(0)} KB (${count} file${count === 1 ? "" : "s"})`,
	);
};

const eager = new Set();
for (const [entry, limit] of Object.entries(budgets)) {
	const files = staticClosure(entry, dist);
	for (const f of files) eager.add(f);
	report(
		entry,
		files.reduce((sum, f) => sum + gz(f), 0),
		limit,
		files.length,
	);
}

const lazyAll = readdirSync(path.join(dist, "chunks"))
	.map((f) => `chunks/${f}`)
	.filter((f) => f.endsWith(".js") && !eager.has(f));
const isData = (f) => Object.keys(dataChunks).some((p) => f.startsWith(p));
for (const [prefix, limit] of Object.entries(dataChunks)) {
	const files = lazyAll.filter((f) => f.startsWith(prefix));
	if (files.length === 0) {
		console.log(`FAIL ${prefix}*: no chunk`);
		failed = true;
		continue;
	}
	report(
		prefix.replace(/-$/, ""),
		files.reduce((sum, f) => sum + gz(f), 0),
		limit,
		files.length,
	);
}
const assets = readdirSync(path.join(dist, "assets"));
for (const [prefix, [ext, limit]] of Object.entries(dataAssets)) {
	const file = assets.find((f) => f.startsWith(prefix) && f.endsWith(`.${ext}`));
	if (!file) {
		console.log(`FAIL assets/${prefix}*.${ext}: missing`);
		failed = true;
		continue;
	}
	report(`assets/${prefix.replace(/-$/, "")}`, gz(`assets/${file}`), limit, 1);
}
const extFile = path.join("assets/duckdb-ext/v1.5.4/wasm_eh/parquet.duckdb_extension.wasm");
if (existsSync(path.join(dist, extFile)))
	report("assets/parquet extension", gz(extFile), extensionLimit, 1);
else {
	console.log(`FAIL ${extFile}: missing`);
	failed = true;
}

const lazy = lazyAll.filter((f) => !isData(f));
report(
	"lazy chunks",
	lazy.reduce((sum, f) => sum + gz(f), 0),
	LAZY_LIMIT,
	lazy.length,
);
// The pack react@1. An entry counts with the chunks that it imports at load time, so React
// is in each figure. A page loads only the entries that it imports.
const reactDist = path.join(root, "dist-react");
const reactBudgets = {
	"boot.js": 60,
	"lucide-react.js": 260,
	"recharts.js": 195,
	"lodash.js": 40,
	"d3.js": 125,
	"mathjs.js": 275,
	"papaparse.js": 10,
	"xlsx.js": 195,
	"chartjs.js": 95,
	"ui/dialog.js": 100,
	"ui/select.js": 125,
	"ui/sonner.js": 75,
};
if (!existsSync(reactDist)) {
	console.log("FAIL dist-react/ is missing. Run pnpm build first.");
	failed = true;
} else {
	for (const [entry, limit] of Object.entries(reactBudgets)) {
		const files = staticClosure(entry, reactDist);
		report(
			`react@1 ${entry}`,
			files.reduce((sum, f) => sum + gz(f, reactDist), 0),
			limit * 1024,
			files.length,
		);
	}
	const all = [];
	const walk = (dir) => {
		for (const e of readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, e.name);
			if (e.isDirectory()) walk(full);
			else all.push(path.relative(reactDist, full));
		}
	};
	walk(reactDist);
	report(
		"react@1 total",
		all.reduce((sum, f) => sum + gz(f, reactDist), 0),
		1400 * 1024,
		all.length,
	);
	const vendor = path.join(root, "kits/react/vendor");
	const tailwind = readdirSync(vendor).find((f) => /^tailwind-.*\.js$/.test(f));
	report("react@1 tailwind.js", gz(tailwind, vendor), 135 * 1024, 1);
}

// The pack ssr@1. trebi loads chart.js in goja to draw a chart for a mail. No page loads it.
const ssrDist = path.join(root, "dist-ssr");
const ssrLimit = 256 * 1024;
if (!existsSync(path.join(ssrDist, "chart.js"))) {
	console.log("FAIL dist-ssr/chart.js is missing. Run pnpm build first.");
	failed = true;
} else report("ssr@1 chart.js", gz("chart.js", ssrDist), ssrLimit, 1);

process.exit(failed ? 1 : 0);
