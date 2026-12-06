import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DataRegistry } from "../../src/data/registry";
import { installDefaults } from "../../src/runtime/theme";
import "../../src/index";
import { cleanup, fakeTrebi, mount, once, ready, rowsReader, until } from "../helpers/page";
import { dealColumns, dealRows } from "../helpers/rows";

beforeEach(() => installDefaults());
afterEach(cleanup);

const click = (el: Element) => el.shadowRoot?.querySelector<HTMLElement>("button")?.click();

describe("t-button", () => {
	it("saves the rows of the dataset as CSV with the filters of the page", async () => {
		const saved: unknown[][] = [];
		fakeTrebi({ downloads: { save: async (...a: unknown[]) => void saved.push(a) } });
		DataRegistry.install(document, rowsReader(dealColumns, dealRows(6)));
		const host = mount(`
<t-dataset name="deals"></t-dataset>
<t-param dataset="deals" column="stage" default="won"></t-param>
<t-button action="download" data="deals" format="csv">Download</t-button>`);
		const button = host.querySelector("t-button") as HTMLElement;
		await ready(button);
		await until(() => DataRegistry.of(document).store("deals").filters().length === 1);
		const done = once(button, "done");
		click(button);
		await done;
		expect(saved).toHaveLength(1);
		expect(saved[0]?.[0]).toBe("deals.csv");
		expect(saved[0]?.[2]).toBe("text/csv");
		const lines = String(saved[0]?.[1]).trim().split(/\r?\n/);
		expect(lines[0]).toBe("id,stage,owner,amount,closed");
		expect(lines).toHaveLength(3);
		expect(lines.slice(1).every((l) => l.includes(",won,"))).toBe(true);
	});

	it("calls a connector operation with the JSON input", async () => {
		const calls: unknown[][] = [];
		fakeTrebi({ connectors: { call: async (...a: unknown[]) => void calls.push(a) } });
		const host = mount(
			`<t-button action="call" connection="crm" operation="sync" input='{"full":true}'>Sync</t-button>`,
		);
		const button = host.querySelector("t-button") as HTMLElement;
		await ready(button);
		const done = once(button, "done");
		click(button);
		await done;
		expect(calls).toEqual([["crm", "sync", { full: true }]]);
	});

	it("shows the text of an error", async () => {
		fakeTrebi({
			connectors: {
				call: async () => {
					throw new Error("No connection crm");
				},
			},
		});
		const host = mount(`<t-button action="call" connection="crm" operation="sync">Sync</t-button>`);
		const button = host.querySelector("t-button") as HTMLElement;
		await ready(button);
		const failed = once(button, "fail");
		click(button);
		await failed;
		expect(button.shadowRoot?.querySelector("[part=result]")?.textContent).toBe(
			"No connection crm",
		);
	});

	it("refreshes the dataset through the host and reads again", async () => {
		const refreshed: string[] = [];
		fakeTrebi({
			data: {
				refresh: async (name: string) => {
					refreshed.push(name);
					return { version: 2 };
				},
			},
		});
		const reader = rowsReader(dealColumns, dealRows(3));
		DataRegistry.install(document, reader);
		const host = mount(`
<t-dataset name="deals"></t-dataset>
<t-kpi data="deals" value="count()"></t-kpi>
<t-button action="refresh" data="deals">Refresh</t-button>`);
		const kpi = host.querySelector("t-kpi") as HTMLElement;
		await ready(kpi);
		const reads = reader.reads.length;
		const button = host.querySelector("t-button") as HTMLElement;
		const done = once(button, "done");
		click(button);
		await done;
		expect(refreshed).toEqual(["deals"]);
		await until(() => reader.reads.length > reads);
	});
});
