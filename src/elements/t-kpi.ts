import { formatValue } from "../chart/format";
import type { TimeUnit } from "../chart/spec";
import { readChartTheme } from "../chart/theme";
import { bucketOf, fillKeys } from "../chart/time";
import { aggregate } from "../data/aggregate";
import { aggName, parseAggregate } from "../data/expr";
import type { Aggregate, Row } from "../data/types";
import type { BlockImage } from "../runtime/protocol";
import { TElement } from "./base";
import { type Snapshottable, settled } from "./snapshot";
import { toneOf, toneRules } from "./tone";

const STYLE = `
:host { display: block; }
[part="kpi"] { display: flex; flex-direction: column; gap: 4px; }
[part="label"] { font-size: 12px; color: var(--t-muted-foreground); }
[part="value"] { font-size: 28px; font-weight: 600; line-height: 1.15; font-variant-numeric: tabular-nums; }
[part="change"] { font-size: 12px; color: var(--t-muted-foreground); }
[part="change"][data-trend="up"] { color: var(--t-ok); }
[part="change"][data-trend="down"] { color: var(--t-fail); }
${toneRules('[part="change"]', "color")}
[part="spark"] { display: block; width: 100%; max-width: 160px; height: 28px; margin-top: 4px; }
[part="spark"] polyline { fill: none; stroke: var(--t-primary); stroke-width: 1.5; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
`;

const UNITS = ["year", "quarter", "month", "week", "day", "hour"];
const BUCKET = "__bucket";

/** The text of a number in the form that the format asks for. */
const text = (v: number | null, format: string) =>
	v === null ? "—" : format ? formatValue(v, format) : formatValue(v, "number");

/**
 * One number of a dataset. Attributes: data, value ("sum(amount)", "count()"), format
 * (money, pct, compact, number), label, trend ("<time column>:<unit>").
 * With trend, the value is the newest period. The element shows the change from the period
 * before and a sparkline of all periods.
 *
 * With no data and with element text, the text is the value (a number that the server
 * computed). Then delta is the change line, and tone (good, warn, bad, info, neutral) sets its
 * color. With no tone, a delta that starts with + is good and one with - is bad.
 */
export class TKpi extends TElement implements Snapshottable {
	static observedAttributes = ["data", "value", "format", "label", "trend", "delta", "tone"];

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
		const rows = [
			{ text: line("label"), size: 12, weight: 400, muted: true },
			{ text: line("value"), size: 28, weight: 600, muted: false },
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

	/** The box with the label and the value. */
	#box(value: string): HTMLElement {
		const box = document.createElement("div");
		box.setAttribute("part", "kpi");
		const label = document.createElement("div");
		label.setAttribute("part", "label");
		label.textContent = this.getAttribute("label") ?? "";
		label.hidden = !label.textContent;
		const big = document.createElement("div");
		big.setAttribute("part", "value");
		big.textContent = value;
		box.append(label, big);
		return box;
	}

	#renderLiteral(value: string): void {
		const box = this.#box(value);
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
		this.content.replaceChildren(box);
	}

	#render(
		value: number | null,
		series: { key: string; v: number | null }[],
		format: string,
		unit?: string,
	): void {
		const box = this.#box(text(value, format));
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
			box.append(change, spark(series.map((s) => s.v)));
		}
		this.content.replaceChildren(box);
	}
}

function spark(values: (number | null)[]): SVGElement {
	const ns = "http://www.w3.org/2000/svg";
	const svg = document.createElementNS(ns, "svg");
	svg.setAttribute("part", "spark");
	svg.setAttribute("viewBox", "0 0 100 28");
	svg.setAttribute("preserveAspectRatio", "none");
	svg.setAttribute("role", "img");
	svg.setAttribute("aria-label", "Trend");
	const nums = values.map((v) => v ?? 0);
	const min = Math.min(...nums);
	const span = Math.max(...nums) - min || 1;
	const pts = nums.map(
		(v, i) => `${(i / Math.max(nums.length - 1, 1)) * 100},${26 - ((v - min) / span) * 24}`,
	);
	const line = document.createElementNS(ns, "polyline");
	line.setAttribute("points", pts.join(" "));
	svg.append(line);
	return svg;
}
