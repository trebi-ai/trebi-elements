import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CountingReader, cleanup, dataLog, fetchIndex, resetLog } from "../helpers/page";

beforeEach(resetLog);
afterEach(cleanup);

describe("HyparquetReader over HTTP range reads", () => {
	it("reads two columns of the matching row groups with a few range requests", async () => {
		const reader = new CountingReader();
		await reader.index("deals");
		await resetLog();
		const rs = await reader.read("deals", {
			where: { created_at: { gte: "2026-11-10", lt: "2026-11-11" } },
			columns: ["id", "amount"],
		});
		expect(rs.rows).toHaveLength(20);
		const log = await dataLog();
		console.info("requests", JSON.stringify(log.map((l) => [l.path.slice(0, 16), l.range])));
		expect(log.every((l) => l.range !== null && l.method === "GET")).toBe(true);
		expect(log.every((l) => l.path.includes("month=2026-11"))).toBe(true);
		// The footer, the page indexes of the filter column, and the two data columns.
		expect(log.length).toBeLessThanOrEqual(6);
		const bytes = log.reduce((n, l) => {
			const [a, b] = (l.range as string).slice(6).split("-").map(Number) as [number, number];
			return n + (b - a + 1);
		}, 0);
		expect(bytes).toBeLessThan(((await fetchIndex()).files[1]?.bytes ?? 0) / 2);
	});

	it("fails with the text of the daemon when a file is missing", async () => {
		const reader = new CountingReader();
		await expect(reader.read("nope")).rejects.toMatchObject({ code: "http", status: 404 });
	});
});
