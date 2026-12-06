import {
	type AsyncBuffer,
	type FileMetaData,
	type ParquetQueryFilter,
	parquetMetadataAsync,
	parquetReadObjects,
} from "hyparquet";
import { ReadError } from "./errors";
import { pickFiles } from "./prune";
import { applyQuery, columnsOf, outputColumns } from "./query";
import { Schema } from "./schema";
import type { DatasetIndex, IndexFile, Reader, Row, RowSet, RowsQuery, Scalar } from "./types";

type FetchFn = typeof fetch;

export interface HyparquetOptions {
	fetch?: FetchFn;
	/** The first read of a file takes this many bytes from its end. The footer is usually smaller. */
	footerBytes?: number;
	/** The bytes that the reader keeps in memory for the next query. */
	cacheBytes?: number;
}

const DEFAULT_FOOTER = 64 * 1024;
const DEFAULT_CACHE = 64 * 1024 * 1024;
const MICROS = Symbol("micros");
/** The most files that one query reads at the same time. */
const READ_PARALLEL = 4;

/** One file of a query and its row window. */
interface FileRead {
	f: IndexFile;
	from: number;
	to?: number;
}

/** The text of a failed answer. The daemon sends {"error":{"message"}}. */
async function failure(res: Response): Promise<ReadError> {
	let message = res.statusText || `HTTP ${res.status}`;
	try {
		const body = (await res.json()) as { error?: { message?: string } };
		if (body.error?.message) message = body.error.message;
	} catch {
		// The body is not JSON. The status text stays.
	}
	return new ReadError("http", message, res.status);
}

/** The bytes that the reader fetched. It serves a slice from a chunk that holds it. */
class ByteCache {
	readonly #chunks = new Map<
		string,
		{ start: number; end: number; data: Promise<ArrayBuffer> }[]
	>();
	#bytes = 0;

	constructor(private readonly limit: number) {}

	find(url: string, start: number, end: number): Promise<ArrayBuffer> | null {
		for (const c of this.#chunks.get(url) ?? []) {
			if (c.start <= start && end <= c.end) {
				return c.start === start && c.end === end
					? c.data
					: c.data.then((b) => b.slice(start - c.start, end - c.start));
			}
		}
		return null;
	}

	put(url: string, start: number, end: number, data: Promise<ArrayBuffer>): void {
		const list = this.#chunks.get(url) ?? [];
		list.push({ start, end, data });
		this.#chunks.set(url, list);
		this.#bytes += end - start;
		data.catch(() => this.#drop(url, data, end - start));
		// The oldest file goes first when the cache is full.
		for (const key of this.#chunks.keys()) {
			if (this.#bytes <= this.limit || key === url) break;
			for (const c of this.#chunks.get(key) ?? []) this.#bytes -= c.end - c.start;
			this.#chunks.delete(key);
		}
	}

	#drop(url: string, data: Promise<ArrayBuffer>, size: number): void {
		const list = this.#chunks.get(url);
		const i = list?.findIndex((c) => c.data === data) ?? -1;
		if (list && i >= 0) {
			list.splice(i, 1);
			this.#bytes -= size;
		}
	}
}

/** One Parquet file behind HTTP range reads. Its size comes from the index. */
class RangeFile implements AsyncBuffer {
	constructor(
		private readonly url: string,
		readonly byteLength: number,
		private readonly fetchFn: FetchFn,
		private readonly cache: ByteCache,
	) {}

	slice(start: number, end: number = this.byteLength): Promise<ArrayBuffer> {
		const hit = this.cache.find(this.url, start, end);
		if (hit) return hit;
		const data = this.#fetch(start, end);
		this.cache.put(this.url, start, end, data);
		return data;
	}

	async #fetch(start: number, end: number): Promise<ArrayBuffer> {
		const res = await this.fetchFn(this.url, { headers: { Range: `bytes=${start}-${end - 1}` } });
		if (!res.ok) throw await failure(res);
		const body = await res.arrayBuffer();
		// A server that ignores the range sends the whole file.
		if (res.status === 200 && body.byteLength !== end - start) {
			this.cache.put(this.url, 0, body.byteLength, Promise.resolve(body));
			return body.slice(start, end);
		}
		return body;
	}
}

const parsers = {
	// A timestamp has microseconds. A Date has milliseconds. The rest stays in a symbol.
	timestampFromMicroseconds(micros: bigint): Date {
		const d = new Date(Number(micros / 1000n));
		(d as Date & { [MICROS]?: number })[MICROS] = Number(micros % 1000n);
		return d;
	},
};

function timestampText(d: Date): string {
	const iso = d.toISOString();
	const sub = (d as Date & { [MICROS]?: number })[MICROS] ?? 0;
	const fraction = (iso.slice(20, 23) + String(sub).padStart(3, "0")).replace(/0+$/, "");
	return `${iso.slice(0, 19)}${fraction ? `.${fraction}` : ""}Z`;
}

/** Turns a value of hyparquet into the JSON form of the column type. */
function scalar(v: unknown, type: string): Scalar {
	if (v === null || v === undefined) return null;
	if (typeof v === "bigint") return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
	if (v instanceof Date) {
		if (Number.isNaN(v.getTime())) return null;
		return type === "date" ? v.toISOString().slice(0, 10) : timestampText(v);
	}
	if (type.startsWith("decimal") && typeof v === "number") {
		return v.toFixed(Number(/,\s*(\d+)\)/.exec(type)?.[1] ?? 0));
	}
	if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
	return String(v);
}

/** hyparquet compares in the types of the file: Date, number, text. */
function native(v: Scalar, type: string): Scalar | Date {
	if (type === "date" || type === "timestamp") {
		const d = new Date(typeof v === "string" || typeof v === "number" ? v : Number.NaN);
		return d;
	}
	return typeof v === "string" && /^(int64|float64|decimal)/.test(type) ? Number(v) : v;
}

/** A filter that holds every row that meets where. Row groups and pages that fail it are skipped. */
function pushdown(q: RowsQuery, schema: Schema): ParquetQueryFilter | undefined {
	const filter: Record<string, Record<string, unknown>> = {};
	for (const [col, cond] of Object.entries(q.where ?? {})) {
		const type = schema.type(col) ?? "string";
		const time = type === "date" || type === "timestamp";
		const text = type === "string";
		const op: Record<string, unknown> = {};
		if (Array.isArray(cond)) {
			if (cond.some((c) => c === null) || cond.length === 0) continue;
			if (text) op.$in = cond;
			else {
				const keys = cond.map((c) => native(c, type) as number);
				// biome-ignore lint/complexity/useMathMinMax: the keys can be Dates
				op.$gte = keys.reduce((a, b) => (a <= b ? a : b));
				// biome-ignore lint/complexity/useMathMinMax: the keys can be Dates
				op.$lte = keys.reduce((a, b) => (a >= b ? a : b));
			}
		} else if (cond !== null && typeof cond === "object") {
			if (cond.gte != null) op.$gte = native(cond.gte, type);
			// A timestamp keeps milliseconds. The upper bound stays inclusive to hold the rest.
			if (cond.lt != null) op[time || !text ? "$lte" : "$lt"] = native(cond.lt, type);
		} else if (cond !== null) {
			if (text || type === "bool") op.$eq = cond;
			else {
				op.$gte = native(cond, type);
				op.$lte = native(cond, type);
			}
		}
		if (Object.keys(op).length) filter[col] = op;
	}
	return Object.keys(filter).length ? (filter as ParquetQueryFilter) : undefined;
}

/**
 * Reads datasets with HTTP range reads. For each query it prunes the files by the index,
 * the row groups by their statistics and the pages by the page index, and it reads only
 * the columns that the query needs.
 */
export class HyparquetReader implements Reader {
	readonly #base: URL;
	readonly #fetch: FetchFn;
	readonly #footer: number;
	readonly #cache: ByteCache;
	readonly #indexes = new Map<string, Promise<DatasetIndex>>();
	readonly #metadata = new Map<string, Promise<FileMetaData>>();

	constructor(base: URL, opts: HyparquetOptions = {}) {
		this.#base = base;
		this.#fetch = opts.fetch ?? ((input, init) => fetch(input, init));
		this.#footer = opts.footerBytes ?? DEFAULT_FOOTER;
		this.#cache = new ByteCache(opts.cacheBytes ?? DEFAULT_CACHE);
	}

	index(ds: string): Promise<DatasetIndex> {
		let p = this.#indexes.get(ds);
		if (!p) {
			p = this.#loadIndex(ds);
			this.#indexes.set(ds, p);
			p.catch(() => this.#indexes.delete(ds));
		}
		return p;
	}

	forget(ds: string): void {
		this.#indexes.delete(ds);
	}

	async #loadIndex(ds: string): Promise<DatasetIndex> {
		const res = await this.#fetch(new URL(`${ds}/_dataset.json`, this.#base).href);
		if (!res.ok) throw await failure(res);
		let idx: DatasetIndex;
		try {
			idx = (await res.json()) as DatasetIndex;
		} catch (err) {
			throw new ReadError("schema", `The index of ${ds} is not JSON: ${(err as Error).message}`);
		}
		if (idx.v !== 1 || !Array.isArray(idx.schema) || !Array.isArray(idx.files)) {
			throw new ReadError("schema", `The index of ${ds} has an unknown format`);
		}
		return idx;
	}

	async read(ds: string, q: RowsQuery = {}): Promise<RowSet> {
		const idx = await this.index(ds);
		const schema = new Schema(idx.schema);
		this.#check(ds, q, schema);
		const aggregating = !!q.aggregates?.length || !!q.groupBy?.length;
		const ordered = !!q.orderBy?.length;
		const plain = !q.where && !aggregating && !ordered;
		const files = pickFiles(idx, q.where);
		const names = schema.columns.map((c) => c.name);
		const wanted = columnsOf(q, names);
		const filter = pushdown(q, schema);
		const offset = q.offset ?? 0;
		// Without a sort or a group, the first rows that match are enough.
		const enough =
			!aggregating && !ordered && q.limit !== undefined
				? offset + q.limit
				: Number.POSITIVE_INFINITY;

		let rows: Row[] = [];
		let complete = true;
		const where = q.where;
		const keep = (got: Row[]) => (where ? got.filter((r) => schema.matches(r, where)) : got);
		if (plain || enough === Number.POSITIVE_INFINITY) {
			// All planned files are needed, so they read at the same time.
			const parts = await this.#readAll(ds, this.#plan(files, q, plain), schema, wanted, filter);
			rows = parts.flatMap(keep);
		} else {
			// A where with a limit: read in order and stop when enough rows match.
			for (const f of files) {
				if (rows.length >= enough) {
					complete = false;
					break;
				}
				for (const r of keep(await this.#readFile(ds, f, schema, wanted, filter, 0, undefined)))
					rows.push(r);
			}
		}

		const done = plain
			? { rows: q.columns ? project(rows, q.columns) : rows, total: idx.rows }
			: applyQuery(rows, q, schema);
		const out: RowSet = {
			columns: outputColumns(q, schema),
			rows: done.rows,
			version: idx.version,
			asOf: idx.as_of,
		};
		if (complete || plain) out.total = done.total;
		return out;
	}

	/** The files to read and the row window of each. A plain query skips and limits by the row counts of the index. */
	#plan(files: IndexFile[], q: RowsQuery, plain: boolean): FileRead[] {
		if (!plain) return files.map((f) => ({ f, from: 0 }));
		let skip = q.offset ?? 0;
		let left = q.limit ?? Number.POSITIVE_INFINITY;
		const out: FileRead[] = [];
		for (const f of files) {
			if (left <= 0) break;
			if (skip >= f.rows) {
				skip -= f.rows;
				continue;
			}
			const from = skip;
			skip = 0;
			if (q.limit === undefined) {
				out.push({ f, from });
				continue;
			}
			const to = Math.min(f.rows, from + left);
			left -= to - from;
			out.push({ f, from, to });
		}
		return out;
	}

	/** Reads the planned files, at most READ_PARALLEL at a time. The result keeps the plan order. */
	async #readAll(
		ds: string,
		plan: FileRead[],
		schema: Schema,
		columns: string[],
		filter: ParquetQueryFilter | undefined,
	): Promise<Row[][]> {
		const out: Row[][] = new Array(plan.length);
		let next = 0;
		let failed = false;
		const worker = async () => {
			while (next < plan.length && !failed) {
				const i = next++;
				const p = plan[i] as FileRead;
				try {
					out[i] = await this.#readFile(ds, p.f, schema, columns, filter, p.from, p.to);
				} catch (err) {
					failed = true;
					throw err;
				}
			}
		};
		await Promise.all(Array.from({ length: Math.min(READ_PARALLEL, plan.length) }, worker));
		return out;
	}

	#check(ds: string, q: RowsQuery, schema: Schema): void {
		const known = (c: string) => {
			if (!schema.has(c)) throw new ReadError("schema", `The dataset ${ds} has no column ${c}`);
		};
		for (const c of Object.keys(q.where ?? {})) known(c);
		for (const c of q.groupBy ?? []) known(c);
		for (const a of q.aggregates ?? []) if (a.column) known(a.column);
		if (!q.aggregates?.length && !q.groupBy?.length) {
			for (const c of q.columns ?? []) known(c);
			for (const o of q.orderBy ?? []) known(o.replace(/^-/, ""));
		}
	}

	#metadataOf(url: string, file: RangeFile): Promise<FileMetaData> {
		let p = this.#metadata.get(url);
		if (!p) {
			p = parquetMetadataAsync(file, { initialFetchSize: this.#footer });
			this.#metadata.set(url, p);
			p.catch(() => this.#metadata.delete(url));
		}
		return p;
	}

	async #readFile(
		ds: string,
		f: IndexFile,
		schema: Schema,
		columns: string[],
		filter: ParquetQueryFilter | undefined,
		rowStart: number,
		rowEnd: number | undefined,
	): Promise<Row[]> {
		const url = new URL(`${ds}/${f.path}`, this.#base).href;
		const file = new RangeFile(url, f.bytes, this.#fetch, this.#cache);
		let raw: Record<string, unknown>[];
		try {
			const metadata = await this.#metadataOf(url, file);
			raw = await parquetReadObjects({
				file,
				metadata,
				columns,
				filter,
				rowStart: filter ? undefined : rowStart,
				rowEnd: filter ? undefined : rowEnd,
				useOffsetIndex: true,
				usePageIndex: !!filter,
				parsers,
			});
		} catch (err) {
			if (err instanceof ReadError || err instanceof TypeError) throw err;
			throw new ReadError("decode", `Cannot read ${f.path}: ${(err as Error).message}`);
		}
		return raw.map((r) => {
			const row: Row = {};
			for (const c of columns) row[c] = scalar(r[c], schema.type(c) ?? "string");
			return row;
		});
	}
}

function project(rows: Row[], columns: string[]): Row[] {
	return rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[c] ?? null])));
}
