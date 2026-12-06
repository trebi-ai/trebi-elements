import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { entries, PACK, uiNames } from "../../kits/react/entries";

const map = JSON.parse(
	readFileSync(path.resolve(import.meta.dirname, "../../kits/react/importmap.json"), "utf8"),
) as { imports: Record<string, string> };

// The hosts of the content CSP. This list mirrors cdnHosts in trebi internal/artifacts/link.go.
const CSP_HOSTS = [
	"cdnjs.cloudflare.com",
	"cdn.jsdelivr.net",
	"unpkg.com",
	"cdn.tailwindcss.com",
	"fonts.googleapis.com",
	"fonts.gstatic.com",
];

// The files of elements@1 that the map may name. The elements build owns these names.
const ELEMENTS_FILES = ["trebi.js", "index.js"];

const packed = new Set(Object.keys(entries()).map((name) => `${name}.js`));

describe("react@1 import map", () => {
	it("each map entry resolves to a packed file or a host in the CSP list", () => {
		for (const [name, url] of Object.entries(map.imports)) {
			const local = /^\/_t\/([^/]+)\/(.+)$/.exec(url);
			if (local) {
				const [, tree, file] = local;
				if (tree === `${PACK.lib}@${PACK.major}`) {
					expect(packed.has(file as string), `${name} -> ${url}`).toBe(true);
				} else {
					expect(tree, name).toBe("elements@1");
					expect(ELEMENTS_FILES, name).toContain(file);
				}
				continue;
			}
			const remote = new URL(url);
			expect(remote.protocol, name).toBe("https:");
			expect(CSP_HOSTS, name).toContain(remote.host);
		}
	});

	it("pins the version of each CDN library", () => {
		for (const [name, url] of Object.entries(map.imports)) {
			if (url.startsWith("https://")) expect(url, name).toMatch(/@\d+\.\d+\.\d+\//);
		}
	});

	it("names the libraries of a Claude React artifact", () => {
		for (const name of [
			"react",
			"react/jsx-runtime",
			"react-dom/client",
			"lucide-react",
			"recharts",
			"lodash",
			"d3",
			"mathjs",
			"papaparse",
			"xlsx",
			"chart.js",
			"three",
			"plotly",
			"@tensorflow/tfjs",
			"tone",
			"mammoth",
			"@/lib/utils",
		]) {
			expect(map.imports[name], name).toBeDefined();
		}
	});

	it("maps each shadcn/ui component and nothing else under @/components/ui", () => {
		const mapped = Object.keys(map.imports)
			.filter((k) => k.startsWith("@/components/ui/"))
			.map((k) => k.slice("@/components/ui/".length))
			.sort();
		expect(mapped).toEqual(uiNames());
	});
});
