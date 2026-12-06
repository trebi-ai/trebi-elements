import type { Condition, Scalar } from "../data/types";
import { messageOf, resolveSource, TElement } from "./base";

type Kind = "select" | "multi" | "date-range" | "number";

const STYLE = `
:host { display: inline-block; }
label { display: inline-flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--t-muted-foreground); }
[part="control"] { display: flex; gap: 6px; align-items: center; color: var(--t-foreground); font-size: 14px; }
[part="options"] { display: flex; flex-wrap: wrap; gap: 4px 10px; max-width: 360px; }
[part="options"] label { flex-direction: row; align-items: center; gap: 4px; color: var(--t-foreground); font-size: 14px; }
`;

const DAY = 86_400_000;

/** The day after an inclusive end date, as text. The filter uses it as the open end. */
function nextDay(text: string): string {
	const ms = Date.parse(text);
	return Number.isNaN(ms) ? text : new Date(ms + DAY).toISOString().slice(0, 10);
}

/**
 * A control that filters a dataset. Every element on the dataset follows it.
 * Attributes: name, dataset (a t-dataset or t-query name), column, type, default, label.
 * The value of default for date-range is "<from>..<to>", with both ends inclusive.
 */
export class TParam extends TElement {
	static observedAttributes = ["name", "dataset", "column", "type", "default", "label"];

	#value: Condition | undefined;
	#built = "";
	#inputs: HTMLInputElement[] = [];

	constructor() {
		super(STYLE);
	}

	get type(): Kind {
		const t = this.getAttribute("type");
		return t === "multi" || t === "date-range" || t === "number" ? t : "select";
	}

	/** The condition that the control sets, or undefined for none. */
	get value(): Condition | undefined {
		return this.#value;
	}

	protected override connected(): void {
		this.#value = this.#fromDefault();
		this.#apply();
	}

	protected override disconnected(): void {
		this.#source()?.setFilter(this.#owner(), null);
	}

	#owner(): string {
		return this.getAttribute("name") ?? this.getAttribute("column") ?? "param";
	}

	#source() {
		const ds = this.getAttribute("dataset");
		return ds ? resolveSource(this, ds) : null;
	}

	#fromDefault(): Condition | undefined {
		const d = this.getAttribute("default");
		if (d === null || d === "") return undefined;
		switch (this.type) {
			case "multi":
				return d.split(",").map((v) => v.trim());
			case "number":
				return Number.isNaN(Number(d)) ? undefined : Number(d);
			case "date-range": {
				const [from, to] = d.split("..");
				return { gte: from || undefined, lt: to ? nextDay(to) : undefined };
			}
			default:
				return d;
		}
	}

	#apply(): void {
		const column = this.getAttribute("column");
		const source = this.#source();
		if (!column || !source) return;
		const v = this.#value;
		const empty = v === undefined || (Array.isArray(v) && v.length === 0);
		source.setFilter(this.#owner(), empty ? null : { column, value: v as Condition });
	}

	#set(v: Condition | undefined): void {
		this.#value = v;
		this.#apply();
		this.dispatchEvent(new Event("change", { bubbles: true }));
	}

	protected async load(gen: number): Promise<void> {
		const column = this.getAttribute("column");
		const dataset = this.getAttribute("dataset");
		if (!column || !dataset) throw new Error("Set the dataset and column attributes");
		const kind = this.type;
		this.show("ready");
		const choices =
			kind === "select" || kind === "multi" ? await this.#choices(column, dataset) : [];
		if (!this.current(gen)) return;
		const key = `${kind}|${column}|${this.getAttribute("label")}|${JSON.stringify(choices)}`;
		if (key === this.#built) return;
		this.#built = key;
		this.#build(kind, column, choices);
	}

	// The options come from the data. The filter of this control stays out of the query.
	async #choices(column: string, dataset: string): Promise<Scalar[]> {
		const source = resolveSource(this, dataset);
		this.follow(source);
		try {
			const rs = await source.query({ groupBy: [column], orderBy: [column] }, this.#owner());
			return rs.rows.map((r) => r[column] ?? null).filter((v) => v !== null && v !== "");
		} catch (err) {
			this.show("error", messageOf(err));
			throw err;
		}
	}

	#build(kind: Kind, column: string, choices: Scalar[]): void {
		const label = document.createElement("label");
		const title = document.createElement("span");
		title.setAttribute("part", "label");
		title.textContent = this.getAttribute("label") ?? column;
		const control = document.createElement("div");
		control.setAttribute("part", "control");
		this.#inputs = [];
		const current = this.#value;
		if (kind === "select") {
			const sel = document.createElement("select");
			sel.append(new Option("All", ""));
			for (const c of choices) sel.append(new Option(String(c), String(c)));
			sel.value = typeof current === "string" || typeof current === "number" ? String(current) : "";
			sel.addEventListener("change", () => this.#set(sel.value === "" ? undefined : sel.value));
			control.append(sel);
		} else if (kind === "multi") {
			const box = document.createElement("div");
			box.setAttribute("part", "options");
			const picked = new Set(Array.isArray(current) ? current.map(String) : []);
			for (const c of choices) {
				const cb = document.createElement("input");
				cb.type = "checkbox";
				cb.value = String(c);
				cb.checked = picked.has(String(c));
				cb.addEventListener("change", () =>
					this.#set(this.#inputs.filter((i) => i.checked).map((i) => i.value)),
				);
				this.#inputs.push(cb);
				const item = document.createElement("label");
				item.append(cb, String(c));
				box.append(item);
			}
			control.append(box);
		} else if (kind === "date-range") {
			const range =
				current !== null && typeof current === "object" && !Array.isArray(current) ? current : {};
			const from = this.#date("From", typeof range.gte === "string" ? range.gte : "");
			const to = this.#date(
				"To",
				typeof range.lt === "string"
					? new Date(Date.parse(range.lt) - DAY).toISOString().slice(0, 10)
					: "",
			);
			const update = () =>
				this.#set(
					from.value || to.value
						? { gte: from.value || undefined, lt: to.value ? nextDay(to.value) : undefined }
						: undefined,
				);
			from.addEventListener("change", update);
			to.addEventListener("change", update);
			control.append(from, "to", to);
		} else {
			const n = document.createElement("input");
			n.type = "number";
			n.value = typeof current === "number" ? String(current) : "";
			n.addEventListener("change", () => this.#set(n.value === "" ? undefined : Number(n.value)));
			control.append(n);
		}
		label.append(title, control);
		this.content.replaceChildren(label);
	}

	#date(name: string, value: string): HTMLInputElement {
		const i = document.createElement("input");
		i.type = "date";
		i.value = value;
		i.setAttribute("aria-label", name);
		return i;
	}
}
