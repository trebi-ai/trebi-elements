import { describe, expect, it } from "vitest";
import { aggregate } from "../../src/data/aggregate";
import { toCsv } from "../../src/data/csv";
import { andWhere, applyQuery } from "../../src/data/query";
import { Schema } from "../../src/data/schema";
import { DatasetStore, QueryStore } from "../../src/data/store";
import type { DatasetIndex, Reader, Row, RowSet, RowsQuery } from "../../src/data/types";

const rows: Row[] = [
	{ owner: "Ana", stage: "won", amount: "100.00", day: "2026-10-02" },
	{ owner: "Ana", stage: "open", amount: "50.50", day: "2026-11-02" },
	{ owner: "Ben", stage: "won", amount: "30.00", day: "2026-11-03" },
	{ owner: "Ben", stage: "won", amount: null, day: "2026-11-04" },
];
const columns = [
	{ name: "owner", type: "string" },
	{ name: "stage", type: "string" },
	{ name: "amount", type: "decimal(18,2)" },
	{ name: "day", type: "date" },
];
const schema = new Schema(columns);

class CountingReader implements Reader {
	reads: RowsQuery[] = [];
	forgotten: string[] = [];

	index(): Promise<DatasetIndex> {
		return Promise.reject(new Error("not used"));
	}

	async read(_ds: string, q: RowsQuery = {}): Promise<RowSet> {
		this.reads.push(q);
		const out = applyQuery(rows, q, schema);
		return { columns, rows: out.rows, total: out.total, version: 1, asOf: "" };
	}

	forget(ds: string) {
		this.forgotten.push(ds);
	}
}

describe("aggregate", () => {
	it("groups, counts and sums, and skips null", () => {
		const out = aggregate(rows, {
			groupBy: ["owner"],
			aggregates: [
				{ fn: "sum", column: "amount", as: "total" },
				{ fn: "count", as: "n" },
				{ fn: "count", column: "amount", as: "priced" },
				{ fn: "avg", column: "amount", as: "mean" },
				{ fn: "min", column: "day", as: "first" },
				{ fn: "distinct", column: "stage", as: "stages" },
			],
		});
		expect(out).toEqual([
			{ owner: "Ana", total: 150.5, n: 2, priced: 2, mean: 75.25, first: "2026-10-02", stages: 2 },
			{ owner: "Ben", total: 30, n: 2, priced: 1, mean: 30, first: "2026-11-03", stages: 1 },
		]);
	});

	it("returns one row without a group, also for no rows", () => {
		expect(aggregate([], { aggregates: [{ fn: "count" }, { fn: "sum", column: "x" }] })).toEqual([
			{ count: 0, sum_x: 0 },
		]);
	});
});

describe("applyQuery", () => {
	it("filters, sorts with nulls last, skips and limits", () => {
		const q = { where: { stage: "won" }, orderBy: ["-amount"], offset: 0, limit: 2 };
		const out = applyQuery(rows, q, schema);
		expect(out.rows.map((r) => r.amount)).toEqual(["100.00", "30.00"]);
		expect(out.total).toBe(3);
	});

	it("filters a date range", () => {
		const out = applyQuery(
			rows,
			{ where: { day: { gte: "2026-11-01", lt: "2026-11-04" } } },
			schema,
		);
		expect(out.rows).toHaveLength(2);
	});
});

describe("andWhere", () => {
	it("keeps the common part of two conditions on one column", () => {
		expect(andWhere({ a: ["x", "y"] }, { a: ["y", "z"], b: 1 })).toEqual({ a: "y", b: 1 });
		expect(andWhere({ a: { gte: 1, lt: 9 } }, { a: { gte: 3, lt: 12 } })).toEqual({
			a: { gte: 3, lt: 9 },
		});
		expect(andWhere({ a: "x" }, { a: "y" })).toEqual({ a: [] });
		expect(andWhere({ a: ["x", "y"] }, { a: { gte: "y" } })).toEqual({ a: "y" });
	});
});

describe("DatasetStore", () => {
	it("reads once for two elements with the same query", async () => {
		const reader = new CountingReader();
		const store = new DatasetStore("deals", reader);
		const q = { groupBy: ["owner"], aggregates: [{ fn: "count" as const, as: "n" }] };
		const [a, b] = await Promise.all([store.query(q), store.query({ ...q })]);
		expect(a).toBe(b);
		expect(reader.reads).toHaveLength(1);
	});

	it("narrows each query with the filters and sends change once for each filter", async () => {
		const reader = new CountingReader();
		const store = new DatasetStore("deals", reader);
		let changes = 0;
		store.addEventListener("change", () => changes++);
		store.setFilter("owner", { column: "owner", value: "Ben" });
		store.setFilter("owner", { column: "owner", value: "Ben" });
		expect(changes).toBe(1);
		expect((await store.query()).rows).toHaveLength(2);
		expect((await store.query({}, "owner")).rows).toHaveLength(4);
		store.setFilter("stage", { column: "stage", value: "open" });
		expect((await store.query()).rows).toHaveLength(0);
		store.setFilter("owner", null);
		store.setFilter("stage", null);
		expect(changes).toBe(4);
	});

	it("invalidate drops the results, the index and sends change; a known version does nothing", async () => {
		const reader = new CountingReader();
		const store = new DatasetStore("deals", reader);
		let changes = 0;
		store.addEventListener("change", () => changes++);
		await store.query();
		store.invalidate(2);
		store.invalidate(2);
		expect(changes).toBe(1);
		expect(reader.forgotten).toEqual(["deals"]);
		await store.query();
		expect(reader.reads).toHaveLength(2);
	});
});

describe("QueryStore", () => {
	it("sends a query that only picks rows to the dataset with the query of the element", async () => {
		const reader = new CountingReader();
		const parent = new DatasetStore("deals", reader);
		const won = new QueryStore("won");
		won.configure(parent, { where: { stage: "won" } });
		const rs = await won.query({ where: { owner: "Ben" }, columns: ["owner"] });
		expect(rs.rows).toHaveLength(2);
		expect(reader.reads).toHaveLength(1);
		expect(reader.reads[0]?.where).toEqual({ stage: "won", owner: "Ben" });
	});

	it("runs the query of the element on the result of a grouped base query", async () => {
		const reader = new CountingReader();
		const parent = new DatasetStore("deals", reader);
		const q = new QueryStore("by_owner");
		q.configure(parent, {
			groupBy: ["owner"],
			aggregates: [{ fn: "sum", column: "amount", as: "total" }],
		});
		const top = await q.query({ orderBy: ["-total"], limit: 1 });
		expect(top.rows).toEqual([{ owner: "Ana", total: 150.5 }]);
		await q.query({ where: { owner: "Ben" } });
		expect(reader.reads).toHaveLength(1);
		q.setFilter("o", { column: "owner", value: "Ben" });
		expect((await q.query()).rows).toEqual([{ owner: "Ben", total: 30 }]);
	});

	it("follows a change of the dataset and uses the result of sql", async () => {
		const reader = new CountingReader();
		const parent = new DatasetStore("deals", reader);
		let runs = 0;
		const q = new QueryStore("sql");
		q.configure(parent, {}, async () => {
			runs++;
			return { columns: [{ name: "n", type: "int64" }], rows: [{ n: runs }], version: 1, asOf: "" };
		});
		let changes = 0;
		q.addEventListener("change", () => changes++);
		expect((await q.query()).rows).toEqual([{ n: 1 }]);
		await q.query();
		expect(runs).toBe(1);
		parent.invalidate();
		expect(changes).toBe(1);
		expect((await q.query()).rows).toEqual([{ n: 2 }]);
	});
});

describe("toCsv", () => {
	it("quotes a comma, a quote and a line break; null is empty", () => {
		const text = toCsv(
			[
				{ a: 'x, "y"', b: null, c: 3 },
				{ a: "line\nbreak", b: "ok", c: 4 },
			],
			[
				{ name: "a", type: "string" },
				{ name: "b", type: "string" },
				{ name: "c", type: "int64" },
			],
		);
		expect(text).toBe('a,b,c\r\n"x, ""y""",,3\r\n"line\nbreak",ok,4\r\n');
	});
});
