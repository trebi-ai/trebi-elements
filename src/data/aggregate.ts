import { aggName } from "./expr";
import type { Row, RowsQuery, Scalar } from "./types";

const num = (v: Scalar | undefined): number | null => {
	if (typeof v === "number") return Number.isFinite(v) ? v : null;
	if (typeof v !== "string" || v.trim() === "") return null;
	const n = Number(v);
	return Number.isFinite(n) ? n : null;
};

class Cell {
	rows = 0;
	nonNull = 0;
	sum = 0;
	numeric = 0;
	min: number | null = null;
	max: number | null = null;
	minRaw: Scalar = null;
	maxRaw: Scalar = null;
	readonly seen = new Set<Scalar>();

	add(v: Scalar | undefined) {
		this.rows++;
		if (v === null || v === undefined) return;
		this.nonNull++;
		this.seen.add(v);
		const n = num(v);
		if (n !== null) {
			this.numeric++;
			this.sum += n;
			if (this.min === null || n < this.min) this.min = n;
			if (this.max === null || n > this.max) this.max = n;
		}
		// Text and dates have no number. Their order is the order of the text.
		if (this.minRaw === null || v < this.minRaw) this.minRaw = v;
		if (this.maxRaw === null || v > this.maxRaw) this.maxRaw = v;
	}

	result(fn: string, column: string | undefined): Scalar {
		switch (fn) {
			case "count":
				return column ? this.nonNull : this.rows;
			case "distinct":
				return this.seen.size;
			case "sum":
				return this.sum;
			case "avg":
				return this.numeric ? this.sum / this.numeric : null;
			case "min":
				return this.numeric === this.nonNull ? this.min : this.minRaw;
			default:
				return this.numeric === this.nonNull ? this.max : this.maxRaw;
		}
	}
}

/**
 * Groups the rows by q.groupBy and computes q.aggregates for each group.
 * Without q.groupBy, it returns one row. Without q.aggregates, it returns the groups.
 */
export function aggregate(rows: Row[], q: RowsQuery): Row[] {
	const by = q.groupBy ?? [];
	const aggs = q.aggregates ?? [];
	const groups = new Map<string, { keys: Row; cells: Cell[] }>();
	const open = (r: Row | undefined) => {
		const keys: Row = {};
		for (const c of by) keys[c] = r?.[c] ?? null;
		return { keys, cells: aggs.map(() => new Cell()) };
	};
	for (const r of rows) {
		const id = JSON.stringify(by.map((c) => r[c] ?? null));
		let g = groups.get(id);
		if (!g) {
			g = open(r);
			groups.set(id, g);
		}
		aggs.forEach((a, i) => {
			(g as { cells: Cell[] }).cells[i]?.add(a.column ? r[a.column] : 1);
		});
	}
	if (groups.size === 0 && by.length === 0) groups.set("", open(undefined));
	return [...groups.values()].map((g) => {
		const out: Row = { ...g.keys };
		aggs.forEach((a, i) => {
			out[aggName(a)] = (g.cells[i] as Cell).result(a.fn, a.column);
		});
		return out;
	});
}
