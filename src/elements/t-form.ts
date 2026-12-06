import { DataRegistry } from "../data/registry";
import type { Row } from "../data/types";
import { messageOf, TElement } from "./base";

const STYLE = `
form { display: flex; flex-direction: column; gap: 10px; }
label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--t-muted-foreground); }
label input, label textarea, label select { color: var(--t-foreground); font-size: 14px; }
label[data-type="checkbox"] { flex-direction: row; align-items: center; gap: 8px; }
textarea { font: inherit; background: var(--t-background); border: 1px solid var(--t-border-strong); border-radius: var(--t-radius, 8px); padding: 6px 8px; min-height: 64px; resize: vertical; }
[part="actions"] { display: flex; align-items: center; gap: 10px; }
[part="submit"] { background: var(--t-primary); color: var(--t-primary-foreground); border-color: transparent; }
[part="submit"]:hover:not(:disabled) { background: var(--t-primary); filter: brightness(1.08); }
[part="result"] { font-size: 13px; color: var(--t-ok); }
[part="result"][role="alert"] { color: var(--t-fail); }
`;

type Field = { name: string; type: string };

const TYPES = ["text", "number", "date", "textarea", "checkbox"];
const SUBJECT_COLUMNS = ["name", "title", "subject", "id"];

const labelOf = (name: string) => {
	const t = name.replace(/[_-]+/g, " ").trim();
	return t.charAt(0).toUpperCase() + t.slice(1);
};

/**
 * A form that calls a connector operation. Attributes: connection, operation, fields
 * ("note, amount:number, due:date, memo:textarea, done:checkbox"), submit-label, refresh
 * (the datasets to read again on success), row-from (the id or name of a t-table).
 * The input of the call is the row picked in that table with the values of the fields on top.
 * The host dialog gets two hints: the subject (the name of the row) and the old values.
 */
export class TForm extends TElement {
	static observedAttributes = [
		"connection",
		"operation",
		"row-from",
		"fields",
		"submit-label",
		"refresh",
	];

	#form: HTMLFormElement | null = null;
	#result!: HTMLElement;
	#button!: HTMLButtonElement;
	#row: Row | null = null;
	#table: Element | null = null;
	#built = "";
	readonly #onSelect = (e: Event) => {
		this.#row = (e as CustomEvent<{ row: Row }>).detail.row;
		this.#fill();
	};

	constructor() {
		super(STYLE);
	}

	/** The row that fills the form, when row-from names a table. */
	get row(): Row | null {
		return this.#row;
	}

	#fields(): Field[] {
		return (this.getAttribute("fields") ?? "")
			.split(",")
			.map((f) => f.trim())
			.filter(Boolean)
			.map((f) => {
				const [name = "", type = "text"] = f.split(":").map((s) => s.trim());
				return { name, type: TYPES.includes(type) ? type : "text" };
			});
	}

	protected override disconnected(): void {
		this.#table?.removeEventListener("select", this.#onSelect);
		this.#table = null;
		this.#built = "";
	}

	protected async load(): Promise<void> {
		this.#followTable();
		const fields = this.#fields();
		const key = JSON.stringify([fields, this.getAttribute("submit-label")]);
		this.show("ready");
		if (key === this.#built) return;
		this.#built = key;
		this.#build(fields);
	}

	#followTable(): void {
		const id = this.getAttribute("row-from");
		const root = this.getRootNode() as Document | ShadowRoot;
		const q = id ? id.replace(/["\\]/g, "\\$&") : "";
		const table = id ? root.querySelector(`[id="${q}"], [name="${q}"]`) : null;
		if (table === this.#table) return;
		this.#table?.removeEventListener("select", this.#onSelect);
		this.#table = table;
		table?.addEventListener("select", this.#onSelect);
		const picked = (table as { selected?: Row | null } | null)?.selected;
		if (picked) this.#row = picked;
	}

	#build(fields: Field[]): void {
		const form = document.createElement("form");
		form.noValidate = false;
		for (const f of fields) {
			const label = document.createElement("label");
			label.setAttribute("data-type", f.type);
			const input =
				f.type === "textarea"
					? document.createElement("textarea")
					: document.createElement("input");
			if (input instanceof HTMLInputElement) input.type = f.type;
			input.name = f.name;
			const title = document.createElement("span");
			title.textContent = labelOf(f.name);
			label.append(...(f.type === "checkbox" ? [input, title] : [title, input]));
			form.append(label);
		}
		const actions = document.createElement("div");
		actions.setAttribute("part", "actions");
		this.#button = document.createElement("button");
		this.#button.type = "submit";
		this.#button.setAttribute("part", "submit");
		this.#button.textContent = this.getAttribute("submit-label") ?? "Submit";
		this.#result = document.createElement("span");
		this.#result.setAttribute("part", "result");
		this.#result.setAttribute("aria-live", "polite");
		actions.append(this.#button, this.#result);
		form.append(actions);
		form.addEventListener("submit", (e) => {
			e.preventDefault();
			void this.submit();
		});
		this.#form = form;
		this.content.replaceChildren(form);
		this.#fill();
	}

	#inputs(): (HTMLInputElement | HTMLTextAreaElement)[] {
		return [
			...(this.#form?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[name]") ?? []),
		];
	}

	// A picked row fills the fields that have a column of the same name.
	#fill(): void {
		const row = this.#row;
		if (!row) return;
		for (const input of this.#inputs()) {
			const v = row[input.name];
			if (v === undefined) continue;
			if (input instanceof HTMLInputElement && input.type === "checkbox")
				input.checked = v === true;
			else input.value = v === null ? "" : String(v);
		}
	}

	#values(): Row {
		const out: Row = {};
		for (const input of this.#inputs()) {
			if (input instanceof HTMLInputElement && input.type === "checkbox")
				out[input.name] = input.checked;
			else if (input instanceof HTMLInputElement && input.type === "number")
				out[input.name] = input.value === "" ? null : Number(input.value);
			else out[input.name] = input.value;
		}
		return out;
	}

	/** Runs the call. The form does this on submit. */
	async submit(): Promise<void> {
		const connection = this.getAttribute("connection");
		const operation = this.getAttribute("operation");
		if (!connection || !operation) {
			this.#say("Set the connection and operation attributes", true);
			return;
		}
		const row = this.#row ?? {};
		const values = this.#values();
		const input = { ...row, ...values };
		const before = Object.keys(values)
			.filter((k) => k in row && String(row[k] ?? "") !== String(values[k] ?? ""))
			.map((k) => `${k}: ${row[k] ?? ""}`)
			.join("\n");
		const subject = SUBJECT_COLUMNS.map((c) => row[c]).find(
			(v) => typeof v === "string" && v !== "",
		);
		this.#button.disabled = true;
		this.#say("", false);
		try {
			const connectors = await window.trebi?.use("connectors");
			if (!connectors) throw new Error("This page cannot call connectors");
			await connectors.call(connection, operation, input, {
				display: { subject: subject as string | undefined, before: before || undefined },
			});
			const registry = DataRegistry.of(this.ownerDocument);
			for (const name of (this.getAttribute("refresh") ?? "")
				.split(",")
				.map((s) => s.trim())
				.filter(Boolean)) {
				registry.store(name).invalidate();
			}
			this.#say("Done", false);
			this.dispatchEvent(new Event("done"));
		} catch (err) {
			this.#say(messageOf(err), true);
			this.dispatchEvent(new Event("fail"));
		} finally {
			this.#button.disabled = false;
		}
	}

	#say(message: string, error: boolean): void {
		this.#result.textContent = message;
		if (error) this.#result.setAttribute("role", "alert");
		else this.#result.setAttribute("role", "status");
	}
}
