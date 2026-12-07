// A small Intl for a runtime that has none (goja in trebi). It covers only the options that
// format.ts and time.ts use. Dates are always UTC.

type Lang = "en" | "pt";
type Part = { type: string; value: string };

const langOf = (locale: string | string[] | undefined): Lang => {
	const l = (Array.isArray(locale) ? locale[0] : locale) ?? "";
	return /^pt\b/i.test(l) ? "pt" : "en";
};

const SYMBOLS: Record<string, string> = { USD: "$", BRL: "R$", EUR: "€" };
const COMPACT: [number, string][] = [
	[1e12, "T"],
	[1e9, "B"],
	[1e6, "M"],
	[1e3, "K"],
];

/** The digits of v with the rounding of the options, before the separators. */
function digits(v: number, o: Intl.NumberFormatOptions, minDefault: number, maxDefault: number) {
	if (o.maximumSignificantDigits !== undefined) {
		const s = Number(v.toPrecision(o.maximumSignificantDigits));
		const text = String(s);
		return text.includes("e") ? s.toFixed(0) : text;
	}
	const min = o.minimumFractionDigits ?? minDefault;
	const max = Math.max(min, o.maximumFractionDigits ?? Math.max(maxDefault, min));
	let text = v.toFixed(max);
	if (max > min) {
		const [int, frac = ""] = text.split(".");
		const kept = frac.replace(/0+$/, "").padEnd(min, "0");
		text = kept ? `${int}.${kept}` : (int as string);
	}
	return text;
}

class NumberFormatLite {
	readonly #lang: Lang;
	readonly #o: Intl.NumberFormatOptions;

	constructor(locale?: string | string[], options: Intl.NumberFormatOptions = {}) {
		this.#lang = langOf(locale);
		this.#o = options;
	}

	format(value: number | bigint): string {
		const o = this.#o;
		let v = Number(value);
		if (!Number.isFinite(v)) return String(v);
		const neg = v < 0 || Object.is(v, -0);
		v = Math.abs(v);
		const style = o.style ?? "decimal";
		if (style === "percent") v *= 100;
		let suffix = "";
		if (o.notation === "compact") {
			const step = COMPACT.find(([n]) => Number(v.toPrecision(3)) >= n);
			if (step) {
				v /= step[0];
				suffix = step[1];
			}
		}
		const [minD, maxD] =
			style === "currency" ? [2, 2] : style === "percent" ? [0, 0] : [0, suffix ? 1 : 3];
		const text = digits(v, o, suffix && style === "currency" ? 0 : minD, maxD);
		const [int = "0", frac] = text.split(".");
		const [group, dec] = this.#lang === "pt" ? [".", ","] : [",", "."];
		const grouped = (o.useGrouping === false ? int : int.replace(/\B(?=(\d{3})+(?!\d))/g, group))
			.concat(frac ? `${dec}${frac}` : "")
			.concat(suffix);
		const sign = neg && Number(text) !== 0 ? "-" : "";
		if (style === "percent") return `${sign}${grouped}%`;
		if (style === "currency") {
			const code = (o.currency ?? "USD").toUpperCase();
			const symbol = SYMBOLS[code];
			if (this.#lang === "pt") {
				return `${sign}${code === "USD" ? "US$" : (symbol ?? code)}\u00a0${grouped}`;
			}
			return symbol ? `${sign}${symbol}${grouped}` : `${sign}${code}\u00a0${grouped}`;
		}
		return `${sign}${grouped}`;
	}
}

const MONTHS: Record<Lang, string[]> = {
	en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
	pt: [
		"jan.",
		"fev.",
		"mar.",
		"abr.",
		"mai.",
		"jun.",
		"jul.",
		"ago.",
		"set.",
		"out.",
		"nov.",
		"dez.",
	],
};

const pad = (n: number) => String(n).padStart(2, "0");

class DateTimeFormatLite {
	readonly #lang: Lang;
	readonly #o: Intl.DateTimeFormatOptions;

	constructor(locale?: string | string[], options: Intl.DateTimeFormatOptions = {}) {
		this.#lang = langOf(locale);
		this.#o = options;
	}

	format(date?: Date | number): string {
		return this.formatToParts(date)
			.map((p) => p.value)
			.join("");
	}

	formatToParts(date?: Date | number): Part[] {
		const d = new Date(date === undefined ? Date.now() : Number(date));
		const o = this.#o;
		const pt = this.#lang === "pt";
		const lit = (value: string): Part => ({ type: "literal", value });
		const f = {
			y: String(d.getUTCFullYear()),
			m: d.getUTCMonth(),
			d: d.getUTCDate(),
			h: d.getUTCHours(),
			min: pad(d.getUTCMinutes()),
		};
		const month = (style: string | undefined): Part => ({
			type: "month",
			value:
				style === "numeric"
					? String(f.m + 1)
					: style === "2-digit"
						? pad(f.m + 1)
						: (MONTHS[this.#lang][f.m] as string),
		});
		const h23 = o.hourCycle === "h23" || o.hourCycle === "h24" || o.hour12 === false || pt;
		const time = (withMinute: boolean): Part[] => {
			const hour = h23 ? f.h : f.h % 12 || 12;
			const out: Part[] = [
				{
					type: "hour",
					value: o.hour === "2-digit" || (h23 && withMinute) ? pad(hour) : String(hour),
				},
			];
			if (withMinute) out.push(lit(":"), { type: "minute", value: f.min });
			if (!h23) out.push(lit(" "), { type: "dayPeriod", value: f.h < 12 ? "AM" : "PM" });
			return out;
		};
		const day: Part = { type: "day", value: String(f.d) };
		const year: Part = { type: "year", value: f.y };

		const parts: Part[] = [];
		if (o.dateStyle) {
			const m = month("short");
			if (pt) parts.push(day, lit(" de "), m, lit(" de "), year);
			else parts.push(m, lit(" "), day, lit(", "), year);
			if (o.timeStyle) parts.push(lit(", "), ...time(true));
			return parts;
		}
		if (o.timeStyle) return time(true);

		const numeric = o.month === "numeric" || o.month === "2-digit";
		if (o.month || o.day || o.year) {
			const m = o.month ? month(o.month) : null;
			const dd = o.day
				? { ...day, value: o.day === "2-digit" || (pt && numeric) ? pad(f.d) : day.value }
				: null;
			const y = o.year ? year : null;
			if (numeric) {
				const order = pt ? [dd, m, y] : [m, dd, y];
				order
					.filter((p): p is Part => p !== null)
					.forEach((p, i) => {
						if (i > 0) parts.push(lit("/"));
						parts.push(pt && p.type === "month" ? { ...p, value: pad(f.m + 1) } : p);
					});
			} else if (pt) {
				const order = [dd, m, y].filter((p): p is Part => p !== null);
				order.forEach((p, i) => {
					if (i > 0) parts.push(lit(" de "));
					parts.push(p);
				});
			} else {
				if (m) parts.push(m);
				if (dd) parts.push(...(m ? [lit(" ")] : []), dd);
				if (y) parts.push(...(dd ? [lit(", ")] : m ? [lit(" ")] : []), y);
			}
		}
		if (o.hour) {
			if (parts.length) parts.push(lit(", "));
			parts.push(...time(o.minute !== undefined));
		}
		return parts;
	}
}

/** The part of Intl that format.ts and time.ts use. */
export const intlLite = {
	NumberFormat: NumberFormatLite,
	DateTimeFormat: DateTimeFormatLite,
} as unknown as Pick<typeof Intl, "NumberFormat" | "DateTimeFormat">;
