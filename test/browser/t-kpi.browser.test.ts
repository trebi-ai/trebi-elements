import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DataRegistry } from "../../src/data/registry";
import { installDefaults } from "../../src/runtime/theme";
import "../../src/index";
import { cleanup, mount, ready, rowsReader, textOf } from "../helpers/page";

beforeEach(() => installDefaults());
afterEach(cleanup);

const columns = [
	{ name: "amount", type: "float64" },
	{ name: "closed", type: "date" },
];

describe("t-kpi", () => {
	it("shows the newest month and the change from the month before", async () => {
		DataRegistry.install(
			document,
			rowsReader(columns, [
				{ amount: 600000, closed: "2026-10-04" },
				{ amount: 550000, closed: "2026-10-20" },
				{ amount: 740000, closed: "2026-11-03" },
				{ amount: 500000, closed: "2026-11-21" },
			]),
		);
		const host = mount(
			`<t-kpi data="deals" value="sum(amount)" format="money" trend="closed:month" label="Won"></t-kpi>`,
		);
		const kpi = host.querySelector("t-kpi") as HTMLElement;
		await ready(kpi);
		const text = textOf(kpi);
		expect(text).toContain("$1.24M");
		expect(text).toContain("▲ 8% from the month before");
		expect(kpi.shadowRoot?.querySelector("svg polyline")).not.toBeNull();
	});

	it("shows one number with no trend", async () => {
		DataRegistry.install(document, rowsReader(columns, [{ amount: 5, closed: "2026-10-04" }]));
		const host = mount(`<t-kpi data="deals" value="count()"></t-kpi>`);
		const kpi = host.querySelector("t-kpi") as HTMLElement;
		await ready(kpi);
		expect(textOf(kpi)).toContain("1");
		expect(kpi.shadowRoot?.querySelector("[part=change]")).toBeNull();
	});

	it("shows the text of a read error", async () => {
		DataRegistry.install(document, {
			index: () => Promise.reject(new Error("x")),
			read: () => Promise.reject(new Error("The dataset deals is gone")),
		});
		const host = mount(`<t-kpi data="deals" value="count()"></t-kpi>`);
		const kpi = host.querySelector("t-kpi") as HTMLElement;
		await ready(kpi, "error");
		expect(textOf(kpi)).toContain("The dataset deals is gone");
	});
});
