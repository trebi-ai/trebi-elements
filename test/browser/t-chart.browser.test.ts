import { page } from "@vitest/browser/context";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readChartTheme } from "../../src/chart";
import { TChart } from "../../src/elements/t-chart";
import { applyTheme, installDefaults } from "../../src/runtime/theme";
import "../../src/index";
import pipelineHtml from "../../examples/pipeline.html?raw";
import { dealRows, exampleSpecs } from "../helpers/examples";
import { MemoryReader } from "../helpers/memoryReader";

const reader = () => new MemoryReader({ deals: dealRows });

let host: HTMLElement;
let errors: unknown[][];
const consoleSpies: (() => void)[] = [];

beforeEach(() => {
	installDefaults();
	applyTheme({ mode: "dark" });
	host = document.createElement("div");
	host.style.cssText = "width: 640px; padding: 16px; background: var(--t-background);";
	document.body.append(host);
	errors = [];
	for (const m of ["error", "warn"] as const) {
		const spy = vi.spyOn(console, m).mockImplementation((...a) => {
			errors.push(a);
		});
		consoleSpies.push(() => spy.mockRestore());
	}
});

afterEach(() => {
	host.remove();
	document.getElementById("trebi-defaults")?.remove();
	document.documentElement.removeAttribute("data-theme");
	for (const restore of consoleSpies.splice(0)) restore();
});

function chartOf(spec: unknown, attrs: Record<string, string> = {}): TChart {
	const el = document.createElement("t-chart") as TChart;
	el.setAttribute("spec", JSON.stringify(spec));
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	return el;
}

function drawn(el: TChart): Promise<void> {
	return new Promise((resolve) => el.addEventListener("draw", () => resolve(), { once: true }));
}

const stateOf = (el: Element) => el.getAttribute("data-state");
const canvasOf = (el: Element) => el.shadowRoot?.querySelector("canvas") as HTMLCanvasElement;

/** The count of pixels of each exact color on the canvas. */
function colorCounts(canvas: HTMLCanvasElement): Map<string, number> {
	const ctx = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
	const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
	const counts = new Map<string, number>();
	for (let i = 0; i < data.length; i += 4) {
		if (data[i + 3] !== 255) continue;
		const k = `rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})`;
		counts.set(k, (counts.get(k) ?? 0) + 1);
	}
	return counts;
}

const pixels = (el: Element, color: string) => colorCounts(canvasOf(el)).get(color) ?? 0;
const painted = (el: Element) => [...colorCounts(canvasOf(el)).values()].some((n) => n > 150);

async function mountPipeline(): Promise<TChart[]> {
	const body = new DOMParser().parseFromString(pipelineHtml, "text/html").body;
	host.replaceChildren(...body.childNodes);
	for (const s of host.querySelectorAll("script[src]")) s.remove();
	const charts = [...host.querySelectorAll<TChart>("t-chart")];
	const done = charts.map(drawn);
	for (const c of charts) c.reader = reader();
	await Promise.all(done);
	return charts;
}

describe("t-chart", () => {
	it("the pipeline example screenshots in dark and light", async () => {
		const charts = await mountPipeline();
		expect(charts).toHaveLength(4);
		const seen: Record<string, Map<string, number>> = {};
		for (const mode of ["dark", "light"] as const) {
			const redraws = charts.map(drawn);
			applyTheme({ mode });
			await Promise.all(redraws);
			await new Promise((r) => setTimeout(r, 500));
			await page.screenshot({
				element: host,
				path: `__screenshots__/pipeline-${mode}.png`,
			});
			const theme = readChartTheme(charts[0] as TChart);
			expect(theme.scheme).toBe(mode);
			for (const c of charts) {
				expect(stateOf(c)).toBe("ready");
				const counts = colorCounts(canvasOf(c));
				// A bar, a slice or a step fills many pixels with one palette color.
				const fills = theme.palette.filter((p) => (counts.get(p) ?? 0) > 200);
				expect(fills.length, `${mode} chart ${charts.indexOf(c)}`).toBeGreaterThan(0);
			}
			seen[mode] = colorCounts(canvasOf(charts[0] as TChart));
		}
		const darkFill = [...(seen.dark as Map<string, number>)].sort((a, b) => b[1] - a[1])[0]?.[0];
		const lightFill = [...(seen.light as Map<string, number>)].sort((a, b) => b[1] - a[1])[0]?.[0];
		expect(darkFill).not.toBe(lightFill);
		expect(errors).toEqual([]);
	});

	it("draws again on a theme event", async () => {
		const listeners = new Set<(t: { mode: "dark" | "light" }) => void>();
		const stub = {
			protocol: "trebi-artifact/1" as const,
			use: async () => null,
			theme: () => null,
			onTheme: (fn: (t: { mode: "dark" | "light" }) => void) => {
				listeners.add(fn);
				return () => listeners.delete(fn);
			},
		};
		const real = window.trebi;
		window.trebi = stub as never;
		try {
			const el = chartOf(exampleSpecs["bar-horizontal"], { data: "deals" });
			el.reader = reader();
			const first = drawn(el);
			host.append(el);
			await first;
			expect(listeners.size).toBe(1);
			const before = colorCounts(canvasOf(el));
			// The host sends a theme event. Only a token changes, so the observer of data-theme stays silent.
			el.style.setProperty("--t-chart-1", "oklch(0.7 0.2 30)");
			const again = drawn(el);
			for (const fn of listeners) fn({ mode: "dark" });
			await again;
			const after = colorCounts(canvasOf(el));
			const want = readChartTheme(el).palette[0] as string;
			expect(before.get(want) ?? 0).toBe(0);
			expect(after.get(want) ?? 0).toBeGreaterThan(200);
			el.remove();
			expect(listeners.size).toBe(0);
		} finally {
			window.trebi = real;
		}
	});

	it("draws again when data-theme changes", async () => {
		const el = chartOf(exampleSpecs["bar-horizontal"], { data: "deals" });
		el.reader = reader();
		const first = drawn(el);
		host.append(el);
		await first;
		const again = drawn(el);
		applyTheme({ mode: "light" });
		await again;
		expect(readChartTheme(el).scheme).toBe("light");
		expect(colorCounts(canvasOf(el)).get(readChartTheme(el).palette[0] as string)).toBeGreaterThan(
			200,
		);
	});

	it("draws each example spec with no console error", async () => {
		for (const [name, spec] of Object.entries(exampleSpecs)) {
			const el = chartOf(spec, { data: "deals" });
			el.reader = reader();
			const done = drawn(el);
			host.append(el);
			await done;
			expect(stateOf(el), name).toBe("ready");
			await vi.waitFor(() => expect(painted(el), name).toBe(true));
			el.remove();
		}
		expect(errors).toEqual([]);
	});

	it("shows a skeleton while the rows load, then the chart", async () => {
		let release: () => void = () => {};
		const slow = reader();
		const rows = slow.rows.bind(slow);
		slow.rows = async (d, q) => {
			await new Promise<void>((r) => {
				release = r;
			});
			return rows(d, q);
		};
		const el = chartOf(exampleSpecs["bar-horizontal"], { data: "deals" });
		el.reader = slow;
		const done = drawn(el);
		host.append(el);
		await vi.waitFor(() => expect(stateOf(el)).toBe("loading"));
		expect(el.shadowRoot?.querySelector('[part="skeleton"]')).not.toBeNull();
		release();
		await done;
		expect(stateOf(el)).toBe("ready");
		expect(el.shadowRoot?.querySelector('[part="skeleton"]')).toBeNull();
	});

	it("shows an empty line when no row matches", async () => {
		const el = chartOf(
			{ ...(exampleSpecs["bar-horizontal"] as object), filter: { stage: "none" } },
			{ data: "deals" },
		);
		el.reader = reader();
		host.append(el);
		await vi.waitFor(() => expect(stateOf(el)).toBe("empty"));
		expect(el.shadowRoot?.querySelector('[part="message"]')?.textContent).toBe("No data");
	});

	it("shows the text of an error as it is, with role alert", async () => {
		const el = chartOf(exampleSpecs["bar-horizontal"], { data: "deals" });
		el.reader = {
			index: async () => ({}),
			rows: async () => {
				throw Object.assign(new Error("Connection hubspot is not declared in trebi.json"), {
					code: "not_declared",
				});
			},
		};
		host.append(el);
		await vi.waitFor(() => expect(stateOf(el)).toBe("error"));
		const state = el.shadowRoot?.querySelector('[part="state"]');
		expect(state?.getAttribute("role")).toBe("alert");
		expect(state?.textContent).toBe("Connection hubspot is not declared in trebi.json");
	});

	it("shows offline when the read fails on the network", async () => {
		const el = chartOf(exampleSpecs["bar-horizontal"], { data: "deals" });
		el.reader = {
			index: async () => ({}),
			rows: async () => {
				throw new TypeError("Failed to fetch");
			},
		};
		host.append(el);
		await vi.waitFor(() => expect(stateOf(el)).toBe("offline"));
		expect(el.shadowRoot?.querySelector('[part="state"]')?.getAttribute("role")).toBeNull();
	});

	it("shows the errors of a bad spec", async () => {
		const el = chartOf({ mark: "pie3d" });
		host.append(el);
		await vi.waitFor(() => expect(stateOf(el)).toBe("error"));
		expect(el.shadowRoot?.textContent).toContain("/mark");
		el.setAttribute("spec", "{");
		await vi.waitFor(() => expect(el.shadowRoot?.textContent).toContain("not valid JSON"));
	});

	it("reads the spec from a child script and the rows from the values attribute", async () => {
		const el = document.createElement("t-chart") as TChart;
		const script = document.createElement("script");
		script.type = "application/json";
		script.textContent = JSON.stringify({
			mark: "bar",
			x: { field: "k" },
			y: { field: "v", aggregate: "sum" },
		});
		el.append(script);
		el.setAttribute(
			"values",
			JSON.stringify([
				{ k: "a", v: 1 },
				{ k: "a", v: 2 },
				{ k: "b", v: 5 },
			]),
		);
		const done = drawn(el);
		host.append(el);
		await done;
		expect(stateOf(el)).toBe("ready");
		expect(colorCounts(canvasOf(el)).size).toBeGreaterThan(2);
	});

	it("draws a raw option with no spec", async () => {
		const el = document.createElement("t-chart") as TChart;
		el.setAttribute(
			"option",
			JSON.stringify({
				xAxis: { type: "category", data: ["a", "b"] },
				yAxis: { type: "value" },
				series: [{ type: "bar", data: [3, 5], itemStyle: { color: "#ff0000" } }],
			}),
		);
		const done = drawn(el);
		host.append(el);
		await done;
		await vi.waitFor(() => expect(pixels(el, "rgb(255, 0, 0)")).toBeGreaterThan(200));
		expect(errors).toEqual([]);
	});

	it("lets the option attribute override the spec", async () => {
		const el = chartOf(exampleSpecs["bar-horizontal"], {
			data: "deals",
			option: JSON.stringify({ color: ["#00ff00"] }),
		});
		el.reader = reader();
		const done = drawn(el);
		host.append(el);
		await done;
		await vi.waitFor(() => expect(pixels(el, "rgb(0, 255, 0)")).toBeGreaterThan(200));
	});

	it("asks the reader once with the query of the spec", async () => {
		const r = reader();
		const el = chartOf(exampleSpecs["bar-horizontal"], { data: "deals" });
		el.reader = r;
		const done = drawn(el);
		host.append(el);
		await done;
		expect(r.calls).toHaveLength(1);
		expect(r.calls[0]).toMatchObject({
			dataset: "deals",
			query: { where: { stage: "open" }, groupBy: ["owner"] },
		});
		const again = drawn(el);
		await el.refresh();
		await again;
		expect(r.calls).toHaveLength(2);
	});

	it("takes the dataset name from the spec when there is no data attribute", async () => {
		const r = reader();
		const el = chartOf(exampleSpecs.donut);
		el.reader = r;
		const done = drawn(el);
		host.append(el);
		await done;
		expect(r.calls[0]?.dataset).toBe("deals");
	});

	it("resizes with its container", async () => {
		const el = chartOf(exampleSpecs["bar-horizontal"], { data: "deals", height: "200" });
		el.reader = reader();
		const done = drawn(el);
		host.append(el);
		await done;
		const canvas = canvasOf(el);
		const w = canvas.width;
		expect(el.shadowRoot?.querySelector<HTMLElement>('[part="frame"]')?.style.height).toBe("200px");
		host.style.width = "400px";
		await vi.waitFor(() => expect(canvas.width).toBeLessThan(w));
	});

	it("disposes the chart when it leaves the document", async () => {
		const el = chartOf(exampleSpecs["bar-horizontal"], { data: "deals" });
		el.reader = reader();
		const done = drawn(el);
		host.append(el);
		await done;
		expect(canvasOf(el)).not.toBeNull();
		el.remove();
		expect(canvasOf(el)).toBeNull();
		// It draws again when the element returns.
		const back = drawn(el);
		host.append(el);
		await back;
		expect(canvasOf(el)).not.toBeNull();
	});

	it("registers once", () => {
		expect(customElements.get("t-chart")).toBe(TChart);
	});
});
