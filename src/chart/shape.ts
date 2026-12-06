import type { Aggregate, AggregateFn, Row, RowsQuery, Scalar } from "../data/types";
import { CHANNELS, type Channel, type ChartSpec, type Encoding } from "./spec";
import { bucketOf } from "./time";

/** One mark of the chart. The keys are channels, not column names. */
export type Datum = Partial<Record<Channel, Scalar>>;

export type Shaped = {
	data: Datum[];
	/** The width of a bin, for each binned channel. */
	bins: Partial<Record<Channel, number>>;
};

const DEFAULT_BINS = 10;
const PUSH_FN: Partial<Record<NonNullable<Encoding["aggregate"]>, AggregateFn>> = {
	sum: "sum",
	mean: "avg",
	count: "count",
	min: "min",
	max: "max",
	distinct: "distinct",
};

const channelsOf = (spec: ChartSpec) => CHANNELS.filter((c) => spec[c]);

/** The reader groups the rows when no channel needs a time bucket, a bin, or a median. */
function pushable(spec: ChartSpec): boolean {
	return channelsOf(spec).every((c) => {
		const e = spec[c] as Encoding;
		return !e.timeUnit && !e.bin && (!e.aggregate || PUSH_FN[e.aggregate]);
	});
}

/** The name of an aggregated column in the rows that the reader returns. */
function alias(e: Encoding): string {
	return `${e.aggregate}_${e.field}`;
}

/** The rows that the chart needs. The reader returns them already grouped when it can. */
export function queryFor(spec: ChartSpec): RowsQuery {
	const q: RowsQuery = {};
	if (spec.filter) q.where = spec.filter;
	const encs = channelsOf(spec).map((c) => spec[c] as Encoding);
	const plain = [...new Set(encs.filter((e) => !e.aggregate).map((e) => e.field))];
	const aggregated = encs.filter((e) => e.aggregate);
	if (aggregated.length > 0 && pushable(spec)) {
		q.groupBy = plain;
		const seen = new Set<string>();
		q.aggregates = [];
		for (const e of aggregated) {
			if (seen.has(alias(e))) continue;
			seen.add(alias(e));
			const fn = PUSH_FN[e.aggregate as NonNullable<Encoding["aggregate"]>] as AggregateFn;
			const a: Aggregate = { fn, as: alias(e) };
			if (fn !== "count") a.column = e.field;
			q.aggregates.push(a);
		}
	} else {
		q.columns = [...new Set(encs.map((e) => e.field))];
	}
	return q;
}

export const num = (v: unknown): number | null => {
	const n =
		typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
	return Number.isFinite(n) ? n : null;
};

class Accumulator {
	count = 0;
	numeric = 0;
	sum = 0;
	min = Number.POSITIVE_INFINITY;
	max = Number.NEGATIVE_INFINITY;
	readonly values: number[] = [];
	readonly seen = new Set<Scalar>();

	add(v: Scalar | undefined, keep: boolean) {
		this.count++;
		this.seen.add(v ?? null);
		const n = num(v);
		if (n === null) return;
		this.numeric++;
		this.sum += n;
		this.min = Math.min(this.min, n);
		this.max = Math.max(this.max, n);
		if (keep) this.values.push(n);
	}

	result(fn: NonNullable<Encoding["aggregate"]>): number | null {
		switch (fn) {
			case "count":
				return this.count;
			case "distinct":
				return this.seen.size;
			case "sum":
				return this.sum;
			case "mean":
				return this.numeric ? this.sum / this.numeric : null;
			case "min":
				return Number.isFinite(this.min) ? this.min : null;
			case "max":
				return Number.isFinite(this.max) ? this.max : null;
			case "median": {
				const v = this.values.sort((a, b) => a - b);
				const mid = v.length >> 1;
				if (v.length === 0) return null;
				return v.length % 2
					? (v[mid] as number)
					: ((v[mid - 1] as number) + (v[mid] as number)) / 2;
			}
		}
	}
}

/** Turns the rows of the reader into one datum for each mark. */
export class Shaper {
	readonly #spec: ChartSpec;
	readonly #timeZone?: string;
	readonly #channels: Channel[];
	#pushed = false;

	constructor(spec: ChartSpec, timeZone?: string) {
		this.#spec = spec;
		this.#timeZone = timeZone;
		this.#channels = channelsOf(spec);
	}

	#enc(c: Channel): Encoding {
		return this.#spec[c] as Encoding;
	}

	shape(rows: Row[]): Shaped {
		// Rows that lack the aggregated columns are raw rows, for example inline values.
		const first = rows[0];
		this.#pushed =
			pushable(this.#spec) &&
			(!first ||
				this.#channels.every((c) => {
					const e = this.#enc(c);
					return !e.aggregate || alias(e) in first;
				}));
		const bins: Shaped["bins"] = {};
		let data = rows.map((r) => this.#read(r));
		data = this.#bucket(data, bins);
		if (!this.#pushed && this.#channels.some((c) => this.#enc(c).aggregate)) {
			data = this.#group(data);
		}
		return { data, bins };
	}

	#read(row: Row): Datum {
		const d: Datum = {};
		for (const c of this.#channels) {
			const e = this.#enc(c);
			const v = this.#pushed && e.aggregate ? (row[alias(e)] ?? row[e.field]) : row[e.field];
			d[c] = v === undefined ? null : v;
		}
		return d;
	}

	// Time buckets and bins change the dimensions, before the rows are grouped.
	#bucket(data: Datum[], bins: Shaped["bins"]): Datum[] {
		for (const c of this.#channels) {
			const e = this.#enc(c);
			if (e.timeUnit && !e.aggregate) {
				for (const d of data) d[c] = bucketOf(d[c], e.timeUnit, this.#timeZone);
			} else if (e.bin && !e.aggregate) {
				const step = this.#binStep(data, c, e);
				if (step > 0) bins[c] = step;
				for (const d of data) {
					const n = num(d[c]);
					d[c] = n === null || step <= 0 ? null : round(Math.floor(n / step) * step);
				}
			}
		}
		return data.filter((d) => this.#channels.every((c) => !this.#enc(c).timeUnit || d[c] !== null));
	}

	#binStep(data: Datum[], c: Channel, e: Encoding): number {
		let min = Number.POSITIVE_INFINITY;
		let max = Number.NEGATIVE_INFINITY;
		for (const d of data) {
			const n = num(d[c]);
			if (n === null) continue;
			min = Math.min(min, n);
			max = Math.max(max, n);
		}
		if (!Number.isFinite(min)) return 0;
		const maxbins = typeof e.bin === "object" ? e.bin.maxbins : DEFAULT_BINS;
		const raw = (max - min || 1) / maxbins;
		const pow = 10 ** Math.floor(Math.log10(raw));
		return round([1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw);
	}

	#group(data: Datum[]): Datum[] {
		const dims = this.#channels.filter((c) => !this.#enc(c).aggregate);
		const aggs = this.#channels.filter((c) => this.#enc(c).aggregate);
		const groups = new Map<string, { dims: Datum; acc: Map<Channel, Accumulator> }>();
		for (const d of data) {
			const key = JSON.stringify(dims.map((c) => d[c]));
			let g = groups.get(key);
			if (!g) {
				g = { dims: Object.fromEntries(dims.map((c) => [c, d[c]])), acc: new Map() };
				for (const c of aggs) g.acc.set(c, new Accumulator());
				groups.set(key, g);
			}
			for (const c of aggs) g.acc.get(c)?.add(d[c], this.#enc(c).aggregate === "median");
		}
		return [...groups.values()].map((g) => {
			const out: Datum = { ...g.dims };
			for (const c of aggs) {
				out[c] =
					g.acc.get(c)?.result(this.#enc(c).aggregate as NonNullable<Encoding["aggregate"]>) ??
					null;
			}
			return out;
		});
	}
}

// Removes the float noise of a bin edge such as 0.30000000000000004.
const round = (n: number) => Number(n.toPrecision(12));
