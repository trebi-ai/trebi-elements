import type { EChartsOption } from "echarts";
import type { RowSet } from "../data/types";
import { bucketLabel, formatValue } from "./format";
import { type Datum, num, type Shaped, Shaper } from "./shape";
import { type Channel, type ChartSpec, type Encoding, type Mark, markOf } from "./spec";
import type { ChartTheme } from "./theme";
import { bucketOf, fillKeys, toMs } from "./time";

export type FormatContext = { locale?: string; timeZone?: string };

type Obj = Record<string, unknown>;
type Kind = "quantitative" | "temporal" | "nominal" | "ordinal";
type Axis = "x" | "y";

/** Above this number of marks, the series use large mode and sampling. */
export const LARGE_POINTS = 50_000;

const PIE_RADIUS = 70;
const SIZE_RANGE = [6, 28] as const;
const ISO_START = /^\d{4}-\d{2}-\d{2}/;
const NUMERIC_TYPE = /int|float|double|decimal|number|numeric|real/i;
const TEMPORAL_TYPE = /date|time/i;

const escapes: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => escapes[c] as string);

function alpha(color: string, a: number): string {
	const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
	return m ? `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${a})` : color;
}

const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const isPrimitive = (v: unknown) => v === null || typeof v !== "object";
const UNSAFE = new Set(["__proto__", "constructor", "prototype"]);

function merge(a: unknown, b: unknown): unknown {
	if (isObj(a) && isObj(b)) {
		const out: Obj = { ...a };
		for (const [k, v] of Object.entries(b)) {
			if (!UNSAFE.has(k)) out[k] = k in a ? merge(a[k], v) : v;
		}
		return out;
	}
	if (Array.isArray(a) && Array.isArray(b) && !a.every(isPrimitive) && !b.every(isPrimitive)) {
		const len = Math.max(a.length, b.length);
		return Array.from({ length: len }, (_, i) =>
			i in b ? (i in a ? merge(a[i], b[i]) : b[i]) : a[i],
		);
	}
	return b;
}

/** A deep merge where the raw option wins. Lists of objects merge by index. Other lists are replaced. */
export function mergeOption(base: EChartsOption, raw: Record<string, unknown>): EChartsOption {
	return merge(base, raw) as EChartsOption;
}

/** Turns a spec and its rows into an ECharts option. Series forms need the modules of loadChartModules. */
export function toEChartsOption(
	spec: ChartSpec,
	rows: RowSet,
	theme: ChartTheme,
	ctx: FormatContext = {},
): EChartsOption {
	const base = new OptionBuilder(spec, rows, theme, ctx).build();
	return (spec.option ? mergeOption(base as EChartsOption, spec.option) : base) as EChartsOption;
}

class OptionBuilder {
	readonly #spec: ChartSpec;
	readonly #rows: RowSet;
	readonly #t: ChartTheme;
	readonly #ctx: FormatContext;
	readonly #mark: Mark;
	readonly #shaped: Shaped;
	readonly #large: boolean;
	readonly #kinds = new Map<Channel, Kind>();

	constructor(spec: ChartSpec, rows: RowSet, theme: ChartTheme, ctx: FormatContext) {
		this.#spec = spec;
		this.#rows = rows;
		this.#t = theme;
		this.#ctx = ctx;
		this.#mark = markOf(spec);
		this.#shaped = new Shaper(spec, ctx.timeZone).shape(rows.rows);
		this.#large = this.#shaped.data.length > LARGE_POINTS;
	}

	build(): Obj {
		switch (this.#mark) {
			case "arc":
			case "funnel":
				return this.#slices();
			case "rect":
				return this.#heatmap();
			default:
				return this.#cartesian();
		}
	}

	// Encodings and kinds

	#enc(c: Channel): Encoding | undefined {
		return this.#spec[c];
	}

	#kind(c: Channel): Kind {
		const cached = this.#kinds.get(c);
		if (cached) return cached;
		const k = this.#infer(c);
		this.#kinds.set(c, k);
		return k;
	}

	#infer(c: Channel): Kind {
		const e = this.#enc(c);
		if (!e) return "nominal";
		if (e.type) return e.type;
		if (e.timeUnit) return "temporal";
		if (e.bin || e.aggregate) return "quantitative";
		const col = this.#rows.columns.find((x) => x.name === e.field)?.type ?? "";
		if (TEMPORAL_TYPE.test(col)) return "temporal";
		if (NUMERIC_TYPE.test(col)) return "quantitative";
		const first = this.#shaped.data.find((d) => d[c] !== null && d[c] !== undefined)?.[c];
		if (typeof first === "number") return "quantitative";
		if (typeof first === "string" && ISO_START.test(first)) return "temporal";
		return "nominal";
	}

	#isCategory(c: Channel): boolean {
		const e = this.#enc(c);
		if (!e) return false;
		const k = this.#kind(c);
		return (
			k === "nominal" ||
			k === "ordinal" ||
			(k === "temporal" && !!e.timeUnit) ||
			!!this.#shaped.bins[c]
		);
	}

	// The axis that holds the categories, or null when both axes hold numbers or times.
	#categoryAxis(): Axis | null {
		const x = this.#isCategory("x");
		const y = this.#isCategory("y");
		if (x) return "x";
		if (y) return "y";
		return null;
	}

	#fmt(v: unknown, kind: string): string {
		return formatValue(v, kind, this.#ctx.locale, this.#ctx.timeZone);
	}

	#axisFormat(c: Channel): string {
		if (this.#spec.stack === "normalize" && this.#mark !== "point") return "pct";
		return this.#enc(c)?.format ?? "compact";
	}

	#tipFormat(c: Channel): string {
		if (this.#spec.stack === "normalize" && this.#mark !== "point") return "pct";
		return this.#enc(c)?.format ?? "number";
	}

	// Categories

	#categories(c: Channel): string[] {
		const e = this.#enc(c) as Encoding;
		const seen = new Set<string>();
		const totals = new Map<string, number>();
		const other: Channel = c === "x" ? "y" : "x";
		for (const d of this.#shaped.data) {
			const v = d[c];
			if (v === null || v === undefined) continue;
			const k = String(v);
			seen.add(k);
			totals.set(k, (totals.get(k) ?? 0) + (num(d[other]) ?? 0));
		}
		let keys = [...seen];
		const step = this.#shaped.bins[c];
		if (e.timeUnit) {
			keys = fillKeys(keys.sort(), e.timeUnit);
		} else if (step) {
			const nums = keys.map(Number).sort((a, b) => a - b);
			keys = [];
			for (
				let v = nums[0] ?? 0;
				v <= (nums[nums.length - 1] ?? 0) + step / 2;
				v = Number((v + step).toPrecision(12))
			) {
				keys.push(String(v));
			}
		}
		return this.#sorted(keys, e.sort, totals, c);
	}

	#sorted(
		keys: string[],
		sort: string | undefined,
		totals: Map<string, number>,
		c: Channel,
	): string[] {
		const asc = (a: string, b: string) => {
			const na = Number(a);
			const nb = Number(b);
			return Number.isNaN(na) || Number.isNaN(nb)
				? a.localeCompare(b, undefined, { numeric: true })
				: na - nb;
		};
		switch (sort) {
			case "data":
				return keys;
			case "descending":
				return keys.sort((a, b) => asc(b, a));
			case undefined:
			case "ascending":
				return keys.sort(asc);
		}
		const by = sort ? /^(-?)(x|y)$/.exec(sort) : null;
		if (by) {
			// The total of the other channel. A sort by its own channel sorts the labels.
			if (by[2] === c) return keys.sort((a, b) => (by[1] ? asc(b, a) : asc(a, b)));
			const dir = by[1] ? -1 : 1;
			return keys.sort((a, b) => dir * ((totals.get(a) ?? 0) - (totals.get(b) ?? 0)));
		}
		return keys.sort(asc);
	}

	#label(c: Channel, key: string, multiYear: boolean): string {
		const e = this.#enc(c) as Encoding;
		if (e.timeUnit) return bucketLabel(key, e.timeUnit, multiYear, this.#ctx.locale);
		const step = this.#shaped.bins[c];
		if (step) {
			const fmt = e.format ?? "compact";
			return `${this.#fmt(Number(key), fmt)}–${this.#fmt(Number(key) + step, fmt)}`;
		}
		return e.format ? this.#fmt(key, e.format) : key;
	}

	#multiYear(keys: string[]): boolean {
		return new Set(keys.map((k) => k.slice(0, 4))).size > 1;
	}

	// Series names

	#names(): string[] {
		if (!this.#spec.color) return [""];
		const seen = new Set<string>();
		for (const d of this.#shaped.data)
			seen.add(d.color === null || d.color === undefined ? "" : String(d.color));
		const keys = [...seen].sort((a, b) => {
			const na = Number(a);
			const nb = Number(b);
			return Number.isNaN(na) || Number.isNaN(nb)
				? a.localeCompare(b, undefined, { numeric: true })
				: na - nb;
		});
		return this.#spec.color.sort === "descending" ? keys.reverse() : keys;
	}

	#seriesName(name: string, valueCh: Channel): string {
		if (name) return name;
		const e = this.#enc(valueCh);
		return e?.title ?? e?.field ?? "";
	}

	// Common parts

	#common(legend: boolean): Obj {
		const t = this.#t;
		const o: Obj = {
			animation: !this.#large,
			animationDuration: 300,
			animationDurationUpdate: 200,
			color: t.palette,
			textStyle: { color: t.text, fontFamily: t.fontSans },
			tooltip: {
				confine: true,
				backgroundColor: t.tooltipBg,
				borderColor: t.axis,
				borderWidth: 1,
				padding: [8, 10],
				textStyle: { color: t.text, fontFamily: t.fontSans, fontSize: 12 },
			},
		};
		if (this.#spec.title) {
			o.title = {
				text: this.#spec.title,
				left: 0,
				top: 0,
				textStyle: { color: t.text, fontFamily: t.fontSans, fontSize: 13, fontWeight: 600 },
			};
		}
		if (legend) {
			o.legend = {
				top: this.#spec.title ? 24 : 0,
				left: 0,
				icon: "roundRect",
				itemWidth: 10,
				itemHeight: 10,
				itemGap: 16,
				textStyle: { color: t.muted, fontFamily: t.fontSans, fontSize: 12 },
			};
		}
		return o;
	}

	#top(legend: boolean): number {
		return 16 + (this.#spec.title ? 24 : 0) + (legend ? 24 : 0);
	}

	#grid(legend: boolean): Obj {
		return {
			left: 8,
			right: 16,
			top: this.#top(legend),
			bottom: 8,
			outerBoundsMode: "same",
			outerBoundsContain: "axisLabel",
		};
	}

	// Cartesian marks: line, area, bar, point

	#cartesian(): Obj {
		const t = this.#t;
		const catAx = this.#categoryAxis();
		const names = this.#names();
		const legend = names.length > 1;
		const valueCh: Channel = catAx === "y" ? "x" : "y";
		const cats = catAx ? this.#categories(catAx) : [];
		const series =
			catAx === null ? this.#pairSeries(names) : this.#categorySeries(names, catAx, valueCh, cats);
		const first = series[0];
		if (first && this.#spec.annotate?.length) first.markLine = this.#markLine(catAx);
		const common = this.#common(legend);

		return {
			...common,
			grid: this.#grid(legend),
			xAxis: this.#axis("x", catAx, cats),
			yAxis: this.#axis("y", catAx, cats),
			tooltip: {
				...(common.tooltip as Obj),
				trigger: this.#mark === "point" ? "item" : "axis",
				axisPointer: {
					type: this.#mark === "bar" ? "shadow" : "line",
					shadowStyle: { color: alpha(t.axis, 0.35) },
					lineStyle: { color: t.axis },
				},
				formatter: this.#mark === "point" ? this.#itemTip() : this.#axisTip(catAx, valueCh, cats),
			},
			series,
		};
	}

	#axis(c: Axis, catAx: Axis | null, cats: string[]): Obj {
		const t = this.#t;
		const e = this.#enc(c);
		const label = { color: t.muted, fontFamily: t.fontSans, fontSize: 11 };
		const base: Obj = {
			axisLine: { lineStyle: { color: t.axis } },
			axisTick: { show: false },
		};
		if (e?.title) {
			base.name = e.title;
			base.nameTextStyle = { color: t.muted, fontFamily: t.fontSans, fontSize: 11 };
		}
		if (catAx === c) {
			const multi = this.#multiYear(cats);
			return {
				...base,
				type: "category",
				data: cats,
				inverse: c === "y",
				boundaryGap: this.#mark === "bar",
				splitLine: { show: false },
				axisLabel: { ...label, formatter: (v: string) => this.#label(c, v, multi) },
			};
		}
		if (this.#kind(c) === "temporal") {
			return { ...base, type: "time", splitLine: { show: false }, axisLabel: label };
		}
		const zero = e?.scale?.zero ?? this.#mark !== "point";
		const kind = this.#axisFormat(c);
		return {
			...base,
			type: e?.scale?.type === "log" ? "log" : "value",
			scale: !zero,
			splitLine: { show: true, lineStyle: { color: t.grid } },
			axisLabel: { ...label, formatter: (v: number) => this.#fmt(v, kind) },
		};
	}

	#categorySeries(names: string[], catAx: Axis, valueCh: Channel, cats: string[]): Obj[] {
		const cells = new Map<string, Map<string, number | null>>();
		for (const n of names) cells.set(n, new Map());
		for (const d of this.#shaped.data) {
			const cat = d[catAx];
			if (cat === null || cat === undefined) continue;
			const name = d.color === null || d.color === undefined ? "" : String(d.color);
			cells.get(this.#spec.color ? name : "")?.set(String(cat), num(d[valueCh]));
		}
		if (this.#spec.stack === "normalize") {
			for (const cat of cats) {
				const total = names.reduce((s, n) => s + (cells.get(n)?.get(cat) ?? 0), 0);
				for (const n of names) {
					const v = cells.get(n)?.get(cat);
					if (v !== null && v !== undefined) cells.get(n)?.set(cat, total === 0 ? 0 : v / total);
				}
			}
		}
		return names.map((name) =>
			this.#seriesOf(
				this.#seriesName(name, valueCh),
				cats.map((c) => cells.get(name)?.get(c) ?? null),
				catAx,
			),
		);
	}

	#seriesOf(name: string, data: unknown[], catAx: Axis | null): Obj {
		const horizontal = catAx === "y";
		const s: Obj = { name, data, emphasis: { focus: "series" } };
		switch (this.#mark) {
			case "bar":
				Object.assign(s, {
					type: "bar",
					barMaxWidth: 48,
					itemStyle: { borderRadius: horizontal ? [0, 2, 2, 0] : [2, 2, 0, 0] },
				});
				break;
			case "area":
				Object.assign(s, { type: "line", areaStyle: { opacity: 0.22 } });
				break;
			case "point":
				Object.assign(s, { type: "scatter" });
				break;
			default:
				Object.assign(s, { type: "line" });
		}
		if (s.type === "line") {
			Object.assign(s, {
				showSymbol: false,
				symbol: "circle",
				symbolSize: 6,
				lineStyle: { width: 2 },
				connectNulls: false,
			});
		}
		if (this.#spec.stack && this.#mark !== "point") s.stack = "total";
		if (this.#large) {
			s.large = true;
			s.largeThreshold = 2000;
			if (this.#mark === "line" || this.#mark === "area") s.sampling = "lttb";
		}
		return s;
	}

	#pairSeries(names: string[]): Obj[] {
		const xTime = this.#kind("x") === "temporal";
		const yTime = this.#kind("y") === "temporal";
		const sizeEnc = this.#spec.size;
		const point = (d: Datum): unknown[] | null => {
			const x = xTime ? toMs(d.x) : num(d.x);
			const y = yTime ? toMs(d.y) : num(d.y);
			if (x === null || y === null) return null;
			return sizeEnc ? [x, y, num(d.size) ?? 0] : [x, y];
		};
		let lo = Number.POSITIVE_INFINITY;
		let hi = Number.NEGATIVE_INFINITY;
		if (sizeEnc) {
			for (const d of this.#shaped.data) {
				const n = num(d.size);
				if (n === null) continue;
				lo = Math.min(lo, n);
				hi = Math.max(hi, n);
			}
		}
		return names.map((name) => {
			const data = this.#shaped.data
				.filter((d) => (this.#spec.color ? String(d.color ?? "") === name : true))
				.map(point)
				.filter((p): p is unknown[] => p !== null);
			if (this.#mark === "line" || this.#mark === "area")
				data.sort((a, b) => (a[0] as number) - (b[0] as number));
			const s = this.#seriesOf(this.#seriesName(name, "y"), data, null);
			if (sizeEnc && this.#mark === "point") {
				const [min, max] = SIZE_RANGE;
				s.symbolSize = (v: number[]) =>
					hi > lo ? min + (((v[2] ?? lo) - lo) / (hi - lo)) * (max - min) : (min + max) / 2;
			} else if (this.#mark === "point") {
				s.symbolSize = 8;
			}
			return s;
		});
	}

	#markLine(catAx: Axis | null): Obj {
		const t = this.#t;
		const data = (this.#spec.annotate ?? []).map((a) => {
			const axis: Axis = a.x !== undefined ? "x" : "y";
			const key = this.#annotationValue(
				axis,
				(axis === "x" ? a.x : a.y) as string | number | boolean | null,
				catAx,
			);
			const line: Obj = axis === "x" ? { xAxis: key } : { yAxis: key };
			line.name = a.text ?? "";
			line.label = a.text ? { show: true, formatter: a.text } : { show: false };
			return line;
		});
		return {
			silent: true,
			symbol: "none",
			animation: false,
			lineStyle: { color: t.text, width: 1, type: "solid" },
			label: {
				color: t.text,
				fontFamily: t.fontSans,
				fontSize: 11,
				fontWeight: 500,
				position: "end",
			},
			data,
		};
	}

	#annotationValue(axis: Axis, v: unknown, catAx: Axis | null): string | number {
		const e = this.#enc(axis);
		if (catAx === axis) {
			return e?.timeUnit ? (bucketOf(v, e.timeUnit, this.#ctx.timeZone) ?? String(v)) : String(v);
		}
		if (this.#kind(axis) === "temporal") return toMs(v) ?? String(v);
		return num(v) ?? String(v);
	}

	#axisTip(catAx: Axis | null, valueCh: Channel, cats: string[]) {
		const multi = this.#multiYear(cats);
		const tip = this.#tipFormat(valueCh);
		const headCh: Channel = catAx ?? "x";
		return (params: unknown): string => {
			const ps = (Array.isArray(params) ? params : [params]) as Obj[];
			const p0 = ps[0];
			if (!p0) return "";
			const av = p0.axisValue as string | number;
			const head = catAx
				? this.#label(catAx, String(av), multi)
				: this.#kind(headCh) === "temporal"
					? this.#fmt(av, "date")
					: this.#fmt(av, this.#axisFormat(headCh));
			const lines = ps.map((p) => {
				const raw = p.value;
				const v = Array.isArray(raw) ? raw[raw.length - 1] : raw;
				return `<div style="display:flex;justify-content:space-between;gap:16px"><span>${p.marker ?? ""}${esc(p.seriesName ?? "")}</span><b>${esc(this.#fmt(v, tip))}</b></div>`;
			});
			return `<div style="margin-bottom:4px">${esc(head)}</div>${lines.join("")}`;
		};
	}

	#itemTip() {
		const x = this.#enc("x");
		const y = this.#enc("y");
		const xv = (v: unknown) =>
			this.#kind("x") === "temporal" ? this.#fmt(v, "date") : this.#fmt(v, x?.format ?? "number");
		const yv = (v: unknown) =>
			this.#kind("y") === "temporal" ? this.#fmt(v, "date") : this.#fmt(v, y?.format ?? "number");
		return (p: unknown): string => {
			const { marker, seriesName, value } = p as {
				marker?: string;
				seriesName?: string;
				value: unknown[];
			};
			const row = (k: string, v: string) =>
				`<div style="display:flex;justify-content:space-between;gap:16px"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
			const size = this.#spec.size;
			return [
				`<div style="margin-bottom:4px">${marker ?? ""}${esc(seriesName ?? "")}</div>`,
				row(x?.title ?? x?.field ?? "x", xv(value[0])),
				row(y?.title ?? y?.field ?? "y", yv(value[1])),
				size ? row(size.title ?? size.field, this.#fmt(value[2], size.format ?? "number")) : "",
			].join("");
		};
	}

	// Heatmap: rect

	#heatmap(): Obj {
		const t = this.#t;
		const xs = this.#categories("x");
		const ys = this.#categories("y");
		const cells = new Map<string, number>();
		for (const d of this.#shaped.data) {
			if (d.x === null || d.y === null || d.x === undefined || d.y === undefined) continue;
			const key = `${d.x}\u0000${d.y}`;
			const v = this.#spec.color ? num(d.color) : 1;
			if (v !== null) cells.set(key, this.#spec.color ? v : (cells.get(key) ?? 0) + v);
		}
		const data: number[][] = [];
		for (const [i, x] of xs.entries()) {
			for (const [j, y] of ys.entries()) {
				const v = cells.get(`${x}\u0000${y}`);
				if (v !== undefined) data.push([i, j, v]);
			}
		}
		const values = data.map((r) => r[2] as number);
		const min = values.length ? Math.min(...values) : 0;
		const max = values.length ? Math.max(...values) : 1;
		const kind = this.#spec.color?.format ?? "compact";
		const mx = this.#multiYear(xs);
		const my = this.#multiYear(ys);
		const axis = (c: Axis, keys: string[], multi: boolean): Obj => ({
			type: "category",
			data: keys,
			inverse: c === "y",
			splitArea: { show: false },
			axisLine: { lineStyle: { color: t.axis } },
			axisTick: { show: false },
			axisLabel: {
				color: t.muted,
				fontFamily: t.fontSans,
				fontSize: 11,
				formatter: (v: string) => this.#label(c, v, multi),
			},
		});
		const common = this.#common(false);
		return {
			...common,
			grid: { ...this.#grid(true), top: this.#top(true) },
			xAxis: axis("x", xs, mx),
			yAxis: axis("y", ys, my),
			visualMap: {
				type: "continuous",
				min,
				max,
				calculable: false,
				orient: "horizontal",
				left: 0,
				top: this.#spec.title ? 24 : 0,
				itemWidth: 10,
				itemHeight: 120,
				text: [this.#fmt(max, kind), this.#fmt(min, kind)],
				textStyle: { color: t.muted, fontFamily: t.fontSans, fontSize: 11 },
				inRange: { color: [t.grid, t.palette[0]] },
			},
			tooltip: {
				...(common.tooltip as Obj),
				trigger: "item",
				formatter: (p: unknown) => {
					const [i = 0, j = 0, v] = (p as { value: number[] }).value;
					return `<div style="margin-bottom:4px">${esc(this.#label("x", xs[i] ?? "", mx))}, ${esc(this.#label("y", ys[j] ?? "", my))}</div><b>${esc(this.#fmt(v, this.#spec.color?.format ?? "number"))}</b>`;
				},
			},
			series: [
				{
					type: "heatmap",
					data,
					label: { show: false },
					itemStyle: { borderColor: t.tooltipBg, borderWidth: 1 },
					emphasis: { itemStyle: { borderColor: t.text } },
				},
			],
		};
	}

	// Arc (pie and donut) and funnel

	#slices(): Obj {
		const t = this.#t;
		const catCh = this.#sliceChannel("name");
		const valCh = this.#sliceChannel("value");
		const sums = new Map<string, number>();
		for (const d of this.#shaped.data) {
			const name = catCh ? d[catCh] : null;
			const v = valCh ? num(d[valCh]) : null;
			if (name === null || name === undefined || v === null) continue;
			sums.set(String(name), (sums.get(String(name)) ?? 0) + v);
		}
		let data = [...sums].map(([name, value]) => ({ name, value }));
		const funnel = this.#mark === "funnel";
		if (funnel) data.sort((a, b) => b.value - a.value);
		else if (this.#spec.color?.sort) data = this.#sortSlices(data);
		const kind = valCh ? (this.#enc(valCh)?.format ?? "number") : "number";
		const total = data.reduce((s, d) => s + d.value, 0);
		const legend = !funnel && data.length > 1;
		const common = this.#common(legend);
		const inner = typeof this.#spec.mark === "object" ? (this.#spec.mark.innerRadius ?? 0) : 0;
		const series: Obj = funnel
			? {
					type: "funnel",
					data,
					sort: "descending",
					gap: 2,
					left: 8,
					right: "30%",
					top: this.#top(false),
					bottom: 8,
					itemStyle: { borderColor: t.tooltipBg, borderWidth: 1 },
					label: {
						show: true,
						position: "right",
						color: t.text,
						fontFamily: t.fontSans,
						fontSize: 12,
						formatter: (p: { name: string; value: number }) =>
							`${p.name}  ${this.#fmt(p.value, kind)}`,
					},
					labelLine: { lineStyle: { color: t.axis } },
				}
			: {
					type: "pie",
					data,
					radius: [`${Math.round(Math.min(inner, 0.95) * PIE_RADIUS)}%`, `${PIE_RADIUS}%`],
					center: ["50%", legend ? "56%" : "50%"],
					itemStyle: { borderColor: t.tooltipBg, borderWidth: 2 },
					label: { show: false },
					labelLine: { show: false },
					emphasis: { scaleSize: 4 },
				};
		return {
			...common,
			tooltip: {
				...(common.tooltip as Obj),
				trigger: "item",
				formatter: (p: unknown) => {
					const { marker, name, value } = p as { marker?: string; name: string; value: number };
					const share = total > 0 ? ` (${this.#fmt(value / total, "pct")})` : "";
					return `${marker ?? ""}${esc(name)}: <b>${esc(this.#fmt(value, kind))}</b>${share}`;
				},
			},
			series: [series],
		};
	}

	#sortSlices(data: { name: string; value: number }[]) {
		const out = data.sort((a, b) => a.name.localeCompare(b.name));
		return this.#spec.color?.sort === "descending" ? out.reverse() : out;
	}

	// The name of a slice is the color, or the nominal axis. The value is theta, or the number axis.
	#sliceChannel(role: "name" | "value"): Channel | null {
		const s = this.#spec;
		if (role === "name") {
			if (s.color) return "color";
			if (s.x && this.#kind("x") !== "quantitative") return "x";
			if (s.y && this.#kind("y") !== "quantitative") return "y";
			return null;
		}
		if (s.theta) return "theta";
		if (s.x && this.#kind("x") === "quantitative") return "x";
		if (s.y && this.#kind("y") === "quantitative") return "y";
		return null;
	}
}
