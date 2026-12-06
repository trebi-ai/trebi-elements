import type { Rollup } from "vite";
import { describe, expect, it } from "vitest";
import { buildPreloadGraph } from "../../scripts/preload-graph";

const root = "/repo/";

function chunk(
	fileName: string,
	opts: { src?: string; imports?: string[]; entry?: boolean } = {},
): Rollup.OutputChunk {
	return {
		type: "chunk",
		fileName,
		facadeModuleId: opts.src ? root + opts.src : null,
		imports: opts.imports ?? [],
		isEntry: opts.entry ?? false,
	} as unknown as Rollup.OutputChunk;
}

function bundle(...chunks: Rollup.OutputChunk[]): Rollup.OutputBundle {
	const b: Rollup.OutputBundle = {
		"preload.json": { type: "asset", fileName: "preload.json" } as Rollup.OutputAsset,
	};
	for (const c of chunks) b[c.fileName] = c;
	return b;
}

const forms = ["line", "bar", "point", "rect", "arc", "funnel"].map((f) =>
	chunk(`chunks/${f}-h.js`, { src: `src/chart/forms/${f}.ts`, imports: ["chunks/shared-h.js"] }),
);

const full = () =>
	bundle(
		chunk("trebi.js", { src: "src/runtime/trebi.ts", entry: true }),
		chunk("index.js", {
			src: "src/index.ts",
			entry: true,
			imports: ["trebi.js", "chunks/registry-h.js"],
		}),
		chunk("doc.js", { src: "src/doc/doc.ts", entry: true, imports: ["index.js"] }),
		chunk("chunks/registry-h.js"),
		chunk("chunks/shared-h.js"),
		chunk("chunks/markdown-h.js", { src: "src/markdown/markdown.ts" }),
		chunk("chunks/hyparquet-h.js", {
			src: "src/data/hyparquet.ts",
			imports: ["chunks/registry-h.js"],
		}),
		chunk("chunks/duckdb-h.js", { src: "src/data/duckdb.ts" }),
		chunk("chunks/core-h.js", { src: "src/chart/forms/core.ts", imports: ["chunks/shared-h.js"] }),
		...forms,
	);

describe("buildPreloadGraph", () => {
	it("gives the static closure of each entry and lazy part, the file first", () => {
		const g = buildPreloadGraph(full());
		expect(g.v).toBe(1);
		expect(Object.keys(g.entries)).toEqual(["doc.js", "index.js", "trebi.js"]);
		expect(g.entries["doc.js"]).toEqual(["doc.js", "index.js", "trebi.js", "chunks/registry-h.js"]);
		expect(g.lazy.markdown).toEqual(["chunks/markdown-h.js"]);
		expect(g.lazy.data).toEqual(["chunks/hyparquet-h.js", "chunks/registry-h.js"]);
		expect(g.lazy.chart).toEqual(["chunks/core-h.js", "chunks/shared-h.js"]);
		expect(g.lazy.duckdb).toEqual(["chunks/duckdb-h.js"]);
		expect(g.lazy["chart:bar"]).toEqual(["chunks/bar-h.js", "chunks/shared-h.js"]);
	});

	it("maps the alias marks to their forms", () => {
		const g = buildPreloadGraph(full());
		expect(g.lazy["chart:area"]?.[0]).toBe("chunks/line-h.js");
		expect(g.lazy["chart:scatter"]?.[0]).toBe("chunks/point-h.js");
		expect(g.lazy["chart:heatmap"]?.[0]).toBe("chunks/rect-h.js");
		expect(g.lazy["chart:donut"]?.[0]).toBe("chunks/arc-h.js");
		expect(g.lazy["chart:histogram"]?.[0]).toBe("chunks/bar-h.js");
	});

	it("throws when a lazy module has no chunk", () => {
		const b = full();
		delete b["chunks/markdown-h.js"];
		expect(() => buildPreloadGraph(b)).toThrow(/src\/markdown\/markdown\.ts/);
	});
});
