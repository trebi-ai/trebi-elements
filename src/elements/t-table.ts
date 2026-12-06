import { formatValue } from "../chart/format";
import type { DataSource } from "../data/store";
import type { Column, Row, RowSet, RowsQuery } from "../data/types";
import { TElement } from "./base";

const ROW_HEIGHT = 32;
const DEFAULT_PAGE = 100;
const MAX_ROWS = 100_000;
const OVERSCAN = 6;
const NEAR_END = 12;

const STYLE = `
:host { display: block; }
[part="toolbar"] { display: flex; gap: 8px; padding-bottom: 8px; }
[part="toolbar"] input { flex: 1; max-width: 280px; }
[part="scroll"] { position: relative; overflow: auto; height: var(--t-table-height, 360px); border: 1px solid var(--t-border); border-radius: var(--t-radius, 8px); background: var(--t-panel); }
[part="row"], [part="head"] { display: grid; align-items: center; height: ${ROW_HEIGHT}px; box-sizing: border-box; padding: 0 12px; gap: 12px; white-space: nowrap; }
[part="head"] { position: sticky; top: 0; z-index: 1; background: var(--t-muted); color: var(--t-muted-foreground); font-size: 12px; font-weight: 600; border-bottom: 1px solid var(--t-border); }
[part="head"] button { all: unset; cursor: pointer; display: block; overflow: hidden; text-overflow: ellipsis; }
[part="head"] button:focus-visible { outline: 2px solid var(--t-primary); }
[part="body"] { position: relative; }
[part="row"] { position: absolute; left: 0; right: 0; border-bottom: 1px solid var(--t-border-soft); cursor: default; }
[part="row"][aria-selected="true"] { background: var(--t-accent-soft); }
[part="row"]:hover { background: var(--t-accent); }
[part="cell"] { overflow: hidden; text-overflow: ellipsis; }
[part="cell"][data-align="end"] { text-align: right; font-variant-numeric: tabular-nums; }
[part="foot"] { padding-top: 6px; font-size: 12px; color: var(--t-muted-foreground); }
`;

const isNumber = (t: string) => /^(int64|float64|decimal)/.test(t);

function cellText(v: Row[string], col: Column): string {
	if (v === null) return "";
	if (col.type === "bool") return v ? "Yes" : "No";
	if (col.type === "date") return formatValue(v, "date");
	if (col.type === "timestamp") return formatValue(v, "datetime");
	if (isNumber(col.type)) {
		const scale = Number(/,\s*(\d+)\)/.exec(col.type)?.[1] ?? 0);
		const n = Number(v);
		return Number.isFinite(n)
			? n.toLocaleString(undefined, {
					minimumFractionDigits: scale,
					maximumFractionDigits: Math.max(scale, 2),
				})
			: String(v);
	}
	return String(v);
}

/**
 * A table of a dataset or a query, with rows that scroll without limit. It reads a page of
 * rows at a time and the next one when the scroll comes near the end.
 * Attributes: data, columns, page-size (100), search, sort ("col" or "-col").
 * The property `selected` is the row that the person picked. The event `select` has it.
 */
export class TTable extends TElement {
	static observedAttributes = ["data", "columns", "page-size", "search", "sort"];

	#rows: Row[] = [];
	#columns: Column[] = [];
	#total: number | null = null;
	#complete = false;
	#loading = false;
	#sort: string | null = null;
	#term = "";
	#source: DataSource | null = null;
	#shown: Row[] = [];
	#selected: Row | null = null;
	#head!: HTMLElement;
	#scroll!: HTMLElement;
	#body!: HTMLElement;
	#foot!: HTMLElement;
	#search!: HTMLInputElement;
	#raf = 0;

	constructor() {
		super(STYLE);
		const bar = document.createElement("div");
		bar.setAttribute("part", "toolbar");
		this.#search = document.createElement("input");
		this.#search.type = "search";
		this.#search.placeholder = "Search";
		this.#search.setAttribute("aria-label", "Search");
		this.#search.addEventListener("input", () => {
			this.#term = this.#search.value.trim().toLowerCase();
			void this.#searchChanged();
		});
		bar.append(this.#search);
		this.#scroll = document.createElement("div");
		this.#scroll.setAttribute("part", "scroll");
		this.#scroll.tabIndex = 0;
		this.#head = document.createElement("div");
		this.#head.setAttribute("part", "head");
		this.#head.setAttribute("role", "row");
		this.#body = document.createElement("div");
		this.#body.setAttribute("part", "body");
		this.#body.setAttribute("role", "rowgroup");
		this.#scroll.append(this.#head, this.#body);
		this.#scroll.setAttribute("role", "table");
		this.#foot = document.createElement("div");
		this.#foot.setAttribute("part", "foot");
		this.#foot.setAttribute("aria-live", "polite");
		this.content.append(bar, this.#scroll, this.#foot);
		this.#scroll.addEventListener("scroll", () => this.#frame());
	}

	get selected(): Row | null {
		return this.#selected;
	}

	/** The rows that the table shows now. */
	get rows(): Row[] {
		return this.#shown;
	}

	get #pageSize(): number {
		const n = Number(this.getAttribute("page-size"));
		return Number.isInteger(n) && n > 0 ? n : DEFAULT_PAGE;
	}

	#frame(): void {
		if (this.#raf) return;
		this.#raf = requestAnimationFrame(() => {
			this.#raf = 0;
			this.#paint();
			void this.#more();
		});
	}

	protected override disconnected(): void {
		cancelAnimationFrame(this.#raf);
		this.#raf = 0;
	}

	protected async load(gen: number): Promise<void> {
		this.#source = this.sourceOf(this.getAttribute("data"));
		this.#search.hidden = !this.hasAttribute("search");
		this.#sort = this.getAttribute("sort");
		this.#rows = [];
		this.#total = null;
		this.#complete = false;
		this.#selected = null;
		this.show("loading");
		await this.#fetch(gen, true);
	}

	#query(offset: number, all: boolean): RowsQuery {
		const q: RowsQuery = {};
		const cols = this.getAttribute("columns")
			?.split(",")
			.map((c) => c.trim())
			.filter(Boolean);
		if (cols?.length) q.columns = cols;
		if (this.#sort) q.orderBy = [this.#sort];
		q.offset = all ? 0 : offset;
		q.limit = all ? MAX_ROWS : this.#pageSize;
		return q;
	}

	// Sorting and searching need every row, so they read all of them once.
	#wantsAll(): boolean {
		return !!this.#sort || (this.hasAttribute("search") && this.#term !== "");
	}

	async #fetch(gen: number, first: boolean): Promise<void> {
		const source = this.#source as DataSource;
		const all = this.#wantsAll();
		const rs: RowSet = await source.query(this.#query(first || all ? 0 : this.#rows.length, all));
		if (!this.current(gen)) return;
		if (first || all) this.#rows = rs.rows;
		else this.#rows = [...this.#rows, ...rs.rows];
		this.#columns = rs.columns.length ? rs.columns : inferColumns(this.#rows);
		this.#total = rs.total ?? null;
		this.#complete =
			all ||
			rs.rows.length < this.#pageSize ||
			(rs.total !== undefined && this.#rows.length >= rs.total);
		if (this.#rows.length === 0 && first) {
			this.show("empty", "No rows");
			return;
		}
		this.show("ready");
		this.#header();
		this.#paint();
		this.dispatchEvent(new Event("load"));
		void this.#more();
	}

	async #more(): Promise<void> {
		if (this.#loading || this.#complete || this.#wantsAll()) return;
		const last = Math.ceil((this.#scroll.scrollTop + this.#scroll.clientHeight) / ROW_HEIGHT);
		if (last < this.#rows.length - NEAR_END) return;
		this.#loading = true;
		const gen = this.next();
		try {
			await this.#fetch(gen, false);
		} catch (err) {
			if (this.current(gen)) this.fail(err);
		} finally {
			this.#loading = false;
		}
	}

	async #searchChanged(): Promise<void> {
		const gen = this.next();
		try {
			if (this.#term !== "" && !this.#complete) await this.#fetch(gen, true);
			else if (this.current(gen)) this.#paint();
			if (this.current(gen)) this.#scroll.scrollTop = 0;
		} catch (err) {
			if (this.current(gen)) this.fail(err);
		}
	}

	#visible(): Row[] {
		if (this.#term === "") return this.#rows;
		return this.#rows.filter((r) =>
			Object.values(r).some(
				(v) => typeof v !== "boolean" && v !== null && String(v).toLowerCase().includes(this.#term),
			),
		);
	}

	#grid(): string {
		return this.#columns
			.map((c) => (isNumber(c.type) ? "minmax(80px, 0.6fr)" : "minmax(100px, 1fr)"))
			.join(" ");
	}

	#header(): void {
		const grid = this.#grid();
		this.#head.style.gridTemplateColumns = grid;
		this.#head.replaceChildren(
			...this.#columns.map((c) => {
				const cell = document.createElement("div");
				cell.setAttribute("role", "columnheader");
				const name = c.name.replace(/^-/, "");
				const active = this.#sort?.replace(/^-/, "") === name;
				cell.setAttribute(
					"aria-sort",
					active ? (this.#sort?.startsWith("-") ? "descending" : "ascending") : "none",
				);
				const b = document.createElement("button");
				b.type = "button";
				b.textContent = c.name + (active ? (this.#sort?.startsWith("-") ? " ▾" : " ▴") : "");
				b.addEventListener("click", () => this.#sortBy(name));
				cell.append(b);
				return cell;
			}),
		);
	}

	#sortBy(name: string): void {
		const cur = this.#sort;
		this.#sort = cur === name ? `-${name}` : cur === `-${name}` ? null : name;
		this.#rows = [];
		this.#complete = false;
		const gen = this.next();
		this.show("loading");
		this.#fetch(gen, true).catch((err) => this.current(gen) && this.fail(err));
	}

	#paint(): void {
		const rows = this.#visible();
		this.#shown = rows;
		const top = this.#scroll.scrollTop;
		const first = Math.max(0, Math.floor(top / ROW_HEIGHT) - OVERSCAN);
		const last = Math.min(
			rows.length,
			Math.ceil((top + (this.#scroll.clientHeight || 360)) / ROW_HEIGHT) + OVERSCAN,
		);
		this.#body.style.height = `${rows.length * ROW_HEIGHT}px`;
		const grid = this.#grid();
		const out: HTMLElement[] = [];
		for (let i = first; i < last; i++) {
			const r = rows[i] as Row;
			const el = document.createElement("div");
			el.setAttribute("part", "row");
			el.setAttribute("role", "row");
			el.style.top = `${i * ROW_HEIGHT}px`;
			el.style.gridTemplateColumns = grid;
			el.setAttribute("aria-selected", String(r === this.#selected));
			for (const c of this.#columns) {
				const cell = document.createElement("div");
				cell.setAttribute("part", "cell");
				cell.setAttribute("role", "cell");
				if (isNumber(c.type)) cell.setAttribute("data-align", "end");
				cell.textContent = cellText(r[c.name] ?? null, c);
				el.append(cell);
			}
			el.addEventListener("click", () => this.#select(r));
			out.push(el);
		}
		this.#body.replaceChildren(...out);
		const more = this.#complete ? "" : "+";
		this.#foot.textContent =
			rows.length === 0
				? "No match"
				: `${rows.length}${this.#term === "" ? more : ""}${this.#total !== null && this.#term === "" ? ` of ${this.#total}` : ""} rows`;
	}

	#select(row: Row): void {
		this.#selected = row;
		this.#paint();
		this.dispatchEvent(new CustomEvent("select", { detail: { row }, bubbles: true }));
	}
}

function inferColumns(rows: Row[]): Column[] {
	return Object.keys(rows[0] ?? {}).map((name) => ({ name, type: "string" }));
}
