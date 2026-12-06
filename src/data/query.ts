import { aggregate } from "./aggregate";
import { aggName } from "./expr";
import { Schema } from "./schema";
import type { Column, Condition, Range, Row, RowsQuery, Scalar, Where } from "./types";

/** The names that a query reads from the columns of a dataset. */
export function columnsOf(q: RowsQuery, all: string[]): string[] {
	const names = new Set<string>(Object.keys(q.where ?? {}));
	const aggregating = !!q.aggregates?.length || !!q.groupBy?.length;
	if (aggregating) {
		for (const c of q.groupBy ?? []) names.add(c);
		for (const a of q.aggregates ?? []) if (a.column) names.add(a.column);
	} else {
		for (const c of q.columns ?? all) names.add(c);
		for (const o of q.orderBy ?? []) names.add(o.replace(/^-/, ""));
	}
	return [...names];
}

/** The type of each column that a query returns. */
export function outputColumns(q: RowsQuery, schema: Schema): Column[] {
	const typeOf = (name: string) => schema.type(name) ?? "string";
	if (q.aggregates?.length || q.groupBy?.length) {
		const out = (q.groupBy ?? []).map((name) => ({ name, type: typeOf(name) }));
		for (const a of q.aggregates ?? []) {
			const kind =
				a.fn === "count" || a.fn === "distinct"
					? "int64"
					: a.fn === "min" || a.fn === "max"
						? typeOf(a.column ?? "")
						: "float64";
			out.push({ name: aggName(a), type: kind });
		}
		return out;
	}
	return (q.columns ?? schema.columns.map((c) => c.name)).map((name) => ({
		name,
		type: typeOf(name),
	}));
}

/** Runs the steps of a query on rows in memory. total is the count before offset and limit. */
export function applyQuery(
	input: Row[],
	q: RowsQuery,
	schema: Schema,
): { rows: Row[]; total: number } {
	let rows = q.where ? input.filter((r) => schema.matches(r, q.where)) : input;
	const aggregating = !!q.aggregates?.length || !!q.groupBy?.length;
	if (aggregating) rows = aggregate(rows, q);
	if (q.orderBy?.length) {
		const keys = q.orderBy.map((o) => ({
			name: o.replace(/^-/, ""),
			sign: o.startsWith("-") ? -1 : 1,
		}));
		rows = [...rows].sort((a, b) => {
			for (const k of keys) {
				// A null stays last in both directions.
				const nulls =
					Number(schema.key(k.name, a[k.name]) === null) -
					Number(schema.key(k.name, b[k.name]) === null);
				if (nulls !== 0) return nulls;
				const d = schema.compare(k.name, a[k.name], b[k.name]);
				if (d !== 0) return d * k.sign;
			}
			return 0;
		});
	}
	const total = rows.length;
	if (q.offset || q.limit !== undefined) {
		rows = rows.slice(q.offset ?? 0, q.limit === undefined ? undefined : (q.offset ?? 0) + q.limit);
	}
	const cols = q.columns;
	if (!aggregating && cols) {
		rows = rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])));
	}
	return { rows, total };
}

const isRange = (c: Condition): c is Range =>
	c !== null && typeof c === "object" && !Array.isArray(c);

/**
 * The conditions that both a and b state. A column that both name gets the common part.
 * When no value can meet both, the condition of the column is an empty list.
 */
export function andWhere(a: Where | undefined, b: Where | undefined): Where {
	const out: Where = { ...a };
	for (const [name, cond] of Object.entries(b ?? {})) {
		const have = out[name];
		out[name] = have === undefined ? cond : andCondition(name, have, cond);
	}
	return out;
}

const schema = new Schema([]);
const listOf = (c: Condition): Scalar[] => (Array.isArray(c) ? c : [c as Scalar]);
const one = (v: Scalar[]): Condition => (v.length === 1 ? (v[0] as Scalar) : v);

function andCondition(name: string, a: Condition, b: Condition): Condition {
	if (isRange(a) && isRange(b)) {
		const r: Range = {};
		const gte = [a.gte, b.gte].filter((v): v is Scalar => v !== undefined && v !== null);
		const lt = [a.lt, b.lt].filter((v): v is Scalar => v !== undefined && v !== null);
		if (gte.length) r.gte = gte.reduce((x, y) => (schema.compare(name, x, y) >= 0 ? x : y));
		if (lt.length) r.lt = lt.reduce((x, y) => (schema.compare(name, x, y) <= 0 ? x : y));
		return r;
	}
	if (isRange(a) || isRange(b)) {
		const [range, other] = isRange(a) ? [a, b] : [b, a];
		return one(listOf(other).filter((v) => schema.meets(name, v, range)));
	}
	return one(listOf(a).filter((x) => listOf(b).some((y) => x === y)));
}
