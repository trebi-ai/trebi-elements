// The rules of the t-bars block with no DOM. The mail renderer of trebi follows the same rules.
import { type Tone, toneOf } from "./tone";

export type BarRow = {
	label: string;
	value?: number | null;
	values?: (number | null)[];
	text?: string;
	tone?: string;
	note?: string;
};

export type BarsBlock = {
	title?: string;
	min?: number;
	max?: number;
	unit?: string;
	format?: string;
	band?: { from: number; to: number; label?: string };
	ref?: { value: number; label?: string };
	color?: number | string;
	tones?: [number, number];
	invert?: boolean;
	series?: { name: string; color?: number | string }[];
	legend?: boolean;
	rows: BarRow[];
};

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const NO_DATA = "no data";

export const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The color of a palette index (1 to 8) or a hex color. Any other value is palette 1. */
export function barColor(c: number | string | undefined): string {
	if (typeof c === "string" && HEX.test(c.trim())) return c.trim();
	const n = typeof c === "string" && /^\d+$/.test(c.trim()) ? Number(c) : c;
	return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 8
		? `var(--t-chart-${n})`
		: "var(--t-chart-1)";
}

/** The sum of a stacked row, or null when it has no number. */
export const sumOf = (values: (number | null)[]): number | null => {
	const nums = values.filter(isNum);
	return nums.length ? nums.reduce((a, b) => a + b, 0) : null;
};

/** The value of a row: the value, or the sum of a stacked row. */
export const rowValue = (row: BarRow): number | null =>
	Array.isArray(row.values) ? sumOf(row.values) : isNum(row.value) ? row.value : null;

/** The text of a row: text, else the value with the decimals of format and the unit. */
export function barText(row: BarRow, b: BarsBlock): string {
	if (typeof row.text === "string" && row.text !== "") return row.text;
	const v = rowValue(row);
	if (v === null) return NO_DATA;
	const f = b.format;
	const num = f ? v.toFixed(f.includes(".") ? f.length - f.lastIndexOf(".") - 1 : 0) : String(v);
	return `${num}${b.unit ?? ""}`;
}

/** The tone of a row: its own tone, else the place of its value against tones [a, b]. */
export function barTone(row: BarRow, b: BarsBlock): Tone | null {
	const own = toneOf(row.tone ?? null);
	if (own) return own;
	const v = rowValue(row);
	if (v === null || !Array.isArray(b.tones) || !isNum(b.tones[0]) || !isNum(b.tones[1]))
		return null;
	const [low, high] = b.tones;
	const [under, over]: Tone[] = b.invert ? ["good", "warn"] : ["warn", "good"];
	if (v < low) return under as Tone;
	if (v >= high) return over as Tone;
	return null;
}
