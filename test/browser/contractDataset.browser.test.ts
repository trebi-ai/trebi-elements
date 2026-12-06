import { describe, expect, it } from "vitest";
import { CountingReader, fetchIndex } from "../helpers/page";

describe("the dataset fixture of trebi", () => {
	it("reads the parquet-go fixture", async () => {
		const reader = new CountingReader();
		const idx = await reader.index("deals");
		expect(idx).toEqual(await fetchIndex());
		const rs = await reader.read("deals", { orderBy: ["created_at"] });
		expect(rs.rows).toHaveLength(idx.rows);
		const names = idx.schema.map((c) => c.name);
		expect(rs.rows.slice(0, idx.head.length).map((r) => names.map((n) => r[n]))).toEqual(idx.head);
		for (const f of idx.files) {
			const month = /month=([\d-]+)/.exec(f.path)?.[1] as string;
			expect(rs.rows.filter((r) => String(r.created_at).startsWith(month))).toHaveLength(f.rows);
		}
	});
});
