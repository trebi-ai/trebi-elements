import { defineConfig } from "vite";
import { entries } from "./kits/react/entries";

// The pack react@1. Every entry has a stable name. The shared code goes into hashed
// chunks, so React is one copy for the page, the libraries and the boot module.
// The elements are not part of this build: the page loads them from elements@1.
export default defineConfig({
	define: { "process.env.NODE_ENV": '"production"' },
	esbuild: { jsxDev: false },
	build: {
		target: "es2022",
		outDir: "dist-react",
		emptyOutDir: true,
		sourcemap: false,
		lib: {
			entry: entries(),
			formats: ["es"],
			fileName: (_format, name) => `${name}.js`,
		},
		rollupOptions: {
			external: ["@trebi/runtime", "@trebi/elements"],
			// "use client" in a package is harmless here.
			onwarn(warning, warn) {
				if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning);
			},
			output: { chunkFileNames: "chunks/[name]-[hash].js" },
		},
	},
});
