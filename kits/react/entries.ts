import { readdirSync } from "node:fs";
import path from "node:path";

export const PACK = { lib: "react", major: "1" } as const;

const here = import.meta.dirname;
const src = path.join(here, "src");

// The libraries of a Claude React artifact. A key is a file name in the pack.
const libs = [
	"react",
	"react-dom",
	"react-dom-client",
	"jsx-runtime",
	"lucide-react",
	"recharts",
	"lodash",
	"d3",
	"mathjs",
	"papaparse",
	"xlsx",
	"chartjs",
	"chartjs-auto",
];

/** The shadcn/ui components, one entry for each file in src/ui. */
export function uiNames(): string[] {
	return readdirSync(path.join(src, "ui"))
		.filter((f) => f.endsWith(".tsx"))
		.map((f) => f.slice(0, -4))
		.sort();
}

/** The build entries: the file name in the pack (no extension) and its source. */
export function entries(): Record<string, string> {
	const out: Record<string, string> = { boot: path.join(here, "boot.ts") };
	for (const name of libs) out[name] = path.join(src, `${name}.ts`);
	out["lib/utils"] = path.join(src, "lib/utils.ts");
	for (const name of uiNames()) out[`ui/${name}`] = path.join(src, "ui", `${name}.tsx`);
	return out;
}
