import { describe, expect, it } from "vitest";
import { pickFiles } from "../../src/data/prune";
import type { DatasetIndex } from "../../src/data/types";
import { fixtureIndex } from "../helpers/dataset";

const months = (idx: DatasetIndex, where: Parameters<typeof pickFiles>[1]) =>
	pickFiles(idx, where).map((f) => /month=([\d-]+)/.exec(f.path)?.[1]);

describe("pickFiles", () => {
	it("where close_date in November picks only month=2026-11", () => {
		const where = { created_at: { gte: "2026-11-01", lt: "2026-12-01" } };
		expect(months(fixtureIndex, where)).toEqual(["2026-11"]);
	});

	it("keeps every file when there is no condition", () => {
		expect(pickFiles(fixtureIndex)).toHaveLength(2);
		expect(pickFiles(fixtureIndex, {})).toHaveLength(2);
	});

	it("prunes by the partition when the file has no statistics", () => {
		const bare: DatasetIndex = {
			...fixtureIndex,
			files: fixtureIndex.files.map(({ min: _a, max: _b, ...f }) => f),
		};
		expect(months(bare, { created_at: { gte: "2026-10-05", lt: "2026-10-06" } })).toEqual([
			"2026-10",
		]);
		expect(months(bare, { created_at: "2026-11-15T10:00:00Z" })).toEqual(["2026-11"]);
		expect(months(bare, { created_at: ["2026-10-02", "2026-11-02"] })).toEqual([
			"2026-10",
			"2026-11",
		]);
	});

	it("prunes by the minimum and the maximum of a column", () => {
		expect(months(fixtureIndex, { id: "d-0700" })).toEqual(["2026-11"]);
		expect(months(fixtureIndex, { id: ["d-0001", "d-0002"] })).toEqual(["2026-10"]);
		expect(months(fixtureIndex, { seats: { gte: 18 } })).toEqual([]);
		expect(months(fixtureIndex, { amount: { gte: "89000" } })).toEqual(["2026-11"]);
	});

	it("compares timestamps with their microseconds", () => {
		// The first row of October is at .250125. The bound is a few microseconds later.
		const where = {
			created_at: { gte: "2026-10-01T00:00:00.250126Z", lt: "2026-10-01T00:00:01Z" },
		};
		expect(months(fixtureIndex, where)).toEqual(["2026-10"]);
		expect(months(fixtureIndex, { created_at: { lt: "2026-10-01T00:00:00.250125Z" } })).toEqual([]);
	});

	it("keeps the files for a null condition", () => {
		expect(months(fixtureIndex, { stage: null })).toHaveLength(2);
		// A null is in no month folder, so only the November file stays for the other value.
		expect(months(fixtureIndex, { created_at: [null, "2026-11-02"] })).toEqual(["2026-11"]);
	});
});
