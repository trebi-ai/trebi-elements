import { describe, expect, it } from "vitest";
import { mergeOption, queryFor, toEChartsOption } from "../../src/chart";
import { ctx, type Loose, optionFor, rowSet, spec, stable, theme } from "../helpers/chart";
import { dealRows, exampleSpecs } from "../helpers/examples";

describe("toEChartsOption", () => {
	for (const [name, example] of Object.entries(exampleSpecs)) {
		it(`maps the example ${name} to its stored option snapshot`, async () => {
			const option = await optionFor(example, dealRows);
			await expect(stable(option)).toMatchFileSnapshot(`./snapshots/${name}.option.json`);
		});
	}

	it("stack true sets series.stack", async () => {
		const o = await optionFor(exampleSpecs.bar, dealRows);
		expect(o.series).toHaveLength(2);
		for (const s of o.series) expect(s.stack).toBe("total");
		const plain = await optionFor({ ...(exampleSpecs.bar as object), stack: false }, dealRows);
		for (const s of plain.series) expect(s.stack).toBeUndefined();
	});

	it("stack normalize makes each column add up to one", async () => {
		const o = await optionFor(exampleSpecs["bar-normalized"], dealRows);
		const totals = o.series[0].data.map((_: unknown, i: number) =>
			o.series.reduce((s: number, x: { data: number[] }) => s + (x.data[i] ?? 0), 0),
		);
		for (const t of totals) expect(t).toBeCloseTo(1, 10);
		expect(o.yAxis.axisLabel.formatter(0.5)).toBe("50%");
	});

	it("annotate adds a markLine at 2026-10", async () => {
		const o = await optionFor(exampleSpecs.bar, dealRows);
		const line = o.series[0].markLine;
		expect(line.data).toHaveLength(1);
		expect(line.data[0]).toMatchObject({ xAxis: "2026-10", name: "New pricing" });
		expect(line.data[0].label.formatter).toBe("New pricing");
		expect(o.series[1].markLine).toBeUndefined();
		expect(o.xAxis.data).toContain("2026-10");
	});

	it("moves a date inside the month to the bucket of the annotation", async () => {
		const o = await optionFor(
			{ ...(exampleSpecs.bar as object), annotate: [{ x: "2026-10-15", text: "x" }] },
			dealRows,
		);
		expect(o.series[0].markLine.data[0].xAxis).toBe("2026-10");
	});

	it("annotates a y value on the value axis", async () => {
		const o = await optionFor(
			{ ...(exampleSpecs.bar as object), annotate: [{ y: 5000 }] },
			dealRows,
		);
		expect(o.series[0].markLine.data[0]).toMatchObject({ yAxis: 5000, label: { show: false } });
	});

	it("option overrides series[0].type", async () => {
		const o = await optionFor(
			{ ...(exampleSpecs.bar as object), option: { series: [{ type: "line" }], grid: { top: 3 } } },
			dealRows,
		);
		expect(o.series[0].type).toBe("line");
		expect(o.series[0].name).toBeTruthy();
		expect(o.series[1].type).toBe("bar");
		expect(o.grid).toMatchObject({ top: 3, left: 8 });
	});

	it("above 50k points sets large and sampling", () => {
		const rows = Array.from({ length: 60_000 }, (_, i) => ({ t: i, v: i % 97 }));
		const s = spec({ mark: "line", x: { field: "t", type: "quantitative" }, y: { field: "v" } });
		const o = toEChartsOption(s, rowSet(rows), theme, ctx) as Loose;
		expect(o.series[0].large).toBe(true);
		expect(o.series[0].sampling).toBe("lttb");
		expect(o.animation).toBe(false);
		const small = toEChartsOption(s, rowSet(rows.slice(0, 50_000)), theme, ctx) as Loose;
		expect(small.series[0].large).toBeUndefined();
		expect(small.series[0].sampling).toBeUndefined();
	});

	it("draws a horizontal bar when the category is on y", async () => {
		const o = await optionFor(exampleSpecs["bar-horizontal"], dealRows);
		expect(o.yAxis.type).toBe("category");
		expect(o.yAxis.inverse).toBe(true);
		expect(o.xAxis.type).toBe("value");
		const totals = o.series[0].data as number[];
		expect(totals).toEqual([...totals].sort((a, b) => b - a));
		expect(o.series[0].itemStyle.borderRadius).toEqual([0, 2, 2, 0]);
	});

	it("fills the empty months", () => {
		const s = spec({
			mark: "bar",
			x: { field: "d", timeUnit: "month" },
			y: { field: "v", aggregate: "sum" },
		});
		const rows = [
			{ d: "2026-01-05", v: 1 },
			{ d: "2026-01-20", v: 2 },
			{ d: "2026-04-01", v: 5 },
		];
		const o = toEChartsOption(s, rowSet(rows), theme, ctx) as Loose;
		expect(o.xAxis.data).toEqual(["2026-01", "2026-02", "2026-03", "2026-04"]);
		expect(o.series[0].data).toEqual([3, null, null, 5]);
		expect(o.xAxis.axisLabel.formatter("2026-02")).toBe("Feb");
	});

	it("shows the year when the months span two years", () => {
		const s = spec({
			mark: "line",
			x: { field: "d", timeUnit: "month" },
			y: { field: "v", aggregate: "mean" },
		});
		const o = toEChartsOption(
			s,
			rowSet([
				{ d: "2025-12-31", v: 1 },
				{ d: "2026-01-01", v: 3 },
			]),
			theme,
			ctx,
		) as Loose;
		expect(o.xAxis.data).toEqual(["2025-12", "2026-01"]);
		expect(o.xAxis.axisLabel.formatter("2025-12")).toBe("Dec 25");
	});

	it("puts a timestamp in the zone of the viewer", () => {
		const s = spec({
			mark: "bar",
			x: { field: "d", timeUnit: "day" },
			y: { field: "v", aggregate: "sum" },
		});
		const rows = [{ d: "2026-03-01T01:30:00Z", v: 1 }];
		const utc = toEChartsOption(s, rowSet(rows), theme, ctx) as Loose;
		const sp = toEChartsOption(s, rowSet(rows), theme, {
			...ctx,
			timeZone: "America/Sao_Paulo",
		}) as Loose;
		expect(utc.xAxis.data).toEqual(["2026-03-01"]);
		expect(sp.xAxis.data).toEqual(["2026-02-28"]);
	});

	it("bins a histogram with a nice step", async () => {
		const o = await optionFor(exampleSpecs.histogram, dealRows);
		const cats = o.xAxis.data as string[];
		const step = Number(cats[1]) - Number(cats[0]);
		expect([1, 2, 5].includes(step / 10 ** Math.floor(Math.log10(step)))).toBe(true);
		expect(cats.length).toBeLessThanOrEqual(9);
		expect((o.series[0].data as number[]).reduce((s, v) => s + (v ?? 0), 0)).toBe(dealRows.length);
		expect(o.xAxis.axisLabel.formatter(cats[0])).toMatch(/^\$.*–\$/);
	});

	it("draws a donut with a hole and a funnel in descending order", async () => {
		const d = await optionFor(exampleSpecs.donut, dealRows);
		expect(d.series[0].type).toBe("pie");
		expect(d.series[0].radius).toEqual(["42%", "70%"]);
		expect(d.legend).toBeDefined();
		const f = await optionFor(exampleSpecs.funnel, dealRows);
		expect(f.series[0].type).toBe("funnel");
		const values = f.series[0].data.map((x: { value: number }) => x.value);
		expect(values).toEqual([...values].sort((a: number, b: number) => b - a));
	});

	it("sizes the points of a scatter", async () => {
		const o = await optionFor(exampleSpecs.scatter, dealRows);
		expect(o.series).toHaveLength(2);
		expect(o.series[0].type).toBe("scatter");
		expect(o.series[0].data[0]).toHaveLength(3);
		const sizes = dealRows.map((r) => r.seats as number);
		const lo = o.series[0].symbolSize([0, 0, Math.min(...sizes)]);
		const hi = o.series[0].symbolSize([0, 0, Math.max(...sizes)]);
		expect(lo).toBeLessThan(hi);
	});

	it("builds a heatmap with a color scale", async () => {
		const o = await optionFor(exampleSpecs.heatmap, dealRows);
		expect(o.series[0].type).toBe("heatmap");
		expect(o.visualMap.max).toBeGreaterThan(o.visualMap.min);
		expect(o.xAxis.data).toHaveLength(7);
		expect(o.yAxis.data).toEqual(["Ana", "Ben", "Chen", "Dara"]);
	});

	it("escapes the text of the data in a tooltip", () => {
		const s = spec({ mark: "bar", x: { field: "k" }, y: { field: "v", aggregate: "sum" } });
		const o = toEChartsOption(
			s,
			rowSet([{ k: "<img src=x onerror=1>", v: 1 }]),
			theme,
			ctx,
		) as Loose;
		const html = o.tooltip.formatter([
			{ axisValue: "<img src=x onerror=1>", seriesName: "<script>", value: 1, marker: "" },
		]);
		expect(html).not.toContain("<img");
		expect(html).not.toContain("<script>");
		expect(html).toContain("&lt;img");
	});

	it("has no raw color other than rgb", async () => {
		const text = stable(await optionFor(exampleSpecs.bar, dealRows));
		expect(text).not.toContain("oklch");
	});
});

describe("queryFor", () => {
	it("asks the reader to group when no time bucket is needed", () => {
		const q = queryFor(spec(exampleSpecs["bar-horizontal"]));
		expect(q).toEqual({
			where: { stage: "open" },
			groupBy: ["owner"],
			aggregates: [{ fn: "sum", column: "amount", as: "sum_amount" }],
		});
	});

	it("maps mean to avg and count to no column", () => {
		const q = queryFor(
			spec({
				mark: "bar",
				x: { field: "a" },
				y: { field: "b", aggregate: "mean" },
				color: { field: "c", aggregate: "count" },
			}),
		);
		expect(q.aggregates).toEqual([
			{ fn: "avg", column: "b", as: "mean_b" },
			{ fn: "count", as: "count_c" },
		]);
	});

	it("asks for the columns only when the chart groups in the page", () => {
		for (const x of [
			exampleSpecs.line,
			exampleSpecs.histogram,
			{ mark: "bar", x: { field: "a" }, y: { field: "b", aggregate: "median" } },
		]) {
			const q = queryFor(spec(x));
			expect(q.aggregates).toBeUndefined();
			expect(q.groupBy).toBeUndefined();
			expect(q.columns?.length).toBeGreaterThan(0);
		}
	});

	it("asks for the plain columns when nothing is aggregated", () => {
		expect(queryFor(spec(exampleSpecs.scatter)).columns).toEqual([
			"days_open",
			"amount",
			"kind",
			"seats",
		]);
	});

	it("gives the same chart whether the reader or the page groups", async () => {
		const s = spec({
			mark: "bar",
			x: { field: "owner" },
			y: { field: "amount", aggregate: "sum" },
		});
		const grouped = toEChartsOption(
			s,
			await new (await import("../helpers/memoryReader")).MemoryReader({ d: dealRows }).rows(
				"d",
				queryFor(s),
			),
			theme,
			ctx,
		);
		const raw = toEChartsOption(s, rowSet(dealRows), theme, ctx);
		expect(stable(grouped)).toBe(stable(raw));
	});
});

describe("mergeOption", () => {
	it("merges objects deeply and lets the raw option win", () => {
		const out = mergeOption({ grid: { top: 1, left: 2 }, a: 1 } as never, {
			grid: { top: 9 },
			b: 2,
		}) as Loose;
		expect(out).toEqual({ grid: { top: 9, left: 2 }, a: 1, b: 2 });
	});

	it("merges lists of objects by index and replaces lists of values", () => {
		const out = mergeOption(
			{
				series: [
					{ type: "bar", name: "a" },
					{ type: "bar", name: "b" },
				],
				color: ["x", "y", "z"],
			} as never,
			{ series: [{ type: "line" }], color: ["q"] },
		) as Loose;
		expect(out.series).toEqual([
			{ type: "line", name: "a" },
			{ type: "bar", name: "b" },
		]);
		expect(out.color).toEqual(["q"]);
	});

	it("ignores the keys that pollute a prototype", () => {
		const raw = JSON.parse('{"__proto__": {"polluted": true}, "constructor": {"x": 1}}');
		const out = mergeOption({} as never, raw) as Loose;
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
		expect(out.polluted).toBeUndefined();
		expect(Object.keys(out)).toEqual([]);
	});
});
