import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import { duckdbFiles } from "./scripts/duckdb-files";

// The build ships the chart schema, so that a page and the guide can link to it.
const schema: Plugin = {
	name: "trebi-chart-schema",
	generateBundle() {
		this.emitFile({
			type: "asset",
			fileName: "trebi-chart-1.schema.json",
			source: readFileSync("schema/trebi-chart-1.schema.json"),
		});
	},
};

// The viewer pages of a doc and of a canvas are static files. The daemon serves each one at
// the root of the content link of its type.
const viewer: Plugin = {
	name: "trebi-viewers",
	generateBundle() {
		for (const [fileName, src] of [
			["doc.html", "src/doc/doc.html"],
			["canvas.html", "src/canvas/canvas.html"],
		] as const) {
			this.emitFile({ type: "asset", fileName, source: readFileSync(src) });
		}
	},
};

// Five entries with stable names, and hashed chunks. The daemon serves the entries
// with no-cache and the chunks as immutable.
export default defineConfig({
	plugins: [schema, viewer, duckdbFiles()],
	// A library build keeps process.env. The page has no process, so ECharts would fail there.
	define: { "process.env.NODE_ENV": '"production"' },
	build: {
		target: "es2022",
		outDir: "dist",
		emptyOutDir: true,
		sourcemap: false,
		lib: {
			entry: {
				trebi: "src/runtime/trebi.ts",
				index: "src/index.ts",
				doc: "src/doc/doc.ts",
				canvas: "src/canvas/canvas.ts",
				board: "src/canvas/board.ts",
			},
			formats: ["es"],
			fileName: (_format, name) => `${name}.js`,
		},
		rollupOptions: {
			output: {
				chunkFileNames: "chunks/[name]-[hash].js",
				assetFileNames: "assets/[name]-[hash][extname]",
			},
		},
	},
});
