import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ReadError } from "../../src/data/errors";
import { HyparquetReader } from "../../src/data/hyparquet";
import type { Row } from "../../src/data/types";
import { datasetDir, fixtureFetch, fixtureIndex } from "../helpers/dataset";

const base = new URL("http://page.test/a/x/data/");

function reader() {
	const f = fixtureFetch();
	return { reader: new HyparquetReader(base, { fetch: f.fetch, footerBytes: 4096 }), hits: f.hits };
}

async function everyRow(): Promise<Row[]> {
	const { reader: r } = reader();
	return (await r.read("deals", { orderBy: ["created_at"] })).rows;
}

describe("contract dataset", () => {
	it("the index agrees with the files", () => {
		let rows = 0;
		for (const f of fixtureIndex.files) {
			const bytes = readFileSync(path.join(datasetDir, f.path));
			expect(bytes.length).toBe(f.bytes);
			expect(createHash("sha256").update(bytes).digest("hex")).toBe(f.sha256);
			rows += f.rows;
		}
		expect(rows).toBe(fixtureIndex.rows);
	});

	it("reads the rows that the index head holds, in the form of the contract", async () => {
		const all = await everyRow();
		expect(all).toHaveLength(fixtureIndex.rows);
		const names = fixtureIndex.schema.map((c) => c.name);
		const head = all.slice(0, fixtureIndex.head.length).map((r) => names.map((n) => r[n]));
		expect(head).toEqual(fixtureIndex.head);
	});

	it("reads the minimum and the maximum of the index from the rows", async () => {
		const all = await everyRow();
		for (const f of fixtureIndex.files) {
			const month = /month=([\d-]+)/.exec(f.path)?.[1] as string;
			const rows = all.filter((r) => String(r.created_at).startsWith(month));
			expect(rows).toHaveLength(f.rows);
			expect(f.min?.id).toBe(rows.map((r) => r.id as string).sort()[0]);
			expect(f.max?.id).toBe(
				rows
					.map((r) => r.id as string)
					.sort()
					.at(-1),
			);
			expect(f.min?.seats).toBe(
				Math.min(...rows.map((r) => r.seats as number).filter((n) => n !== null)),
			);
			expect(f.max?.amount).toBe(
				rows
					.map((r) => r.amount as string | null)
					.filter((a): a is string => a !== null)
					.sort((a, b) => Number(a) - Number(b))
					.at(-1),
			);
		}
	});

	it("keeps types: decimal text, a date, microseconds, null, a boolean", async () => {
		const { reader: r } = reader();
		const rs = await r.read("deals", { limit: 2 });
		expect(rs.rows[0]).toEqual({
			id: "d-0001",
			owner: "Ana",
			stage: null,
			amount: null,
			seats: null,
			score: 0,
			won: false,
			due: "2026-12-01",
			created_at: "2026-10-01T00:00:00.250125Z",
		});
		expect(rs.rows[1]?.amount).toBe("969.49");
		expect(rs.rows[1]?.created_at).toBe("2026-10-01T01:31:23Z");
		expect(rs.columns.find((c) => c.name === "amount")?.type).toBe("decimal(18,2)");
		expect(rs.total).toBe(1200);
		expect(rs.version).toBe(1);
	});
});

describe("HyparquetReader", () => {
	it("reads only the files and the columns that the query needs", async () => {
		const { reader: r, hits } = reader();
		const rs = await r.read("deals", {
			where: { created_at: { gte: "2026-11-10", lt: "2026-11-11" } },
			columns: ["id", "amount"],
		});
		expect(rs.rows.length).toBe(20);
		expect(Object.keys(rs.rows[0] as Row)).toEqual(["id", "amount"]);
		expect(rs.rows.every((x) => Number((x.id as string).slice(2)) > 600)).toBe(true);
		expect(hits.some((h) => h.path.includes("month=2026-10"))).toBe(false);
		const bytes = hits
			.filter((h) => h.range)
			.reduce((n, h) => {
				const [a, b] = (h.range as string).slice(6).split("-").map(Number) as [number, number];
				return n + (b - a + 1);
			}, 0);
		const file = fixtureIndex.files[1];
		expect(bytes).toBeLessThan((file?.bytes ?? 0) * 0.6);
		expect(rs.total).toBe(20);
	});

	it("filters rows exactly: equals, lists and ranges of every type", async () => {
		const all = await everyRow();
		const { reader: r } = reader();
		const count = async (where: Parameters<HyparquetReader["read"]>[1]) =>
			(await r.read("deals", where)).rows.length;
		expect(await count({ where: { owner: "Ana" } })).toBe(
			all.filter((x) => x.owner === "Ana").length,
		);
		expect(await count({ where: { stage: ["won", "lost"] } })).toBe(
			all.filter((x) => x.stage === "won" || x.stage === "lost").length,
		);
		expect(await count({ where: { seats: { gte: 5, lt: 8 } } })).toBe(
			all.filter((x) => (x.seats as number) >= 5 && (x.seats as number) < 8).length,
		);
		expect(await count({ where: { amount: { gte: 1000, lt: 2000 } } })).toBe(
			all.filter((x) => x.amount !== null && Number(x.amount) >= 1000 && Number(x.amount) < 2000)
				.length,
		);
		expect(await count({ where: { won: true } })).toBe(all.filter((x) => x.won === true).length);
		expect(await count({ where: { due: "2026-12-09" } })).toBe(
			all.filter((x) => x.due === "2026-12-09").length,
		);
		expect(await count({ where: { stage: null } })).toBe(
			all.filter((x) => x.stage === null).length,
		);
		expect(
			await count({
				where: { created_at: { gte: "2026-10-01T00:00:00.250126Z", lt: "2026-10-01T02:00:00Z" } },
			}),
		).toBe(
			all.filter(
				(x) =>
					(x.created_at as string) > "2026-10-01T00:00:00.250125Z" &&
					(x.created_at as string) < "2026-10-01T02:00:00Z",
			).length,
		);
	});

	it("groups and aggregates", async () => {
		const all = await everyRow();
		const { reader: r } = reader();
		const rs = await r.read("deals", {
			groupBy: ["owner"],
			aggregates: [
				{ fn: "count", as: "n" },
				{ fn: "sum", column: "seats", as: "seats" },
			],
			orderBy: ["owner"],
		});
		expect(rs.rows.map((x) => x.owner)).toEqual(["Ana", "Ben", "Cai", "Dara"]);
		expect(rs.rows.map((x) => x.n)).toEqual([300, 300, 300, 300]);
		const ana = all
			.filter((x) => x.owner === "Ana")
			.reduce((s, x) => s + ((x.seats as number) ?? 0), 0);
		expect(rs.rows[0]?.seats).toBe(ana);
		expect(rs.columns.map((c) => c.name)).toEqual(["owner", "n", "seats"]);
	});

	it("sorts, skips and limits", async () => {
		const { reader: r } = reader();
		const rs = await r.read("deals", {
			orderBy: ["-seats", "id"],
			columns: ["id", "seats"],
			offset: 2,
			limit: 3,
		});
		expect(rs.rows).toHaveLength(3);
		expect(rs.rows.every((x) => x.seats === 17)).toBe(true);
		expect(rs.total).toBe(1200);
	});

	it("reads a window of rows without the rest of the file", async () => {
		const all = await everyRow();
		const { reader: r, hits } = reader();
		const rs = await r.read("deals", { offset: 700, limit: 5, columns: ["id"] });
		expect(rs.rows.map((x) => x.id)).toEqual(all.slice(700, 705).map((x) => x.id));
		expect(hits.some((h) => h.path.includes("month=2026-10"))).toBe(false);
		expect(rs.total).toBe(1200);
	});

	it("keeps the bytes for the next query", async () => {
		const { reader: r, hits } = reader();
		await r.read("deals", { offset: 700, limit: 5, columns: ["id"] });
		const n = hits.length;
		await r.read("deals", { offset: 700, limit: 5, columns: ["id"] });
		expect(hits.length).toBe(n);
	});

	it("fails with schema for an unknown column and http with the text of the daemon", async () => {
		const { reader: r } = reader();
		await expect(r.read("deals", { where: { nope: 1 } })).rejects.toMatchObject({ code: "schema" });
		const missing = await r.read("other").catch((e) => e);
		expect(missing).toBeInstanceOf(ReadError);
		expect(missing).toMatchObject({ code: "http", status: 404 });
	});
	it("reads the files of an aggregate in parallel", async () => {
		const f = fixtureFetch();
		let open = 0;
		let most = 0;
		const counting: typeof fetch = async (input, init) => {
			open++;
			most = Math.max(most, open);
			try {
				await new Promise((r) => setTimeout(r, 5));
				return await f.fetch(input, init);
			} finally {
				open--;
			}
		};
		const q = {
			groupBy: ["owner"],
			aggregates: [{ fn: "count" as const, as: "n" }],
			orderBy: ["owner"],
		};
		const r = new HyparquetReader(base, { fetch: counting, footerBytes: 4096 });
		await r.index("deals");
		const rs = await r.read("deals", q);
		expect(most).toBeGreaterThan(1);
		expect(rs.rows.map((x) => x.n)).toEqual([300, 300, 300, 300]);
		// A plain read joins the files in index order: the same rows as a sort by created_at.
		const plainRows = (await r.read("deals", {})).rows;
		expect(plainRows).toEqual(await everyRow());
	});

	it("a where with a limit stays serial and stops early", async () => {
		const { reader: r, hits } = reader();
		const rs = await r.read("deals", { where: { owner: "Ana" }, limit: 3, columns: ["id"] });
		expect(rs.rows).toHaveLength(3);
		expect(hits.some((h) => h.path.includes("month=2026-11"))).toBe(false);
		expect(rs.total).toBeUndefined();
	});

	it("plain offset and limit read the planned ranges only", async () => {
		const all = await everyRow();
		const { reader: r, hits } = reader();
		const rs = await r.read("deals", { offset: 598, limit: 4, columns: ["id"] });
		expect(rs.rows.map((x) => x.id)).toEqual(all.slice(598, 602).map((x) => x.id));
		expect(hits.filter((h) => h.path.includes("month=2026-10")).length).toBeGreaterThan(0);
		expect(hits.filter((h) => h.path.includes("month=2026-11")).length).toBeGreaterThan(0);
		const { reader: r2, hits: h2 } = reader();
		const first = await r2.read("deals", { limit: 4, columns: ["id"] });
		expect(first.rows.map((x) => x.id)).toEqual(all.slice(0, 4).map((x) => x.id));
		expect(h2.some((h) => h.path.includes("month=2026-11"))).toBe(false);
	});
});
