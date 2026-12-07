import {
	type BarRow,
	type BarsBlock,
	barColor,
	barText,
	barTone,
	isNum,
	rowValue,
	sumOf,
} from "./bars";
import { TElement } from "./base";
import { TONES } from "./tone";

export { type BarRow, type BarsBlock, barColor, barText, barTone } from "./bars";

const STYLE = `
:host { display: block; }
[part="title"] { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; margin-bottom: 10px; font-size: 14px; font-weight: 600; }
[part="key"] { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 400; color: var(--t-muted-foreground); }
[part="rows"] { display: grid; grid-template-columns: max-content 1fr max-content; column-gap: 10px; }
[part="rows"][data-notes] { grid-template-columns: max-content max-content 1fr max-content; }
[part="content"] { --base: var(--t-chart-1); }
[part="row"] { --bar: var(--base); display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; min-height: 26px; }
[part="label"] { font-size: 12.5px; color: var(--t-muted-foreground); white-space: nowrap; }
[part="note"] { font-size: 12px; color: var(--t-foreground); opacity: 0.85; white-space: nowrap; font-variant-numeric: tabular-nums; }
[part="lane"] { position: relative; min-width: 40px; }
[part="track"] { position: relative; display: flex; height: 10px; overflow: hidden; border-radius: var(--t-radius); background: var(--t-border-strong); }
[part="band"] { position: absolute; top: 0; bottom: 0; background: color-mix(in oklch, var(--base) 24%, var(--t-border-strong)); }
[part="fill"] { position: relative; height: 100%; border-radius: var(--t-radius); background: var(--bar); }
[part="segment"] { height: 100%; }
[part="ref"] { position: absolute; top: -4px; bottom: -4px; width: 0; border-left: 2px dashed var(--t-foreground); opacity: 0.55; transform: translateX(-1px); }
[part="text"] { min-width: 44px; text-align: right; font-size: 12.5px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
[part="text"][data-tone] { color: var(--bar); }
[part="text"][data-empty] { font-weight: 500; color: var(--t-text-faint); }
[part="legend"] { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 8px; font-size: 12px; color: var(--t-muted-foreground); }
[part="legend-item"] { display: inline-flex; align-items: center; gap: 6px; }
.swatch { flex: none; width: 9px; height: 9px; border-radius: 2px; }
.swatch.band { width: 14px; background: color-mix(in oklch, var(--base) 24%, var(--t-border-strong)); }
.swatch.ref { width: 0; height: 12px; border-radius: 0; border-left: 2px dashed var(--t-foreground); opacity: 0.55; }
`;

const ATTRS = [
	"title",
	"min",
	"max",
	"unit",
	"format",
	"band",
	"ref",
	"color",
	"tones",
	"invert",
	"series",
	"legend",
	"rows",
] as const;
const TEXT_ATTRS = new Set(["title", "unit", "format"]);
const FLAG_ATTRS = new Set(["invert", "legend"]);

/**
 * Rows of horizontal bars with no dataset. Each attribute is one key of the t-bars block:
 * title, unit, and format are text; invert and legend are flags; the others are JSON.
 * A row with values is stacked and fills the track with the share of each series.
 */
export class TBars extends TElement {
	static observedAttributes = [...ATTRS];

	constructor() {
		super(STYLE);
	}

	protected async load(): Promise<void> {
		this.#render(this.#block());
		this.show("ready");
		this.dispatchEvent(new Event("draw"));
	}

	#block(): BarsBlock {
		const out: Record<string, unknown> = {};
		for (const name of ATTRS) {
			const raw = this.getAttribute(name);
			if (raw === null) continue;
			if (TEXT_ATTRS.has(name)) out[name] = raw;
			else if (FLAG_ATTRS.has(name)) out[name] = raw.trim() !== "false";
			else if (name === "color" && raw.trim().startsWith("#")) out[name] = raw.trim();
			else {
				try {
					out[name] = JSON.parse(raw);
				} catch (err) {
					throw new Error(`The ${name} attribute is not valid JSON: ${(err as Error).message}`);
				}
			}
		}
		if (!Array.isArray(out.rows)) throw new Error("The rows attribute must be a JSON list of rows");
		return out as BarsBlock;
	}

	#render(b: BarsBlock): void {
		const part = (tag: string, name: string, text?: string) => {
			const el = document.createElement(tag);
			el.setAttribute("part", name);
			if (text !== undefined) el.textContent = text;
			return el;
		};
		const swatch = (kind: string, color?: string) => {
			const s = document.createElement("span");
			s.className = `swatch ${kind}`;
			if (color) s.style.background = color;
			return s;
		};
		const min = isNum(b.min) ? b.min : 0;
		const plain = b.rows.filter((r) => !Array.isArray(r?.values)).map((r) => rowValue(r));
		const max = isNum(b.max) ? b.max : Math.max(min, ...plain.filter(isNum));
		const span = max - min;
		const pct = (v: number) =>
			span > 0 ? Math.min(100, Math.max(0, ((v - min) / span) * 100)) : 0;
		const series = Array.isArray(b.series) ? b.series : [];
		const seriesColor = (i: number) => barColor(series[i]?.color ?? i + 1);

		const nodes: HTMLElement[] = [];
		const band = b.band && isNum(b.band.from) && isNum(b.band.to) ? b.band : null;
		const ref = b.ref && isNum(b.ref.value) ? b.ref : null;
		if (b.title || band?.label || ref?.label) {
			const title = part("div", "title");
			if (b.title) title.append(document.createTextNode(b.title));
			if (band?.label) {
				const key = part("span", "key");
				key.append(swatch("band"), band.label);
				title.append(key);
			}
			if (ref?.label) {
				const key = part("span", "key");
				key.append(swatch("ref"), ref.label);
				title.append(key);
			}
			nodes.push(title);
		}

		const list = part("div", "rows");
		const notes = b.rows.some((r) => typeof r?.note === "string" && r.note !== "");
		if (notes) list.setAttribute("data-notes", "");
		for (const r of b.rows) {
			const rowData: BarRow = r && typeof r === "object" ? r : { label: "" };
			const row = part("div", "row");
			const tone = barTone(rowData, b);
			if (tone) row.style.setProperty("--bar", `var(${TONES[tone]})`);
			row.append(part("div", "label", String(rowData.label ?? "")));
			if (notes) row.append(part("div", "note", rowData.note ?? ""));

			const lane = part("div", "lane");
			const track = part("div", "track");
			if (band) {
				const el = part("div", "band");
				const from = pct(Math.min(band.from, band.to));
				el.style.left = `${from}%`;
				el.style.width = `${pct(Math.max(band.from, band.to)) - from}%`;
				track.append(el);
			}
			if (Array.isArray(rowData.values)) {
				const total = sumOf(rowData.values) ?? 0;
				rowData.values.forEach((v, i) => {
					if (!isNum(v) || v <= 0 || total <= 0) return;
					const seg = part("div", "segment");
					seg.style.width = `${(v / total) * 100}%`;
					seg.style.background = seriesColor(i);
					seg.title = `${series[i]?.name ?? ""} ${v}`.trim();
					track.append(seg);
				});
			} else {
				const v = rowValue(rowData);
				if (v !== null) {
					const fill = part("div", "fill");
					fill.style.width = `${pct(v)}%`;
					track.append(fill);
				}
			}
			lane.append(track);
			if (ref) {
				const el = part("div", "ref");
				el.style.left = `${pct(ref.value)}%`;
				lane.append(el);
			}
			row.append(lane);

			const text = part("div", "text", barText(rowData, b));
			if (tone) text.setAttribute("data-tone", tone);
			if (rowValue(rowData) === null && !rowData.text) text.setAttribute("data-empty", "");
			row.append(text);
			list.append(row);
		}
		nodes.push(list);

		if (series.length && b.legend !== false) {
			const legend = part("div", "legend");
			series.forEach((s, i) => {
				const item = part("span", "legend-item");
				item.append(swatch("series", seriesColor(i)), String(s?.name ?? ""));
				legend.append(item);
			});
			nodes.push(legend);
		}
		this.content.style.setProperty("--base", barColor(b.color));
		this.content.replaceChildren(...nodes);
	}
}
