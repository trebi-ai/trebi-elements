import { afterEach, describe, expect, inject, it } from "vitest";

// The data elements run in a sandboxed frame with an opaque origin under the content CSP. The
// frame reads Parquet from the stand-in daemon with range reads, and DuckDB starts from a blob:
// worker. A probe in the page reports what the page sees.

const origin = inject("packServer");

const head = `<script>
window.__violations = [];
document.addEventListener("securitypolicyviolation", (e) => window.__violations.push(e.violatedDirective + " " + e.blockedURI));
</script>`;

const probe = `<script type="module">
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const els = () => [...document.querySelectorAll("t-table, t-kpi")];
for (let i = 0; i < 300; i++) {
	if (els().length && els().every((e) => ["ready", "error", "empty"].includes(e.dataset.state))) break;
	await wait(50);
}
await wait(300);
const body = (e) => [...(e?.shadowRoot?.querySelectorAll("[part=state],[part=content]") ?? [])].map((x) => x.textContent).join(" ");
const text = (name) => body(document.querySelector(name));
parent.postMessage({
	probe: true,
	tables: [...document.querySelectorAll("t-table")].map(body),
	states: els().map((e) => e.dataset.state),
	kpi: text("t-kpi"),
	resources: performance.getEntriesByType("resource").map((e) => e.name),
	violations: window.__violations,
	origin: String(window.origin),
}, "*");
</script>`;

interface Probe {
	tables: string[];
	states: string[];
	kpi: string;
	resources: string[];
	violations: string[];
	origin: string;
}

const frames: HTMLIFrameElement[] = [];
const stops: (() => void)[] = [];
let nextId = 0;

afterEach(() => {
	for (const f of frames.splice(0)) f.remove();
	for (const s of stops.splice(0)) s();
});

async function run(body: string): Promise<{ probe: Probe; id: string }> {
	const id = `s${Math.random().toString(36).slice(2, 8)}${++nextId}`;
	const html = `<!doctype html><html><head><meta charset="utf-8">${head}
<script type="module" src="${origin}/_t/elements@1/trebi.js"></script>
<script type="module" src="${origin}/_t/elements@1/index.js"></script></head>
<body>${body}${probe}</body></html>`;
	const res = await fetch(`${origin}/__pages/${id}`, {
		method: "POST",
		body: JSON.stringify({ html }),
	});
	expect(res.status, await res.clone().text()).toBe(200);
	const frame = document.createElement("iframe");
	frame.setAttribute("sandbox", "allow-scripts");
	frame.style.cssText = "width: 800px; height: 600px; border: 0";
	frames.push(frame);
	const result = new Promise<Probe>((resolve) => {
		const onMessage = (e: MessageEvent) => {
			if (e.source === frame.contentWindow && e.data?.probe) resolve(e.data as Probe);
		};
		window.addEventListener("message", onMessage);
		stops.push(() => window.removeEventListener("message", onMessage));
	});
	frame.src = `${origin}/a/${id}/`;
	document.body.append(frame);
	return { probe: await result, id };
}

const log = async (id: string) =>
	(await (await fetch(`${origin}/__log?id=${id}`)).json()) as {
		method: string;
		path: string;
		range: string | null;
		origin: string | null;
	}[];

describe("data elements in a sandbox allow-scripts frame", () => {
	it("reads Parquet with range reads under the content CSP and loads no DuckDB", async () => {
		const { probe, id } = await run(`
<t-dataset name="deals"></t-dataset>
<t-kpi data="deals" value="sum(seats)" label="Seats"></t-kpi>
<t-table data="deals" columns="id,stage,seats" page-size="20"></t-table>`);
		expect(probe.origin).toBe("null");
		expect(probe.violations).toEqual([]);
		expect(probe.states).toEqual(["ready", "ready"]);
		expect(probe.kpi).toContain("Seats");
		expect(probe.tables[0]).toMatch(/stage/i);
		expect(probe.resources.some((r) => /duckdb/i.test(r))).toBe(false);
		const l = await log(id);
		expect(l.length).toBeGreaterThan(1);
		expect(l.filter((x) => x.path.includes(".parquet")).every((x) => x.range !== null)).toBe(true);
		expect(l.every((x) => x.origin === "null")).toBe(true);
		expect(l.some((x) => x.method === "OPTIONS")).toBe(false);
	});

	it("runs a t-query with sql in DuckDB from a blob worker and a WASM module", async () => {
		const { probe, id } = await run(`
<t-dataset name="deals"></t-dataset>
<t-query name="by_stage" from="deals" sql="SELECT stage, count(*) AS n FROM deals GROUP BY stage ORDER BY stage"></t-query>
<t-table data="by_stage" page-size="20"></t-table>`);
		expect(probe.violations).toEqual([]);
		expect(probe.states).toEqual(["ready"]);
		expect(probe.tables[0]).toContain("lost");
		expect(probe.resources.some((r) => /duckdb/i.test(r))).toBe(true);
		const l = await log(id);
		expect(l.filter((x) => x.path.includes(".parquet")).every((x) => x.range !== null)).toBe(true);
		expect(l.some((x) => x.method === "OPTIONS")).toBe(false);
	});
});
