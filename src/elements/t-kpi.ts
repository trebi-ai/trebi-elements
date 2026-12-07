import { formatValue } from "../chart/format";
import type { TimeUnit } from "../chart/spec";
import { readChartTheme } from "../chart/theme";
import { bucketOf, fillKeys } from "../chart/time";
import { aggregate } from "../data/aggregate";
import { aggName, parseAggregate } from "../data/expr";
import type { Aggregate, Row } from "../data/types";
import type { BlockImage } from "../runtime/protocol";
import { barColor } from "./bars";
import { TElement } from "./base";
import { type Snapshottable, settled } from "./snapshot";
import { toneOf, toneRules } from "./tone";

const STYLE = `
:host { display: block; }
[part="kpi"] { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
[part="label"] { font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--t-muted-foreground); }
[part="figure"] { display: flex; align-items: baseline; gap: 4px; flex-wrap: wrap; line-height: 1.15; }
[part="value"] { font-size: 28px; font-weight: 600; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
[part="unit"] { font-size: 14px; font-weight: 500; color: var(--t-muted-foreground); }
[part="change"] { --tone: var(--t-muted-foreground); padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; line-height: 1.4; color: var(--tone); background: color-mix(in oklch, var(--tone) 14%, transparent); }
[part="change"][data-trend="up"] { --tone: var(--t-ok); }
[part="change"][data-trend="down"] { --tone: var(--t-fail); }
${toneRules('[part="change"]', "--tone")}
[part="change"][data-tone="info"] { --tone: var(--t-muted-foreground); }
[part="spark"] { display: block; width: 100%; height: 24px; margin-top: 2px; overflow: visible; }
[part="spark"] polyline { fill: none; stroke: var(--spark, var(--t-primary)); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
`;

const UNITS = ["year", "quarter", "month", "week", "day", "hour"];
const BUCKET = "__bucket";

/** The text of a number in the form that the format asks for. */
const text = (v: number | null, format: string) =>
	v === null ? "—" : format ? formatValue(v, format) : formatValue(v, "number");

/**
 * One number of a dataset. Attributes: data, value ("sum(amount)", "count()"), format
 * (money, pct, compact, number), label, unit (smaller text after the value), color (the
 * palette index or hex color of the trend line), trend ("<time column>:<unit>").
 * With trend, the value is the newest period. The element shows the change from the period
 * before and a sparkline of all periods.
 *
 * With no data and with element text, the text is the value (a number that the server
 * computed). Then delta is the change line, and tone (good, warn, bad, info, neutral) sets its
 * color. With no tone, a delta that starts with + is good and one with - is bad. spark is a JSON
 * list of numbers for the trend line; a null is a gap.
 */
export class TKpi extends TElement implements Snapshottable {
	static observedAttributes = [
		"data",
		"value",
		"format",
		"label",
		"trend",
		"delta",
		"tone",
		"unit",
		"spark",
		"color",
	];

	#text = new MutationObserver(() => this.schedule());

	constructor() {
		super(STYLE);
	}

	protected override connected(): void {
		this.#text.observe(this, { childList: true, characterData: true, subtree: true });
	}

	protected override disconnected(): void {
		this.#text.disconnect();
	}

	protected async load(gen: number): Promise<void> {
		const literal = this.textContent?.trim() ?? "";
		if (!this.getAttribute("data") && literal) {
			this.follow(null);
			this.#renderLiteral(literal);
			this.show("ready");
			this.dispatchEvent(new Event("draw"));
			return;
		}
		const source = this.sourceOf(this.getAttribute("data"));
		const agg: Aggregate = parseAggregate(this.getAttribute("value") ?? "count()");
		const trend = this.#trend();
		const format = this.getAttribute("format") ?? "";
		this.show("loading");

		let value: number | null;
		let series: { key: string; v: number | null }[] = [];
		if (trend) {
			const cols = [trend.column, ...(agg.column ? [agg.column] : [])];
			const rs = await source.query({ columns: [...new Set(cols)] });
			if (!this.current(gen)) return;
			series = this.#series(rs.rows, agg, trend);
			value = series.at(-1)?.v ?? null;
		} else {
			const rs = await source.query({ aggregates: [agg] });
			if (!this.current(gen)) return;
			const v = rs.rows[0]?.[aggName(agg)];
			value = typeof v === "number" ? v : v === null || v === undefined ? null : Number(v);
		}
		this.#render(value, series, format, trend?.unit);
		this.show("ready");
		this.dispatchEvent(new Event("draw"));
	}

	/** The label, the value and the change as a PNG on the panel color. */
	async snapshot(): Promise<BlockImage | null> {
		if ((await settled(this)) !== "ready") return null;
		const line = (part: string) =>
			this.content.querySelector(`[part="${part}"]`)?.textContent ?? "";
		const unit = line("unit");
		const rows = [
			{ text: line("label"), size: 12, weight: 400, muted: true },
			{
				text: unit ? `${line("value")} ${unit}` : line("value"),
				size: 28,
				weight: 600,
				muted: false,
			},
			{ text: line("change"), size: 12, weight: 400, muted: true },
		].filter((r) => r.text);
		const theme = readChartTheme(this);
		const scale = 2;
		const width = 240;
		const height = 16 + rows.reduce((h, r) => h + r.size * 1.4 + 4, 0);
		const canvas = document.createElement("canvas");
		canvas.width = width * scale;
		canvas.height = Math.ceil(height) * scale;
		const ctx = canvas.getContext("2d");
		if (!ctx) return null;
		ctx.scale(scale, scale);
		ctx.fillStyle = theme.tooltipBg;
		ctx.fillRect(0, 0, width, height);
		ctx.textBaseline = "top";
		let y = 8;
		for (const r of rows) {
			ctx.fillStyle = r.muted ? theme.muted : theme.text;
			ctx.font = `${r.weight} ${r.size}px ${theme.fontSans}`;
			ctx.fillText(r.text, 12, y, width - 24);
			y += r.size * 1.4 + 4;
		}
		const url = canvas.toDataURL("image/png");
		return { png: url.slice(url.indexOf(",") + 1) };
	}

	#trend(): { column: string; unit: TimeUnit } | null {
		const t = this.getAttribute("trend");
		if (!t) return null;
		const [column = "", unit = "month"] = t.split(":").map((s) => s.trim());
		if (!column || !UNITS.includes(unit)) {
			throw new Error(
				`The trend attribute is "<time column>:<unit>". The unit is one of ${UNITS.join(", ")}`,
			);
		}
		return { column, unit: unit as TimeUnit };
	}

	#series(rows: Row[], agg: Aggregate, trend: { column: string; unit: TimeUnit }) {
		const marked: Row[] = [];
		for (const r of rows) {
			const key = bucketOf(r[trend.column], trend.unit);
			if (key !== null) marked.push({ ...r, [BUCKET]: key });
		}
		const name = aggName(agg);
		const grouped = aggregate(marked, { groupBy: [BUCKET], aggregates: [agg] });
		const byKey = new Map(grouped.map((g) => [String(g[BUCKET]), g[name]]));
		const keys = fillKeys([...byKey.keys()].sort(), trend.unit);
		return keys.map((key) => {
			const v = byKey.get(key);
			return {
				key,
				v:
					v === undefined
						? agg.fn === "count" || agg.fn === "sum" || agg.fn === "distinct"
							? 0
							: null
						: Number(v),
			};
		});
	}

	/** The box with the label, the value and the unit. */
	#box(value: string, unit: string): HTMLElement {
		const box = document.createElement("div");
		box.setAttribute("part", "kpi");
		const label = document.createElement("div");
		label.setAttribute("part", "label");
		label.textContent = this.getAttribute("label") ?? "";
		label.hidden = !label.textContent;
		const big = document.createElement("div");
		big.setAttribute("part", "value");
		big.textContent = value;
		const figure = document.createElement("div");
		figure.setAttribute("part", "figure");
		figure.append(big);
		if (unit) {
			const u = document.createElement("span");
			u.setAttribute("part", "unit");
			u.textContent = unit;
			figure.append(u);
		}
		box.append(label, figure);
		return box;
	}

	#unit(): string {
		return this.getAttribute("unit")?.trim() ?? "";
	}

	#color(): string | undefined {
		const c = this.getAttribute("color")?.trim();
		return c ? barColor(c) : undefined;
	}

	#spark(): (number | null)[] | null {
		const raw = this.getAttribute("spark");
		if (!raw?.trim()) return null;
		let list: unknown;
		try {
			list = JSON.parse(raw);
		} catch {
			list = null;
		}
		if (!Array.isArray(list)) throw new Error("The spark attribute is a JSON list of numbers");
		return list.map((v) => (typeof v === "number" && Number.isFinite(v) ? v : null));
	}

	#renderLiteral(value: string): void {
		const values = this.#spark();
		const box = this.#box(value, this.#unit());
		const delta = this.getAttribute("delta")?.trim();
		if (delta) {
			const change = document.createElement("div");
			change.setAttribute("part", "change");
			change.textContent = delta;
			const tone = toneOf(this.getAttribute("tone"));
			if (tone) change.setAttribute("data-tone", tone);
			else if (delta.startsWith("+")) change.setAttribute("data-trend", "up");
			else if (/^[-−]/.test(delta)) change.setAttribute("data-trend", "down");
			box.append(change);
		}
		if (values?.length) box.append(spark(values, this.#color()));
		this.content.replaceChildren(box);
	}

	#render(
		value: number | null,
		series: { key: string; v: number | null }[],
		format: string,
		unit?: string,
	): void {
		const box = this.#box(text(value, format), this.#unit());
		if (series.length >= 2) {
			const prev = series.at(-2)?.v ?? null;
			const change = document.createElement("div");
			change.setAttribute("part", "change");
			if (value !== null && prev !== null && prev !== 0) {
				const pct = ((value - prev) / Math.abs(prev)) * 100;
				const rounded = Math.round(Math.abs(pct));
				const dir = rounded === 0 ? "flat" : pct > 0 ? "up" : "down";
				change.setAttribute("data-trend", dir);
				const mark = dir === "up" ? "▲" : dir === "down" ? "▼" : "–";
				change.textContent = `${mark} ${rounded}% from the ${unit} before`;
			} else {
				change.textContent = `No value for the ${unit} before`;
			}
			box.append(
				change,
				spark(
					series.map((s) => s.v),
					this.#color(),
				),
			);
		}
		this.content.replaceChildren(box);
	}
}

/** The trend line. A null is a gap: each run of numbers is one polyline. */
function spark(values: (number | null)[], color?: string): SVGElement {
	const ns = "http://www.w3.org/2000/svg";
	const svg = document.createElementNS(ns, "svg");
	svg.setAttribute("part", "spark");
	svg.setAttribute("viewBox", "0 0 100 28");
	svg.setAttribute("preserveAspectRatio", "none");
	svg.setAttribute("role", "img");
	svg.setAttribute("aria-label", "Trend");
	if (color) svg.style.setProperty("--spark", color);
	const nums = values.filter((v): v is number => v !== null);
	if (!nums.length) return svg;
	const min = Math.min(...nums);
	const span = Math.max(...nums) - min;
	// A flat line sits in the middle.
	const y = (v: number) => (span ? 26 - ((v - min) / span) * 24 : 14);
	const point = (v: number, i: number) => `${(i / Math.max(values.length - 1, 1)) * 100},${y(v)}`;
	const runs: string[][] = [];
	values.forEach((v, i) => {
		if (v === null) return;
		const last = runs.at(-1);
		if (last && values[i - 1] !== null && i > 0) last.push(point(v, i));
		else runs.push([point(v, i)]);
	});
	for (const pts of runs) {
		const line = document.createElementNS(ns, "polyline");
		// A lone point shows as a dot.
		line.setAttribute("points", (pts.length === 1 ? [pts[0], pts[0]] : pts).join(" "));
		svg.append(line);
	}
	return svg;
}
