import { defineConfig } from "vite";

// The pack ssr@1: one classic script, chart.js, that sets globalThis.renderChartSVG. trebi runs
// it in goja, so the target is es2017 and the script has no import and no DOM.
export default defineConfig({
	define: { "process.env.NODE_ENV": '"production"' },
	build: {
		target: "es2017",
		outDir: "dist-ssr",
		emptyOutDir: true,
		sourcemap: false,
		minify: true,
		lib: {
			entry: "src/chart/ssr.ts",
			formats: ["iife"],
			name: "trebiChartSSR",
			fileName: () => "chart.js",
		},
		rollupOptions: { output: { inlineDynamicImports: true } },
	},
});
