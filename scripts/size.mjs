// Budget gate. Each entry counts with the chunks that it imports at load time.
// A chunk that only a dynamic import() loads (chart, DuckDB) does not count.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const dist = path.resolve(import.meta.dirname, "../dist");

// Limits in bytes of gzip output.
const budgets = {
	"trebi.js": 12 * 1024,
	"index.js": 60 * 1024,
};

const STATIC_IMPORT = /(?:^|[;}\s])(?:import|export)\s*(?:[^"'();]*?\bfrom\s*)?["']([^"']+)["']/g;

function staticClosure(entry) {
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

const gz = (f) => gzipSync(readFileSync(path.join(dist, f)), { level: 9 }).length;

// The chunks that only a dynamic import() loads. ECharts is here. A page loads the forms that it draws.
const LAZY_LIMIT = 320 * 1024;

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
	const files = staticClosure(entry);
	for (const f of files) eager.add(f);
	report(
		entry,
		files.reduce((sum, f) => sum + gz(f), 0),
		limit,
		files.length,
	);
}

const lazy = readdirSync(path.join(dist, "chunks"))
	.map((f) => `chunks/${f}`)
	.filter((f) => f.endsWith(".js") && !eager.has(f));
report(
	"lazy chunks",
	lazy.reduce((sum, f) => sum + gz(f), 0),
	LAZY_LIMIT,
	lazy.length,
);
process.exit(failed ? 1 : 0);
