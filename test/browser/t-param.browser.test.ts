import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DataRegistry } from "../../src/data/registry";
import type { TChart } from "../../src/elements/t-chart";
import { installDefaults } from "../../src/runtime/theme";
import "../../src/index";
import {
	cleanup,
	countDraws,
	mount,
	ready,
	rowsReader,
	textOf,
	until,
	wait,
} from "../helpers/page";
import { dealColumns, dealRows } from "../helpers/rows";

beforeEach(() => installDefaults());
afterEach(cleanup);

const spec = JSON.stringify({
	mark: "bar",
	x: { field: "owner" },
	y: { field: "amount", aggregate: "sum" },
});

describe("t-param", () => {
	it("one filter redraws t-kpi and t-chart once each and reads once for each query", async () => {
		const reader = rowsReader(dealColumns, dealRows(9));
		DataRegistry.install(document, reader);
		const host = mount(`
<t-dataset name="deals"></t-dataset>
<t-param dataset="deals" column="stage" label="Stage"></t-param>
<t-kpi data="deals" value="sum(amount)"></t-kpi>
<t-chart data="deals" height="160" spec='${spec}'></t-chart>`);
		const [param, kpi, chart] = ["t-param", "t-kpi", "t-chart"].map(
			(n) => host.querySelector(n) as HTMLElement,
		) as [HTMLElement, HTMLElement, TChart];
		await ready(kpi);
		await ready(chart);
		await ready(param);
		await wait(100);
		expect(textOf(kpi)).toContain("450");
		const kpiDraws = countDraws(kpi);
		const chartDraws = countDraws(chart);
		const before = reader.reads.length;

		const select = await until(() => param.shadowRoot?.querySelector("select"));
		expect([...select.options].map((o) => o.value)).toEqual(["", "lost", "open", "won"]);
		select.value = "won";
		select.dispatchEvent(new Event("change"));
		await until(() => kpiDraws.n >= 1 && chartDraws.n >= 1);
		await wait(150);

		expect(kpiDraws.n).toBe(1);
		expect(chartDraws.n).toBe(1);
		const after = reader.reads.slice(before);
		expect(after).toHaveLength(2);
		expect(after.every((q) => JSON.stringify(q.where) === '{"stage":"won"}')).toBe(true);
		// won rows are the 2nd, 5th and 8th: 20 + 50 + 80.
		expect(textOf(kpi)).toContain("150");
		expect(param.getAttribute("data-state")).toBe("ready");
	});

	it("keeps the choices that the own filter would hide", async () => {
		const reader = rowsReader(dealColumns, dealRows(9));
		DataRegistry.install(document, reader);
		const host = mount(`
<t-dataset name="deals"></t-dataset>
<t-param dataset="deals" column="stage" default="won"></t-param>`);
		const param = host.querySelector("t-param") as HTMLElement;
		const select = await until(() => param.shadowRoot?.querySelector("select"));
		expect([...select.options].map((o) => o.value)).toEqual(["", "lost", "open", "won"]);
		expect(select.value).toBe("won");
	});

	it("sets a range for a date-range control", async () => {
		const reader = rowsReader(dealColumns, dealRows(9));
		const reg = DataRegistry.install(document, reader);
		const host = mount(`
<t-dataset name="deals"></t-dataset>
<t-param dataset="deals" column="closed" type="date-range" default="2026-10-01..2026-10-31"></t-param>`);
		await until(() => host.querySelector("t-param")?.shadowRoot?.querySelector("input[type=date]"));
		expect(reg.store("deals").filters()).toEqual([
			{ column: "closed", value: { gte: "2026-10-01", lt: "2026-11-01" } },
		]);
	});
});
