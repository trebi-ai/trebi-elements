// Budget gate. Each entry counts with the chunks that it imports at load time.
// A chunk that only a dynamic import() loads (chart, DuckDB) does not count.
import { readFileSync } from "node:fs";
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

let failed = false;
for (const [entry, limit] of Object.entries(budgets)) {
	const files = staticClosure(entry);
	const bytes = files.reduce(
		(sum, f) => sum + gzipSync(readFileSync(path.join(dist, f)), { level: 9 }).length,
		0,
	);
	const ok = bytes <= limit;
	failed ||= !ok;
	console.log(
		`${ok ? "ok  " : "FAIL"} ${entry}: ${(bytes / 1024).toFixed(2)} KB gz of ${(limit / 1024).toFixed(0)} KB (${files.length} file${files.length === 1 ? "" : "s"})`,
	);
}
process.exit(failed ? 1 : 0);
