// Checks dist-ssr/chart.js in a bare context, as trebi runs it in goja: no Intl, no
// structuredClone, no queueMicrotask, no window or document, and setTimeout and clearTimeout
// stubs that do nothing. It draws each examples/charts/*.json with examples/data/deals.json.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(import.meta.dirname, "..");
const WIDTH = 552;
const HEIGHT = 220;

let timers = 0;
const stub = () => {
	timers++;
};
// A new context has only the builtins of the language, so it has no window, document,
// queueMicrotask or structuredClone. Intl is a builtin, so the check deletes it.
const context = vm.createContext({ setTimeout: stub, clearTimeout: stub });
vm.runInContext("delete globalThis.Intl;", context);
for (const name of ["Intl", "structuredClone", "queueMicrotask", "window", "document"]) {
	if (vm.runInContext(`typeof globalThis.${name}`, context) !== "undefined")
		throw new Error(`the check context has ${name}`);
}

const src = readFileSync(path.join(root, "dist-ssr/chart.js"), "utf8");
vm.runInContext(src, context, { filename: "chart.js" });
const render = context.renderChartSVG;
if (typeof render !== "function") {
	console.log("FAIL chart.js does not set globalThis.renderChartSVG");
	process.exit(1);
}

const rows = readFileSync(path.join(root, "examples/data/deals.json"), "utf8");
const dir = path.join(root, "examples/charts");
let failed = false;
for (const file of readdirSync(dir)
	.filter((f) => f.endsWith(".json"))
	.sort()) {
	const spec = readFileSync(path.join(dir, file), "utf8");
	const start = performance.now();
	try {
		const svg = render(spec, rows, "", WIDTH, HEIGHT);
		const ms = (performance.now() - start).toFixed(0);
		const faults = [];
		if (typeof svg !== "string" || !svg.startsWith("<svg")) faults.push("no <svg");
		else if (svg.includes("NaN")) faults.push("NaN in the output");
		failed ||= faults.length > 0;
		console.log(
			`${faults.length ? "FAIL" : "ok  "} ${file}: ${faults.join(", ") || `${svg.length} bytes`} in ${ms} ms`,
		);
	} catch (err) {
		failed = true;
		console.log(`FAIL ${file}: ${err?.message ?? String(err)}`);
	}
}

for (const [what, args, want] of [
	["a bad spec", ['{"mark":"nope"}', "[]", "", WIDTH, HEIGHT], /^spec \/mark/],
	["bad rows", ['{"mark":"bar"}', "{}", "", WIDTH, HEIGHT], /^rows must be a list of objects/],
	["a bad size", ['{"mark":"bar"}', "[]", "", 10, HEIGHT], /^width and height/],
]) {
	let message = "";
	try {
		render(...args);
	} catch (err) {
		// An error of the context is not an Error of this realm.
		message = err?.message ?? String(err);
	}
	const ok = want.test(message);
	failed ||= !ok;
	console.log(`${ok ? "ok  " : "FAIL"} ${what} throws: ${message || "no error"}`);
}

console.log(`timer stubs called ${timers} times`);
process.exit(failed ? 1 : 0);
