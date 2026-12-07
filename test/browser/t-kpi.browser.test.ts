import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DataRegistry } from "../../src/data/registry";
import { installDefaults } from "../../src/runtime/theme";
import "../../src/index";
import { cleanup, mount, ready, rowsReader, textOf } from "../helpers/page";

beforeEach(() => installDefaults());
afterEach(cleanup);

/** The computed color of a token, as the browser writes it. */
function tokenColor(token: string): string {
	const probe = mount(`<span style="color: var(${token})"></span>`).querySelector(
		"span",
	) as HTMLElement;
	return getComputedStyle(probe).color;
}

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

	it("shows a literal value with delta and tone", async () => {
		const reader = rowsReader(columns, []);
		DataRegistry.install(document, reader);
		const host = mount(`<t-kpi label="Cars" delta="+3" tone="good">12</t-kpi>`);
		const kpi = host.querySelector("t-kpi") as HTMLElement & { snapshot(): Promise<unknown> };
		await ready(kpi);
		expect(kpi.shadowRoot?.querySelector("[part=value]")?.textContent).toBe("12");
		expect(kpi.shadowRoot?.querySelector("[part=label]")?.textContent).toBe("Cars");
		const change = kpi.shadowRoot?.querySelector("[part=change]") as HTMLElement;
		expect(change.textContent).toBe("+3");
		expect(getComputedStyle(change).color).toBe(tokenColor("--t-ok"));
		expect(reader.reads).toHaveLength(0);
		expect(await kpi.snapshot()).toMatchObject({ png: expect.any(String) });
	});

	it("a minus delta with no tone is bad", async () => {
		for (const delta of ["-2", "−2"]) {
			const host = mount(`<t-kpi label="Deals" delta="${delta}">7</t-kpi>`);
			const kpi = host.querySelector("t-kpi") as HTMLElement;
			await ready(kpi);
			const change = kpi.shadowRoot?.querySelector("[part=change]") as HTMLElement;
			expect(getComputedStyle(change).color).toBe(tokenColor("--t-fail"));
		}
	});

	it("the tone wins over the sign of delta", async () => {
		const host = mount(`<t-kpi delta="+5 days" tone="bad">9</t-kpi>`);
		const kpi = host.querySelector("t-kpi") as HTMLElement;
		await ready(kpi);
		const change = kpi.shadowRoot?.querySelector("[part=change]") as HTMLElement;
		expect(getComputedStyle(change).color).toBe(tokenColor("--t-fail"));
	});

	it("shows the unit, the tone pill, and a spark with a gap", async () => {
		const host = mount(
			`<t-kpi label="Resting HR" unit="bpm" delta="steady" tone="warn" spark="[63,64,null,65]" color="6">64</t-kpi>`,
		);
		const kpi = host.querySelector("t-kpi") as HTMLElement;
		await ready(kpi);
		const root = kpi.shadowRoot as ShadowRoot;
		expect(root.querySelector("[part=value]")?.textContent).toBe("64");
		expect(root.querySelector("[part=unit]")?.textContent).toBe("bpm");
		const change = root.querySelector("[part=change]") as HTMLElement;
		expect(getComputedStyle(change).color).toBe(tokenColor("--t-wait"));
		expect(getComputedStyle(change).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
		const lines = root.querySelectorAll("[part=spark] polyline");
		expect(lines).toHaveLength(2);
		expect(getComputedStyle(lines[0] as Element).stroke).toBe(tokenColor("--t-chart-6"));
	});

	it("shows the error state for a bad spark", async () => {
		const host = mount(`<t-kpi spark="{">5</t-kpi>`);
		const kpi = host.querySelector("t-kpi") as HTMLElement;
		await ready(kpi, "error");
		expect(textOf(kpi)).toContain("The spark attribute is a JSON list of numbers");
	});

	it("asks for data when there is no data and no text", async () => {
		const host = mount(`<t-kpi label="Cars" delta="+3"></t-kpi>`);
		const kpi = host.querySelector("t-kpi") as HTMLElement;
		await ready(kpi, "error");
		expect(textOf(kpi)).toContain("Set the data attribute");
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
