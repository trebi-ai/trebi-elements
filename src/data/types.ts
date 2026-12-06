// The shapes of the dataset reader. They follow the dataset contract of trebi.

export type Scalar = string | number | boolean | null;
export type Row = Record<string, Scalar>;
export type Column = { name: string; type: string };

export type AggregateFn = "sum" | "count" | "avg" | "min" | "max" | "distinct";
export type Aggregate = { fn: AggregateFn; column?: string; as?: string };

export type RowsQuery = {
	where?: Record<string, Scalar | Scalar[] | { gte?: Scalar; lt?: Scalar }>;
	columns?: string[];
	orderBy?: string[];
	groupBy?: string[];
	aggregates?: Aggregate[];
	limit?: number;
	offset?: number;
};

export type RowSet = {
	columns: Column[];
	rows: Row[];
	total?: number;
	version: number;
	asOf: string;
};
