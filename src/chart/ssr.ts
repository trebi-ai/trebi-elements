// The entry of ssr@1/chart.js: a chart as an SVG string, with no DOM. trebi runs it in goja to
// put a chart image in a mail. A breaking change of renderChartSVG needs ssr@2.
import {
	GridComponent,
	LegendComponent,
	MarkLineComponent,
	TitleComponent,
} from "echarts/components";
import { init, use } from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import { applyQuery } from "../data/query";
import { Schema } from "../data/schema";
import type { Row } from "../data/types";
import { toRgb } from "../theme/color";
import { mergeOption, toEChartsOption } from "./echarts";
import { intlLite } from "./intl";
import { validateChartSpec } from "./spec";
import type { ChartTheme } from "./theme";
import "./forms/line";
import "./forms/bar";
import "./forms/point";
import "./forms/rect";
import "./forms/arc";
import "./forms/funnel";

type Loose = Record<string, unknown>;
const g = globalThis as Loose;
// goja has no structuredClone and no Intl. The functions read both at call time.
g.structuredClone ??= (v: unknown) => JSON.parse(JSON.stringify(v));
g.Intl ??= intlLite;

use([SVGRenderer, GridComponent, LegendComponent, MarkLineComponent, TitleComponent]);

// The light house theme. A key that the caller does not give takes this value.
const HOUSE = {
	palette: ["#4b4fd6", "#1d9a6c", "#2668b8", "#b9801a", "#d0343a", "#2b8fa3", "#a03aa6", "#7f951c"],
	text: "#1d2433",
	muted: "#5f6878",
	grid: "#e6eaf0",
	axis: "#dde2ea",
	tooltipBg: "#ffffff",
	fontSans: "Inter, sans-serif",
	fontMono: "ui-monospace, Menlo, monospace",
};

export type SSRTheme = ChartTheme & { locale?: string; timeZone?: string };

/** The chart theme of the JSON that trebi sends. Colors may be hex, rgb() or oklch(). */
export function ssrTheme(raw: unknown): SSRTheme {
	const t = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Loose) : {};
	const text = (k: string) =>
		typeof t[k] === "string" && t[k] !== "" ? (t[k] as string) : undefined;
	const color = (k: keyof typeof HOUSE) => toRgb(text(k) ?? (HOUSE[k] as string));
	const given = Array.isArray(t.palette) ? t.palette.filter((c) => typeof c === "string" && c) : [];
	return {
		scheme: t.scheme === "dark" ? "dark" : "light",
		palette: HOUSE.palette.map((c, i) => toRgb((given[i] as string | undefined) ?? c)),
		text: color("text"),
		muted: color("muted"),
		grid: color("grid"),
		axis: color("axis"),
		tooltipBg: color("tooltipBg"),
		fontSans: text("fontSans") ?? HOUSE.fontSans,
		fontMono: text("fontMono") ?? HOUSE.fontMono,
		locale: text("locale"),
		timeZone: text("timeZone"),
	};
}

function parse(json: string, what: string): unknown {
	if (json.trim() === "") return undefined;
	try {
		return JSON.parse(json);
	} catch (err) {
		throw new Error(`${what} is not valid JSON: ${(err as Error).message}`);
	}
}

const isRow = (r: unknown) => r !== null && typeof r === "object" && !Array.isArray(r);

/**
 * A trebi-chart/1 spec and its rows as an SVG string. themeJSON is the object that ssrTheme
 * reads, or an empty string. It throws an Error for a bad spec, bad rows or a bad size.
 */
function renderChartSVG(
	specJSON: string,
	rowsJSON: string,
	themeJSON: string,
	width: number,
	height: number,
): string {
	const size = (n: number) => typeof n === "number" && n >= 50 && n <= 4000;
	if (!size(width) || !size(height)) throw new Error("width and height must be 50 to 4000");
	const res = validateChartSpec(parse(String(specJSON ?? ""), "spec"));
	if (!res.ok) {
		throw new Error(`spec ${res.errors.map((e) => `${e.path || "/"} ${e.message}`).join("; ")}`);
	}
	const spec = res.spec;
	const list = parse(String(rowsJSON ?? ""), "rows") ?? [];
	if (!Array.isArray(list) || !list.every(isRow)) throw new Error("rows must be a list of objects");
	let rows = list as Row[];
	if (spec.filter) rows = applyQuery(rows, { where: spec.filter }, new Schema([])).rows;
	const theme = ssrTheme(parse(String(themeJSON ?? ""), "theme"));
	const option = mergeOption(
		toEChartsOption(spec, { columns: [], rows, version: 0, asOf: "" }, theme, {
			locale: theme.locale,
			timeZone: theme.timeZone,
		}),
		{ animation: false, backgroundColor: theme.tooltipBg },
	);
	const chart = init(null as unknown as HTMLElement, null, {
		renderer: "svg",
		ssr: true,
		width,
		height,
	});
	try {
		chart.setOption(option);
		return chart.renderToSVGString();
	} finally {
		chart.dispose();
	}
}

g.renderChartSVG = renderChartSVG;
