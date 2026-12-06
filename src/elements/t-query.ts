import { ExprError } from "../data/errors";
import { parseAggregate, splitList } from "../data/expr";
import type { DataSource } from "../data/store";
import { QueryStore } from "../data/store";
import type { RowSet, RowsQuery, Where } from "../data/types";
import { messageOf, resolveSource } from "./base";

const SQL_TABLE = /\b(?:from|join)\s+"?([A-Za-z0-9_-]+)"?/gi;

function json(text: string | null, what: string): unknown {
	if (text === null || text.trim() === "") return undefined;
	try {
		return JSON.parse(text);
	} catch (err) {
		throw new Error(`${what} is not valid JSON: ${(err as Error).message}`);
	}
}

/**
 * A query over a dataset. Other elements read it by its name.
 * Attributes: from, where (JSON), group, aggregate, sort, limit. With sql, DuckDB runs the text
 * over the datasets in from, and it loads only then.
 */
export class TQuery extends HTMLElement {
	static observedAttributes = [
		"name",
		"from",
		"where",
		"group",
		"aggregate",
		"sort",
		"limit",
		"sql",
	];

	readonly store: QueryStore;

	constructor() {
		super();
		this.store = new QueryStore("");
	}

	connectedCallback(): void {
		this.hidden = true;
		this.#configure();
	}

	attributeChangedCallback(): void {
		if (this.isConnected) this.#configure();
	}

	#configure(): void {
		try {
			this.#parse();
		} catch (err) {
			// The first read shows the fault in the element that reads this query.
			const fault = err instanceof Error ? err : new Error(messageOf(err));
			this.store.configure(null, {}, () => Promise.reject(fault));
		}
	}

	#parse(): void {
		const sql = this.getAttribute("sql");
		const from = splitList(this.getAttribute("from") ?? "");
		const tables = sql
			? from.length
				? from
				: [...sql.matchAll(SQL_TABLE)].map((m) => m[1] as string)
			: from;
		if (sql) {
			const names = [...new Set(tables)];
			if (names.length === 0)
				throw new Error("Set the from attribute to the datasets that the sql reads");
			const parents = names.map((n) => resolveSource(this, n));
			const run = () => this.#runSql(sql, names);
			this.store.configure(parents[0] as DataSource, {}, run);
			return;
		}
		const name = from[0];
		if (!name) throw new Error("Set the from attribute to the name of a dataset");
		const q: RowsQuery = {};
		const where = json(this.getAttribute("where"), "The where attribute");
		if (where !== undefined) q.where = where as Where;
		const group = splitList(this.getAttribute("group") ?? "");
		if (group.length) q.groupBy = group;
		const aggs = splitList(this.getAttribute("aggregate") ?? "");
		if (aggs.length) q.aggregates = aggs.map(parseAggregate);
		const sort = splitList(this.getAttribute("sort") ?? "");
		if (sort.length) q.orderBy = sort;
		const limit = this.getAttribute("limit");
		if (limit !== null) {
			const n = Number(limit);
			if (!Number.isInteger(n) || n < 0) throw new ExprError("The limit is not a whole number", 0);
			q.limit = n;
		}
		this.store.configure(resolveSource(this, name), q);
	}

	async #runSql(text: string, datasets: string[]): Promise<RowSet> {
		const { DuckDbReader } = await import("../data/duckdb");
		const reader = await DuckDbReader.load(new URL("data/", this.ownerDocument.baseURI));
		return reader.sql(text, datasets);
	}
}
