import type { Column, Condition, Row, Scalar } from "./types";

const FRACTION = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})\.(\d+)(Z|[+-]\d{2}:\d{2})$/;

/**
 * The instant of a date or a timestamp, in microseconds since the epoch.
 * A date-only text is midnight UTC. It returns null when the value is not a time.
 */
export function timeKey(v: Scalar): number | null {
	if (typeof v === "number") return Number.isFinite(v) ? v * 1000 : null;
	if (typeof v !== "string") return null;
	const m = FRACTION.exec(v);
	if (m) {
		const ms = Date.parse(`${m[1]}.${(m[2] as string).slice(0, 3).padEnd(3, "0")}${m[3]}`);
		const micros = Number((m[2] as string).padEnd(6, "0").slice(3, 6));
		return Number.isNaN(ms) ? null : ms * 1000 + micros;
	}
	const ms = Date.parse(v);
	return Number.isNaN(ms) ? null : ms * 1000;
}

const NUMERIC = /^(int64|float64|decimal\(\d+,\s*\d+\))$/;

/** The columns of a dataset. It orders and compares values by the type of their column. */
export class Schema {
	readonly #types = new Map<string, string>();

	constructor(readonly columns: Column[]) {
		for (const c of columns) this.#types.set(c.name, c.type);
	}

	has(name: string): boolean {
		return this.#types.has(name);
	}

	type(name: string): string | undefined {
		return this.#types.get(name);
	}

	/** A comparable key of a value, or null for null or a value that does not fit the type. */
	key(name: string, v: Scalar | undefined): number | string | null {
		if (v === null || v === undefined) return null;
		const t = this.#types.get(name);
		if (t === "date" || t === "timestamp") return timeKey(v);
		if (t === "bool") return typeof v === "boolean" ? Number(v) : v === "true" ? 1 : 0;
		if (t === "string") return String(v);
		if (t === undefined || NUMERIC.test(t)) {
			if (typeof v === "number") return v;
			if (typeof v === "boolean") return Number(v);
			const n = v.trim() === "" ? Number.NaN : Number(v);
			return Number.isNaN(n) ? v : n;
		}
		return String(v);
	}

	/** Orders two values of a column. A null sorts last. */
	compare(name: string, a: Scalar | undefined, b: Scalar | undefined): number {
		const x = this.key(name, a);
		const y = this.key(name, b);
		if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
		if (typeof x === typeof y) return x < y ? -1 : x > y ? 1 : 0;
		return typeof x === "number" ? -1 : 1;
	}

	/** True when the value of the column meets the condition. */
	meets(name: string, v: Scalar | undefined, cond: Condition): boolean {
		if (Array.isArray(cond)) return cond.some((c) => this.meets(name, v, c));
		if (cond !== null && typeof cond === "object") {
			if (this.key(name, v) === null) return false;
			if (cond.gte !== undefined && cond.gte !== null && this.compare(name, v, cond.gte) < 0)
				return false;
			if (cond.lt !== undefined && cond.lt !== null && this.compare(name, v, cond.lt) >= 0)
				return false;
			return true;
		}
		if (cond === null) return v === null || v === undefined;
		return this.key(name, v) !== null && this.compare(name, v, cond) === 0;
	}

	/** True when the row meets every condition. */
	matches(row: Row, where: Record<string, Condition> | undefined): boolean {
		if (!where) return true;
		for (const [name, cond] of Object.entries(where)) {
			if (!this.meets(name, row[name], cond)) return false;
		}
		return true;
	}
}
