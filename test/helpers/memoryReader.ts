import type { Row, RowSet, RowsQuery, Scalar } from "../../src/data/types";
import type { DataReader } from "../../src/runtime/capabilities";

type Where = NonNullable<RowsQuery["where"]>[string];

function matches(v: Scalar, w: Where): boolean {
	if (Array.isArray(w)) return w.includes(v);
	if (w !== null && typeof w === "object") {
		return (w.gte == null || (v ?? 0) >= w.gte) && (w.lt == null || (v ?? 0) < w.lt);
	}
	return v === w;
}

/** A reader over rows in memory. It runs the query as a real reader does, and records it. */
export class MemoryReader implements DataReader {
	readonly calls: { dataset: string; query: RowsQuery }[] = [];

	constructor(private readonly tables: Record<string, Row[]>) {}

	index(): Promise<unknown> {
		return Promise.reject(new Error("not used"));
	}

	async rows(dataset: string, query: RowsQuery = {}): Promise<RowSet> {
		this.calls.push({ dataset, query });
		const table = this.tables[dataset];
		if (!table) throw new Error(`no dataset ${dataset}`);
		let rows = table.filter((r) =>
			Object.entries(query.where ?? {}).every(([k, w]) => matches(r[k] ?? null, w)),
		);
		if (query.aggregates?.length) {
			const groups = new Map<string, Row[]>();
			for (const r of rows) {
				const key = JSON.stringify((query.groupBy ?? []).map((c) => r[c]));
				groups.set(key, [...(groups.get(key) ?? []), r]);
			}
			rows = [...groups.values()].map((g) => {
				const out: Row = {};
				for (const c of query.groupBy ?? []) out[c] = (g[0] as Row)[c] ?? null;
				for (const a of query.aggregates ?? []) {
					const vals = g.map((r) => (a.column ? r[a.column] : null)).filter((v) => v !== null);
					const nums = vals.map(Number);
					const name = a.as ?? `${a.fn}_${a.column ?? ""}`;
					out[name] = {
						count: g.length,
						sum: nums.reduce((s, n) => s + n, 0),
						avg: nums.reduce((s, n) => s + n, 0) / (nums.length || 1),
						min: Math.min(...nums),
						max: Math.max(...nums),
						distinct: new Set(vals).size,
					}[a.fn];
				}
				return out;
			});
		} else if (query.columns) {
			const cols = query.columns;
			rows = rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])));
		}
		return { columns: [], rows, version: 1, asOf: "2026-12-05T09:14:00Z" };
	}
}
