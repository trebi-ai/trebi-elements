import { andWhere, applyQuery, outputColumns } from "./query";
import { Schema } from "./schema";
import type { DatasetIndex, Filter, Reader, RowSet, RowsQuery, Where } from "./types";

/** Something that gives rows to an element. It sends `change` when the rows can differ. */
export interface DataSource extends EventTarget {
	readonly name: string;
	/** `ignore` is the owner of a filter that this query leaves out, for the options of a t-param. */
	query(q?: RowsQuery, ignore?: string): Promise<RowSet>;
	setFilter(owner: string, f: Filter | null): void;
	filters(): Filter[];
}

/** The same text for the same query, whatever the order of the keys. */
function keyOf(v: unknown): string {
	return JSON.stringify(v, (_k, x) =>
		x && typeof x === "object" && !Array.isArray(x)
			? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
			: x,
	);
}

/** The conditions of the filters. A column with two filters gets the common part. */
function filterWhere(owned: Map<string, Filter>, ignore?: string): Where {
	let where: Where = {};
	for (const [owner, f] of owned) {
		if (owner !== ignore) where = andWhere(where, { [f.column]: f.value });
	}
	return where;
}

/** The filters of a source. A change of a filter sends `change`. */
abstract class Filtered extends EventTarget {
	protected readonly owned = new Map<string, Filter>();

	setFilter(owner: string, f: Filter | null): void {
		const old = this.owned.get(owner);
		if (f === null ? !old : old && keyOf(old) === keyOf(f)) return;
		if (f === null) this.owned.delete(owner);
		else this.owned.set(owner, f);
		this.onFilter();
		this.dispatchEvent(new Event("change"));
	}

	filters(): Filter[] {
		return [...this.owned.values()];
	}

	protected onFilter(): void {}
}

/**
 * One dataset of the page. It keeps one result for each query, so that two elements with
 * the same query read once. The filters of the page narrow each query.
 */
export class DatasetStore extends Filtered implements DataSource {
	readonly #results = new Map<string, Promise<RowSet>>();
	#known = -1;

	constructor(
		readonly name: string,
		private readonly reader: Reader,
		private readonly ds: string = name,
	) {
		super();
	}

	index(): Promise<DatasetIndex> {
		return this.reader.index(this.ds);
	}

	query(q: RowsQuery = {}, ignore?: string): Promise<RowSet> {
		const merged = { ...q, where: andWhere(q.where, filterWhere(this.owned, ignore)) };
		if (Object.keys(merged.where).length === 0) delete (merged as RowsQuery).where;
		const key = keyOf(merged);
		let p = this.#results.get(key);
		if (!p) {
			p = this.reader.read(this.ds, merged);
			this.#results.set(key, p);
			p.catch(() => this.#results.delete(key));
		}
		return p;
	}

	/** Drops what the store holds. The elements read again. A known version changes nothing. */
	invalidate(version?: number): void {
		if (version !== undefined) {
			if (version === this.#known) return;
			this.#known = version;
		}
		this.#results.clear();
		this.reader.forget?.(this.ds);
		this.dispatchEvent(new Event("change"));
	}
}

/**
 * The result of a query over other sources, for example the rows of a t-query. A query of
 * an element on it runs on that result. When the base query only picks and sorts rows,
 * the store sends the two queries together, so that the reader prunes files for both.
 */
export class QueryStore extends Filtered implements DataSource {
	readonly #base = new Map<string, Promise<RowSet>>();
	readonly #onParent = () => this.reset();
	#parent: DataSource | null = null;
	#query: RowsQuery = {};
	#sql?: () => Promise<RowSet>;

	constructor(readonly name: string) {
		super();
	}

	/** Sets what the store runs. `sql` replaces the query of the parent. It sends `change`. */
	configure(parent: DataSource | null, base: RowsQuery, sql?: () => Promise<RowSet>): void {
		this.#parent?.removeEventListener("change", this.#onParent);
		this.#parent = parent;
		this.#query = base;
		this.#sql = sql;
		parent?.addEventListener("change", this.#onParent);
		this.reset();
	}

	/** Reads the base result again. It follows a change of the dataset or of the SQL. */
	reset(): void {
		this.#base.clear();
		this.dispatchEvent(new Event("change"));
	}

	protected override onFilter(): void {
		this.#base.clear();
	}

	// A base query with a group, a limit or an offset has to run first.
	#direct(): boolean {
		const b = this.#query;
		return (
			!this.#sql &&
			!b.aggregates?.length &&
			!b.groupBy?.length &&
			b.limit === undefined &&
			!b.offset
		);
	}

	async query(q: RowsQuery = {}, ignore?: string): Promise<RowSet> {
		const where = andWhere(q.where, filterWhere(this.owned, ignore));
		const mine = { ...q, where: Object.keys(where).length ? where : undefined };
		const parent = this.#parent;
		if (this.#direct() && parent) {
			const base = this.#query;
			return parent.query({
				...base,
				...mine,
				where: andWhere(base.where, mine.where),
				columns: mine.columns ?? base.columns,
				orderBy: mine.orderBy ?? base.orderBy,
			});
		}
		const first = await this.#first();
		const schema = new Schema(first.columns);
		const { rows, total } = applyQuery(first.rows, mine, schema);
		return { ...first, columns: outputColumns(mine, schema), rows, total };
	}

	#first(): Promise<RowSet> {
		let p = this.#base.get("base");
		if (!p) {
			if (this.#sql) p = this.#sql();
			else if (this.#parent) p = this.#parent.query(this.#query);
			else p = Promise.reject(new Error("The query has no dataset"));
			this.#base.set("base", p);
			p.catch(() => this.#base.delete("base"));
		}
		return p;
	}
}
