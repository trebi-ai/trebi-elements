import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DataRegistry } from "../../src/data/registry";
import type { TForm } from "../../src/elements/t-form";
import type { TTable } from "../../src/elements/t-table";
import { installDefaults } from "../../src/runtime/theme";
import "../../src/index";
import { cleanup, fakeTrebi, mount, once, ready, rowsReader, until } from "../helpers/page";
import { dealColumns, dealRows } from "../helpers/rows";

beforeEach(() => installDefaults());
afterEach(cleanup);

type Call = { connection: string; operation: string; input: unknown; opts: unknown };

function connectors(fail?: string) {
	const calls: Call[] = [];
	fakeTrebi({
		connectors: {
			call: async (connection: string, operation: string, input: unknown, opts: unknown) => {
				calls.push({ connection, operation, input, opts });
				if (fail) throw new Error(fail);
				return {};
			},
		},
	});
	return calls;
}

const html = `
<t-table id="rows" data="deals"></t-table>
<t-form row-from="rows" connection="crm" operation="update_deal" fields="stage, amount:number, memo:textarea" refresh="deals" submit-label="Save"></t-form>`;

async function picked(host: HTMLElement) {
	const table = host.querySelector("t-table") as TTable;
	const form = host.querySelector("t-form") as TForm;
	await ready(table);
	await ready(form);
	const sel = once(table, "select");
	table.shadowRoot?.querySelectorAll<HTMLElement>("[part=row]")[1]?.click();
	await sel;
	return { table, form };
}

const submit = (form: TForm) =>
	(form.shadowRoot as ShadowRoot).querySelector<HTMLElement>("button[type=submit]")?.click();

const field = (form: TForm, name: string) =>
	form.shadowRoot?.querySelector(`[name=${name}]`) as HTMLInputElement;

describe("t-form", () => {
	it("sends the picked row with the values of the fields and refreshes the dataset", async () => {
		const calls = connectors();
		const reader = rowsReader(dealColumns, dealRows(6));
		DataRegistry.install(document, reader);
		const host = mount(html);
		const { form } = await picked(host);
		expect(field(form, "stage").value).toBe("won");
		expect(field(form, "amount").value).toBe("20");

		field(form, "amount").value = "25";
		field(form, "memo").value = "call back";
		const reads = reader.reads.length;
		const done = once(form, "done");
		submit(form);
		await done;

		expect(calls).toHaveLength(1);
		expect(calls[0]).toMatchObject({
			connection: "crm",
			operation: "update_deal",
			input: { id: "d-0002", stage: "won", amount: 25, memo: "call back", owner: "bo" },
			opts: { display: { subject: "d-0002", before: "amount: 20" } },
		});
		await until(() => reader.reads.length > reads);
		expect(form.shadowRoot?.querySelector("[part=result]")?.textContent).toBe("Done");
	});

	it("shows the text of the daemon when the call is denied", async () => {
		connectors("The request was denied");
		DataRegistry.install(document, rowsReader(dealColumns, dealRows(6)));
		const host = mount(html);
		const { form } = await picked(host);
		const failed = once(form, "fail");
		submit(form);
		await failed;
		const result = form.shadowRoot?.querySelector("[part=result]") as HTMLElement;
		expect(result.textContent).toBe("The request was denied");
		expect(result.getAttribute("role")).toBe("alert");
	});
});
