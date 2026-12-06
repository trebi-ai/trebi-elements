import { describe, expect, it } from "vitest";
import { Shaper } from "../../src/chart/shape";
import { bucketOf, fillKeys } from "../../src/chart/time";
import { spec } from "../helpers/chart";

const rows = [
	{ k: "a", v: 1 },
	{ k: "a", v: 5 },
	{ k: "a", v: 9 },
	{ k: "b", v: 4 },
	{ k: "b", v: null },
];

function run(aggregate: string) {
	const s = spec({ mark: "bar", x: { field: "k" }, y: { field: "v", aggregate } });
	return new Shaper(s, "UTC").shape(rows).data;
}

describe("Shaper", () => {
	it("aggregates in the page", () => {
		expect(run("sum")).toEqual([
			{ x: "a", y: 15 },
			{ x: "b", y: 4 },
		]);
		expect(run("mean")).toEqual([
			{ x: "a", y: 5 },
			{ x: "b", y: 4 },
		]);
		expect(run("min")).toEqual([
			{ x: "a", y: 1 },
			{ x: "b", y: 4 },
		]);
		expect(run("max")).toEqual([
			{ x: "a", y: 9 },
			{ x: "b", y: 4 },
		]);
		expect(run("median")).toEqual([
			{ x: "a", y: 5 },
			{ x: "b", y: 4 },
		]);
		expect(run("count")).toEqual([
			{ x: "a", y: 3 },
			{ x: "b", y: 2 },
		]);
		expect(run("distinct")).toEqual([
			{ x: "a", y: 3 },
			{ x: "b", y: 2 },
		]);
	});

	it("reads the columns that the reader already grouped", () => {
		const s = spec({ mark: "bar", x: { field: "k" }, y: { field: "v", aggregate: "sum" } });
		const grouped = [{ k: "a", sum_v: 15 }];
		expect(new Shaper(s).shape(grouped).data).toEqual([{ x: "a", y: 15 }]);
	});

	it("drops a row with no date in a time bucket", () => {
		const s = spec({
			mark: "bar",
			x: { field: "d", timeUnit: "month" },
			y: { field: "v", aggregate: "sum" },
		});
		const out = new Shaper(s, "UTC").shape([
			{ d: "nope", v: 1 },
			{ d: "2026-02-03", v: 2 },
		]).data;
		expect(out).toEqual([{ x: "2026-02", y: 2 }]);
	});
});

describe("time buckets", () => {
	it("puts a week on its Monday", () => {
		expect(bucketOf("2026-11-05", "week")).toBe("2026-11-02");
		expect(bucketOf("2026-11-01", "week")).toBe("2026-10-26");
	});

	it("names quarters and hours", () => {
		expect(bucketOf("2026-11-05", "quarter")).toBe("2026-Q4");
		expect(bucketOf("2026-11-05T14:30:00Z", "hour", "UTC")).toBe("2026-11-05T14");
	});

	it("fills quarters, years, weeks and days", () => {
		expect(fillKeys(["2025-Q3", "2026-Q2"], "quarter")).toEqual([
			"2025-Q3",
			"2025-Q4",
			"2026-Q1",
			"2026-Q2",
		]);
		expect(fillKeys(["2024", "2026"], "year")).toEqual(["2024", "2025", "2026"]);
		expect(fillKeys(["2026-10-26", "2026-11-09"], "week")).toEqual([
			"2026-10-26",
			"2026-11-02",
			"2026-11-09",
		]);
		expect(fillKeys(["2026-02-27", "2026-03-02"], "day")).toEqual([
			"2026-02-27",
			"2026-02-28",
			"2026-03-01",
			"2026-03-02",
		]);
		expect(fillKeys(["2026-11-05T22", "2026-11-06T01"], "hour")).toEqual([
			"2026-11-05T22",
			"2026-11-05T23",
			"2026-11-06T00",
			"2026-11-06T01",
		]);
	});
});
