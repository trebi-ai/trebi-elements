import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DuckDbReader } from "../../src/data/duckdb";
import { HyparquetReader } from "../../src/data/hyparquet";
import { cleanup, dataBase, dataLog, resetLog } from "../helpers/page";

beforeEach(resetLog);
afterEach(cleanup);

describe("DuckDbReader", () => {
	it("runs a group by over the two files of the dataset", async () => {
		const db = await DuckDbReader.load(dataBase);
		try {
			const rs = await db.sql(
				"SELECT stage, count(*) AS n, sum(seats) AS seats FROM deals GROUP BY stage ORDER BY stage",
				["deals"],
			);
			const log = await dataLog();
			const ref = await new HyparquetReader(dataBase).read("deals", {
				groupBy: ["stage"],
				aggregates: [
					{ fn: "count", as: "n" },
					{ fn: "sum", column: "seats", as: "seats" },
				],
				orderBy: ["stage"],
			});
			expect(rs.columns.map((c) => c.name)).toEqual(["stage", "n", "seats"]);
			expect(rs.rows.length).toBeGreaterThan(1);
			expect(rs.rows).toEqual(ref.rows.map((r) => ({ stage: r.stage, n: r.n, seats: r.seats })));
			expect(rs.rows.reduce((n, r) => n + (r.n as number), 0)).toBe(1200);
			const files = log.filter((l) => l.path.includes(".parquet"));
			expect(files.length).toBeGreaterThan(0);
			expect(files.every((l) => l.range !== null)).toBe(true);
			expect(log.some((l) => l.method === "OPTIONS")).toBe(false);
		} finally {
			await db.close();
		}
	});

	it("returns typed values and the text of a SQL error", async () => {
		const db = await DuckDbReader.load(dataBase);
		try {
			const rs = await db.sql(
				"SELECT due, created_at, amount, won FROM deals WHERE due IS NOT NULL AND won IS NOT NULL ORDER BY created_at LIMIT 1",
				["deals"],
			);
			expect(rs.columns.map((c) => c.type)).toEqual(["date", "timestamp", "float64", "bool"]);
			expect(rs.rows[0]?.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
			expect(rs.rows[0]?.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
			await expect(db.sql("SELECT nope FROM deals", ["deals"])).rejects.toMatchObject({
				code: "sql",
			});
		} finally {
			await db.close();
		}
	});
});
