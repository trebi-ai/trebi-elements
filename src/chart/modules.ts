import type { ECharts } from "echarts/core";
import type { Mark } from "./spec";

type Form = Mark | "all";

// One module for each series form, so that a page loads only the forms that it draws.
const forms: Record<Mark, () => Promise<unknown>> = {
	line: () => import("./forms/line"),
	area: () => import("./forms/line"),
	bar: () => import("./forms/bar"),
	point: () => import("./forms/point"),
	rect: () => import("./forms/rect"),
	arc: () => import("./forms/arc"),
	funnel: () => import("./forms/funnel"),
};

const loaded = new Map<string, Promise<unknown>>();

function once(key: string, load: () => Promise<unknown>): Promise<unknown> {
	let p = loaded.get(key);
	if (!p) {
		p = load();
		loaded.set(key, p);
		p.catch(() => loaded.delete(key));
	}
	return p;
}

/**
 * Loads echarts/core, the canvas renderer, and only the series form that the mark needs.
 * Use "all" for a raw option, which can hold any series type.
 */
export async function loadChartModules(mark: Form): Promise<void> {
	const wanted = mark === "all" ? (Object.keys(forms) as Mark[]) : [mark];
	await Promise.all([
		once("core", () => import("./forms/core")),
		...wanted.map((m) => once(m, forms[m])),
	]);
}

/** Starts a canvas chart in an element. Call loadChartModules first. */
export async function initChart(el: HTMLElement): Promise<ECharts> {
	const { init } = await import("./forms/core");
	return init(el, null, { renderer: "canvas" });
}
