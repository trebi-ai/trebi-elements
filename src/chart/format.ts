import type { TimeUnit } from "./spec";
import { isDateOnly, keyFields, toMs } from "./time";

const numberFormats = new Map<string, Intl.NumberFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();

function numberFormat(
	locale: string | undefined,
	opts: Intl.NumberFormatOptions,
): Intl.NumberFormat {
	const id = `${locale ?? ""}|${JSON.stringify(opts)}`;
	let f = numberFormats.get(id);
	if (!f) {
		f = new Intl.NumberFormat(locale, opts);
		numberFormats.set(id, f);
	}
	return f;
}

function dateFormat(
	locale: string | undefined,
	opts: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
	const id = `${locale ?? ""}|${JSON.stringify(opts)}`;
	let f = dateFormats.get(id);
	if (!f) {
		f = new Intl.DateTimeFormat(locale, opts);
		dateFormats.set(id, f);
	}
	return f;
}

const lowerK = (s: string) => s.replace(/(\d)K\b/, "$1k");

const DATE_KINDS: Record<string, Intl.DateTimeFormatOptions> = {
	date: { dateStyle: "medium" },
	datetime: { dateStyle: "medium", timeStyle: "short" },
	month: { month: "short", year: "numeric" },
	year: { year: "numeric" },
};

/**
 * Formats a value for a label or a tooltip. Kinds: money, money:<currency>, pct (0.31 is 31%),
 * compact (1.2k, 3.4M), number, date, datetime, month, year. Dates use the zone of the viewer.
 * Any other kind returns the text of the value.
 */
export function formatValue(v: unknown, kind: string, locale?: string, timeZone?: string): string {
	if (v === null || v === undefined) return "";
	const [name = "", arg] = kind.split(":");
	const dateKind = DATE_KINDS[name];
	if (dateKind) {
		const ms = toMs(v);
		if (ms === null) return String(v);
		const zone = isDateOnly(v) ? "UTC" : timeZone;
		return dateFormat(locale, { ...dateKind, timeZone: zone }).format(ms);
	}
	if (typeof v !== "number" || !Number.isFinite(v)) return String(v);
	switch (name) {
		case "money": {
			const currency = arg || "USD";
			const compact = Math.abs(v) >= 10_000;
			return lowerK(
				numberFormat(locale, {
					style: "currency",
					currency,
					notation: compact ? "compact" : "standard",
					...(compact
						? { maximumSignificantDigits: 3 }
						: { minimumFractionDigits: Number.isInteger(v) ? 0 : 2 }),
				}).format(v),
			);
		}
		case "pct":
			return numberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(v);
		case "compact":
			return lowerK(
				numberFormat(locale, { notation: "compact", maximumSignificantDigits: 3 }).format(v),
			);
		case "number":
			return numberFormat(locale, { maximumFractionDigits: 2 }).format(v);
		default:
			return String(v);
	}
}

/** The label of a time bucket. The year shows only when the chart spans more than one year. */
export function bucketLabel(
	key: string,
	unit: TimeUnit,
	multiYear: boolean,
	locale?: string,
): string {
	const f = keyFields(key, unit);
	const yy = String(f.y).slice(-2);
	const at = (opts: Intl.DateTimeFormatOptions) =>
		dateFormat(locale, { ...opts, timeZone: "UTC" }).format(Date.UTC(f.y, f.m - 1, f.d, f.h));
	switch (unit) {
		case "year":
			return String(f.y);
		case "quarter":
			return `${key.slice(key.indexOf("Q"))}${multiYear ? ` ${f.y}` : ""}`;
		case "month":
			return `${at({ month: "short" })}${multiYear ? ` ${yy}` : ""}`;
		case "week":
		case "day":
			return `${at({ month: "short", day: "numeric" })}${multiYear ? ` ${yy}` : ""}`;
		case "hour":
			return at({ hour: "numeric", minute: "2-digit", hourCycle: "h23" });
	}
}
