import type { TimeUnit } from "./spec";

export type Fields = { y: number; m: number; d: number; h: number };

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_MONTH = /^(\d{4})-(\d{2})$/;
const MAX_FILL = 5000;

const zoneFormats = new Map<string, Intl.DateTimeFormat>();

function zoned(ms: number, timeZone: string | undefined): Fields {
	const date = new Date(ms);
	if (timeZone === undefined) {
		return {
			y: date.getFullYear(),
			m: date.getMonth() + 1,
			d: date.getDate(),
			h: date.getHours(),
		};
	}
	if (timeZone === "UTC") {
		return {
			y: date.getUTCFullYear(),
			m: date.getUTCMonth() + 1,
			d: date.getUTCDate(),
			h: date.getUTCHours(),
		};
	}
	let fmt = zoneFormats.get(timeZone);
	if (!fmt) {
		fmt = new Intl.DateTimeFormat("en-US", {
			timeZone,
			hourCycle: "h23",
			year: "numeric",
			month: "numeric",
			day: "numeric",
			hour: "numeric",
		});
		zoneFormats.set(timeZone, fmt);
	}
	const f: Fields = { y: 0, m: 0, d: 0, h: 0 };
	for (const p of fmt.formatToParts(date)) {
		if (p.type === "year") f.y = Number(p.value);
		else if (p.type === "month") f.m = Number(p.value);
		else if (p.type === "day") f.d = Number(p.value);
		else if (p.type === "hour") f.h = Number(p.value) % 24;
	}
	return f;
}

/** A date-only string has no zone, so it never shifts. Any other value goes to the zone. */
export function toFields(v: unknown, timeZone?: string): Fields | null {
	if (typeof v === "string") {
		const day = ISO_DATE.exec(v);
		if (day) return { y: Number(day[1]), m: Number(day[2]), d: Number(day[3]), h: 0 };
		const month = ISO_MONTH.exec(v);
		if (month) return { y: Number(month[1]), m: Number(month[2]), d: 1, h: 0 };
	}
	const ms = toMs(v);
	return ms === null ? null : zoned(ms, timeZone);
}

/** The instant of a value, or null when the value is not a date. */
export function toMs(v: unknown): number | null {
	let ms: number;
	if (v instanceof Date) ms = v.getTime();
	else if (typeof v === "number") ms = v;
	else if (typeof v === "string") ms = Date.parse(v);
	else return null;
	return Number.isFinite(ms) ? ms : null;
}

export function isDateOnly(v: unknown): boolean {
	return typeof v === "string" && (ISO_DATE.test(v) || ISO_MONTH.test(v));
}

const pad = (n: number) => String(n).padStart(2, "0");
const dayKey = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** The key of a bucket. Keys sort in time order as text. */
export function bucketKey(f: Fields, unit: TimeUnit): string {
	switch (unit) {
		case "year":
			return String(f.y);
		case "quarter":
			return `${f.y}-Q${Math.ceil(f.m / 3)}`;
		case "month":
			return `${f.y}-${pad(f.m)}`;
		case "week": {
			const t = new Date(Date.UTC(f.y, f.m - 1, f.d));
			t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
			return dayKey(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
		}
		case "day":
			return dayKey(f.y, f.m, f.d);
		case "hour":
			return `${dayKey(f.y, f.m, f.d)}T${pad(f.h)}`;
	}
}

/** The bucket of any date value, or null when it is not a date. */
export function bucketOf(v: unknown, unit: TimeUnit, timeZone?: string): string | null {
	const f = toFields(v, timeZone);
	return f ? bucketKey(f, unit) : null;
}

/** The fields at the start of a bucket. */
export function keyFields(key: string, unit: TimeUnit): Fields {
	const n = key.match(/\d+/g)?.map(Number) ?? [];
	const [a = 1970, b = 1, c = 1, d = 0] = n;
	switch (unit) {
		case "year":
			return { y: a, m: 1, d: 1, h: 0 };
		case "quarter":
			return { y: a, m: (b - 1) * 3 + 1, d: 1, h: 0 };
		case "month":
			return { y: a, m: b, d: 1, h: 0 };
		case "week":
		case "day":
			return { y: a, m: b, d: c, h: 0 };
		case "hour":
			return { y: a, m: b, d: c, h: d };
	}
}

function step(key: string, unit: TimeUnit): string {
	const f = keyFields(key, unit);
	switch (unit) {
		case "year":
			return bucketKey({ ...f, y: f.y + 1 }, unit);
		case "quarter":
			return bucketKey(
				{ ...f, m: f.m + 3 > 12 ? 1 : f.m + 3, y: f.m + 3 > 12 ? f.y + 1 : f.y },
				unit,
			);
		case "month":
			return bucketKey({ ...f, m: f.m === 12 ? 1 : f.m + 1, y: f.m === 12 ? f.y + 1 : f.y }, unit);
		default: {
			const t = new Date(Date.UTC(f.y, f.m - 1, f.d, f.h));
			if (unit === "hour") t.setUTCHours(t.getUTCHours() + 1);
			else t.setUTCDate(t.getUTCDate() + (unit === "week" ? 7 : 1));
			return bucketKey(
				{ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours() },
				unit,
			);
		}
	}
}

/** Adds the empty buckets between the first and the last key. */
export function fillKeys(sorted: string[], unit: TimeUnit): string[] {
	const first = sorted[0];
	const last = sorted[sorted.length - 1];
	if (first === undefined || last === undefined) return sorted;
	const out = [first];
	while (out.length <= MAX_FILL) {
		const k = step(out[out.length - 1] as string, unit);
		if (k > last) return out;
		out.push(k);
	}
	return sorted;
}
