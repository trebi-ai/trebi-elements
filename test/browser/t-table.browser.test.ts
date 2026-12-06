import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DataRegistry } from "../../src/data/registry";
import type { TTable } from "../../src/elements/t-table";
import { installDefaults } from "../../src/runtime/theme";
import "../../src/index";
import { cleanup, mount, once, ready, rowsReader, until, wait } from "../helpers/page";
import { dealColumns, dealRows } from "../helpers/rows";

beforeEach(() => installDefaults());
afterEach(cleanup);

const scrollOf = (t: TTable) => t.shadowRoot?.querySelector("[part=scroll]") as HTMLElement;

describe("t-table", () => {
	it("loads the next page at the end of the scroll", async () => {
		const reader = rowsReader(dealColumns, dealRows(250));
		DataRegistry.install(document, reader);
		const host = mount(`<t-table data="deals" page-size="100" style="height: 320px"></t-table>`);
		const table = host.querySelector("t-table") as TTable;
		await ready(table);
		expect(reader.reads.map((q) => [q.offset, q.limit])).toEqual([[0, 100]]);
		expect(table.rows).toHaveLength(100);

		const scroll = scrollOf(table);
		scroll.scrollTop = scroll.scrollHeight;
		await until(() => reader.reads.length === 2);
		expect(reader.reads[1]).toMatchObject({ offset: 100, limit: 100 });
		await until(() => table.rows.length === 200);
		scroll.scrollTop = scroll.scrollHeight;
		await until(() => table.rows.length === 250);
		expect(reader.reads).toHaveLength(3);
		await wait(100);
		expect(reader.reads).toHaveLength(3);
		expect(table.shadowRoot?.querySelector("[part=foot]")?.textContent).toBe("250 of 250 rows");
		const rendered = table.shadowRoot?.querySelectorAll("[part=row]").length ?? 0;
		expect(rendered).toBeLessThan(40);
	});

	it("filters the rows with the search box", async () => {
		const reader = rowsReader(dealColumns, dealRows(250));
		DataRegistry.install(document, reader);
		const host = mount(
			`<t-table data="deals" search page-size="100" style="height: 320px"></t-table>`,
		);
		const table = host.querySelector("t-table") as TTable;
		await ready(table);
		const box = table.shadowRoot?.querySelector("input[type=search]") as HTMLInputElement;
		box.value = "d-0042";
		box.dispatchEvent(new Event("input"));
		await until(() => table.rows.length === 1);
		expect(table.rows[0]?.id).toBe("d-0042");
		expect(reader.reads.at(-1)?.offset).toBe(0);
		box.value = "nothing like this";
		box.dispatchEvent(new Event("input"));
		await until(() => table.rows.length === 0);
		expect(table.shadowRoot?.querySelector("[part=foot]")?.textContent).toBe("No match");
	});

	it("sorts by a column on a click of the header and sends select on a click of a row", async () => {
		const reader = rowsReader(dealColumns, dealRows(12));
		DataRegistry.install(document, reader);
		const host = mount(`<t-table data="deals"></t-table>`);
		const table = host.querySelector("t-table") as TTable;
		await ready(table);
		const head = [...(table.shadowRoot?.querySelectorAll("[role=columnheader] button") ?? [])];
		const button = head.find((b) => b.textContent === "amount") as HTMLElement;
		button.click();
		button.click();
		await until(() => reader.reads.at(-1)?.orderBy?.[0] === "-amount");
		await until(() => table.rows[0]?.amount === 120);
		const picked = once(table, "select");
		(table.shadowRoot as ShadowRoot).querySelector<HTMLElement>("[part=row]")?.click();
		await picked;
		expect(table.selected?.amount).toBe(120);
	});

	it("shows the empty state and the text of an error", async () => {
		DataRegistry.install(document, rowsReader(dealColumns, []));
		const host = mount(`<t-table data="deals"></t-table>`);
		const table = host.querySelector("t-table") as TTable;
		await ready(table, "empty");
		DataRegistry.install(document, {
			index: () => Promise.reject(new Error("x")),
			read: () => Promise.reject(new Error("No file deals")),
		});
		const host2 = mount(`<t-table data="deals"></t-table>`);
		const bad = host2.querySelector("t-table") as TTable;
		await ready(bad, "error");
		expect(bad.shadowRoot?.querySelector("[part=message]")?.textContent).toBe("No file deals");
	});
});
