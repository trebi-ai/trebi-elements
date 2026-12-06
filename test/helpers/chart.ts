import type { EChartsOption } from "echarts";
import {
	type ChartSpec,
	type ChartTheme,
	queryFor,
	toEChartsOption,
	validateChartSpec,
} from "../../src/chart";
import type { Row, RowSet } from "../../src/data/types";
import { MemoryReader } from "./memoryReader";

export const theme: ChartTheme = {
	scheme: "dark",
	palette: [
		"rgb(1, 1, 1)",
		"rgb(2, 2, 2)",
		"rgb(3, 3, 3)",
		"rgb(4, 4, 4)",
		"rgb(5, 5, 5)",
		"rgb(6, 6, 6)",
		"rgb(7, 7, 7)",
		"rgb(8, 8, 8)",
	],
	text: "rgb(240, 240, 240)",
	muted: "rgb(150, 150, 150)",
	grid: "rgb(40, 40, 40)",
	axis: "rgb(60, 60, 60)",
	tooltipBg: "rgb(20, 20, 20)",
	fontSans: "Inter",
	fontMono: "Menlo",
};

// biome-ignore lint/suspicious/noExplicitAny: the tests read an option tree by path
export type Loose = any;

export const ctx = { locale: "en-US", timeZone: "UTC" };

export function spec(x: unknown): ChartSpec {
	const r = validateChartSpec(x);
	if (!r.ok) throw new Error(JSON.stringify(r.errors));
	return r.spec;
}

export function rowSet(rows: Row[]): RowSet {
	return { columns: [], rows, version: 1, asOf: "" };
}

/** Runs the query of the spec on the rows, as the reader of a page does, and builds the option. */
export async function optionFor(x: unknown, rows: Row[]): Promise<Loose> {
	const s = spec(x);
	const reader = new MemoryReader({ deals: rows });
	const rs = await reader.rows("deals", queryFor(s));
	return toEChartsOption(s, rs, theme, ctx) as Loose;
}

/** The option as stable text. A function becomes a marker. */
export function stable(option: EChartsOption | Record<string, unknown>): string {
	return `${JSON.stringify(option, (_k, v) => (typeof v === "function" ? "[function]" : v), 2)}\n`;
}
