import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import { duckdbFiles } from "./scripts/duckdb-files";
import { preloadGraph } from "./scripts/preload-graph";

// The build ships the schemas, so that a page, the guide, and trebi can link to them.
const schema: Plugin = {
	name: "trebi-schemas",
	generateBundle() {
		for (const fileName of ["trebi-chart-1.schema.json", "t-bars.schema.json"]) {
			this.emitFile({ type: "asset", fileName, source: readFileSync(`schema/${fileName}`) });
		}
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

// Five entries with stable names, and hashed chunks. The entries get a short max-age and
// the chunks are immutable. preload.json holds the import graph for modulepreload tags.
export default defineConfig({
	plugins: [schema, viewer, duckdbFiles(), preloadGraph()],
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
