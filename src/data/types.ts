// The shapes of the dataset reader. They follow the dataset contract of trebi.

export type Scalar = string | number | boolean | null;
export type Row = Record<string, Scalar>;
/** type is string, int64, float64, bool, date, timestamp, or decimal(p,s). */
export type Column = { name: string; type: string };

export type AggregateFn = "sum" | "count" | "avg" | "min" | "max" | "distinct";
export type Aggregate = { fn: AggregateFn; column?: string; as?: string };

export type Range = { gte?: Scalar; lt?: Scalar };
export type Condition = Scalar | Scalar[] | Range;
export type Where = Record<string, Condition>;

export type RowsQuery = {
	where?: Where;
	columns?: string[];
	/** A column name sorts up. A name with a leading "-" sorts down. */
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

/** One data file of an index. Min and max hold the JSON form of each column that has a value. */
export type IndexFile = {
	path: string;
	sha256: string;
	rows: number;
	bytes: number;
	min?: Record<string, Scalar>;
	max?: Record<string, Scalar>;
};

/** The file _dataset.json of one data version. */
export type DatasetIndex = {
	v: 1;
	version: number;
	as_of: string;
	rows: number;
	schema: Column[];
	partition?: string[];
	sort?: string[];
	files: IndexFile[];
	head: Scalar[][];
};

/** A filter that a t-param sets. It narrows every query of the dataset. */
export type Filter = { column: string; value: Condition };

/** Reads the rows of the datasets of one page. */
export interface Reader {
	index(ds: string): Promise<DatasetIndex>;
	read(ds: string, q?: RowsQuery): Promise<RowSet>;
	/** Drops what the reader holds about a dataset, for example its index. */
	forget?(ds: string): void;
}
