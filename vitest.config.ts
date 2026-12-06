/// <reference types="@vitest/browser/providers/playwright" />
import { defineConfig } from "vitest/config";
import { duckdbFiles } from "./scripts/duckdb-files";

const browsers = (process.env.TREBI_BROWSERS ?? "chromium,webkit")
	.split(",")
	.map((name) => name.trim())
	.filter(Boolean) as ("chromium" | "webkit")[];

export default defineConfig({
	test: {
		projects: [
			{
				test: {
					name: "unit",
					environment: "node",
					include: ["test/unit/**/*.test.ts"],
				},
			},
			{
				plugins: [duckdbFiles()],
				test: {
					name: "browser",
					include: ["test/browser/**/*.browser.test.ts"],
					globalSetup: ["test/browser/globalSetup.ts"],
					browser: {
						enabled: true,
						provider: "playwright",
						headless: true,
						instances: browsers.map((browser) => ({ browser })),
					},
				},
			},
		],
	},
});
