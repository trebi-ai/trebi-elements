import type { Plugin, Rollup } from "vite";

/**
 * The static import closure of each entry and of each lazy part, with paths relative to the
 * build root. Each list holds the file itself first. The daemon reads it to write
 * modulepreload tags for a viewer page.
 */
export interface PreloadGraph {
	v: 1;
	entries: Record<string, string[]>;
	lazy: Record<string, string[]>;
}

// The lazy parts and the module that a dynamic import() loads for each one.
const LAZY: Record<string, string> = {
	markdown: "src/markdown/markdown.ts",
	data: "src/data/hyparquet.ts",
	chart: "src/chart/forms/core.ts",
	duckdb: "src/data/duckdb.ts",
};

// Each mark of the chart spec, with the aliases of normalize in spec.ts, and its form module.
const FORMS: Record<string, string> = {
	line: "line",
	area: "line",
	bar: "bar",
	point: "point",
	rect: "rect",
	arc: "arc",
	funnel: "funnel",
	scatter: "point",
	heatmap: "rect",
	donut: "arc",
	histogram: "bar",
};

/** Builds the graph from the output of the build. A lazy module with no chunk throws. */
export function buildPreloadGraph(bundle: Rollup.OutputBundle): PreloadGraph {
	const chunks = Object.values(bundle).filter((c): c is Rollup.OutputChunk => c.type === "chunk");
	const byFile = new Map(chunks.map((c) => [c.fileName, c]));
	const closure = (file: string): string[] => {
		const seen = new Set<string>();
		const visit = (f: string) => {
			if (seen.has(f)) return;
			seen.add(f);
			for (const i of byFile.get(f)?.imports ?? []) visit(i);
		};
		visit(file);
		return [...seen];
	};
	const of = (src: string): string[] => {
		const c = chunks.find((c) => c.facadeModuleId?.replaceAll("\\", "/").endsWith(`/${src}`));
		if (!c) throw new Error(`preload graph: no chunk for ${src}`);
		return closure(c.fileName);
	};
	const entries: Record<string, string[]> = {};
	for (const c of chunks
		.filter((c) => c.isEntry)
		.sort((a, b) => (a.fileName < b.fileName ? -1 : 1)))
		entries[c.fileName] = closure(c.fileName);
	const lazy: Record<string, string[]> = {};
	for (const [name, src] of Object.entries(LAZY)) lazy[name] = of(src);
	for (const [mark, form] of Object.entries(FORMS))
		lazy[`chart:${mark}`] = of(`src/chart/forms/${form}.ts`);
	return { v: 1, entries, lazy };
}

/** Emits preload.json. */
export function preloadGraph(): Plugin {
	return {
		name: "trebi-preload-graph",
		generateBundle(_opts, bundle) {
			this.emitFile({
				type: "asset",
				fileName: "preload.json",
				source: `${JSON.stringify(buildPreloadGraph(bundle), null, "\t")}\n`,
			});
		},
	};
}
