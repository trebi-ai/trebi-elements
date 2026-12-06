import { afterEach, describe, expect, inject, it } from "vitest";
import broken from "../fixtures/broken.jsx?raw";
import claudeSample from "../fixtures/claude-sample.jsx?raw";
import libs from "../fixtures/libs.jsx?raw";

// The page runs as it does in Trebi: a sandboxed frame with an opaque origin, the CSP of a
// content link, and the packed react@1 and elements@1 trees from a stand-in daemon. The test
// window is the host. A probe in the page reports what the page sees, because the host cannot
// read an opaque-origin document.

const PROTOCOL = "trebi-artifact/1";
const origin = inject("packServer");

const head = `<script>
window.__violations = [];
document.addEventListener("securitypolicyviolation", (e) => window.__violations.push(e.violatedDirective + " " + e.blockedURI));
</script>`;

const probe = `<script type="module">
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const settled = () => document.querySelector("[data-ready],[role=alert]");
for (let i = 0; i < 200 && !settled(); i++) await wait(50);
await wait(500);
const styles = {};
for (const el of document.querySelectorAll("[data-probe]")) {
	const s = getComputedStyle(el);
	styles[el.dataset.probe] = { backgroundColor: s.backgroundColor, color: s.color, paddingTop: s.paddingTop, borderRadius: s.borderRadius };
}
parent.postMessage({
	probe: true,
	text: document.body.innerText,
	lucide: document.querySelectorAll("svg.lucide").length,
	recharts: document.querySelectorAll(".recharts-line").length,
	dialog: !!document.querySelector("[role=dialog]"),
	trebi: typeof window.trebi?.use,
	tChart: !!customElements.get("t-chart"),
	styles,
	violations: window.__violations,
}, "*");
</script>`;

interface Probe {
	text: string;
	lucide: number;
	recharts: number;
	dialog: boolean;
	trebi: string;
	tChart: boolean;
	styles: Record<string, Record<string, string>>;
	violations: string[];
}

interface PageError {
	message: string;
	stack?: string;
}

const frames: HTMLIFrameElement[] = [];
const stops: (() => void)[] = [];
let nextId = 0;

afterEach(() => {
	for (const f of frames.splice(0)) f.remove();
	for (const s of stops.splice(0)) s();
});

async function run(file: string, source: string) {
	const id = `t${++nextId}`;
	const res = await fetch(`${origin}/__pages/${id}`, {
		method: "POST",
		body: JSON.stringify({ file, source, head, body: probe }),
	});
	expect(res.status, await res.clone().text()).toBe(200);

	const frame = document.createElement("iframe");
	frame.setAttribute("sandbox", "allow-scripts");
	frame.style.cssText = "width: 800px; height: 900px; border: 0";
	frames.push(frame);

	const errors: PageError[] = [];
	const result = new Promise<Probe>((resolve) => {
		const onMessage = (e: MessageEvent) => {
			if (e.source !== frame.contentWindow) return;
			const m = e.data;
			if (m?.probe) resolve(m as Probe);
			if (m?.v === PROTOCOL && m.type === "event" && m.name === "page.error") errors.push(m.data);
		};
		window.addEventListener("message", onMessage);
		stops.push(() => window.removeEventListener("message", onMessage));
	});
	frame.src = `${origin}/a/${id}/`;
	document.body.append(frame);
	return { probe: await result, errors };
}

describe("react@1 in a sandbox allow-scripts frame", () => {
	it("mounts a Claude sample that uses useState, recharts and lucide-react under the content CSP", async () => {
		const { probe, errors } = await run("App.jsx", claudeSample);
		expect(errors).toEqual([]);
		expect(probe.violations).toEqual([]);
		expect(probe.text).toContain("count: 1");
		expect(probe.text).toContain("Pipeline");
		expect(probe.lucide).toBeGreaterThanOrEqual(2);
		expect(probe.recharts).toBe(1);
		expect(probe.dialog).toBe(true);
		expect(probe.text).toContain("Dialog title");
		expect(probe.trebi).toBe("function");
	});

	it("runs the Tailwind classes of the page", async () => {
		const { probe } = await run("App.jsx", claudeSample);
		const tw = probe.styles.tailwind;
		expect(tw?.backgroundColor).toBe("rgb(239, 68, 68)");
		expect(tw?.paddingTop).toBe("16px");
		expect(tw?.borderRadius).toBe("8px");
		// shadcn colors come from the --t-* tokens, so the button is not transparent.
		expect(probe.styles.button?.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
	});

	it("loads the elements, so a page can use t-chart", async () => {
		const { probe } = await run("App.jsx", claudeSample);
		expect(probe.tChart).toBe(true);
	});

	it("serves d3, lodash, papaparse, xlsx, mathjs and chart.js through the import map", async () => {
		const { probe, errors } = await run("App.jsx", libs);
		expect(errors).toEqual([]);
		expect(probe.violations).toEqual([]);
		for (const line of [
			"lodash: 2",
			"debounce: function",
			"d3: 50",
			"mathjs: 14",
			"papaparse: 2",
			"xlsx: A1:B1",
			"chartjs: bar",
			"cn: p-4",
		]) {
			expect(probe.text).toContain(line);
		}
	});

	it("shows the message and posts page.error when a render fails", async () => {
		const { probe, errors } = await run("App.jsx", broken);
		expect(probe.text).toContain("The deal has no name");
		expect(errors).toHaveLength(1);
		expect(errors[0]?.message).toContain("The deal has no name");
		expect(errors[0]?.stack).toContain("app.js");
	});
});
