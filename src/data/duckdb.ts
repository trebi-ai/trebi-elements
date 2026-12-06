import { extensionsUrl, wasmUrl, workerUrl } from "virtual:duckdb-files";
import * as duckdb from "@duckdb/duckdb-wasm";
import { ReadError } from "./errors";
import type { Column, DatasetIndex, Row, RowSet, Scalar } from "./types";

type FetchFn = typeof fetch;

export interface DuckDbOptions {
	fetch?: FetchFn;
	/** The URL of the WASM file. The default is the file of this build. */
	wasm?: string;
	/** The URL of the worker script. The default is the file of this build. */
	worker?: string;
	/** The folder of the Parquet extension. The default is the folder of this build. */
	extensions?: string;
}

const SQL_TYPES: Record<string, string> = {
	string: "VARCHAR",
	int64: "BIGINT",
	float64: "DOUBLE",
	bool: "BOOLEAN",
	date: "DATE",
	timestamp: "TIMESTAMP",
};

const sqlType = (t: string) => SQL_TYPES[t] ?? t.toUpperCase();
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const literal = (text: string) => `'${text.replace(/'/g, "''")}'`;

function columnType(arrow: string): string {
	if (/^(Int|Uint)/.test(arrow)) return "int64";
	if (/^(Float|Decimal)/.test(arrow)) return "float64";
	if (arrow.startsWith("Bool")) return "bool";
	if (arrow.startsWith("Date")) return "date";
	if (arrow.startsWith("Timestamp")) return "timestamp";
	return "string";
}

function value(v: unknown, type: string): Scalar {
	if (v === null || v === undefined) return null;
	if (typeof v === "bigint") return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
	if (type === "date" && (typeof v === "number" || v instanceof Date)) {
		return new Date(v).toISOString().slice(0, 10);
	}
	if (type === "timestamp" && (typeof v === "number" || v instanceof Date)) {
		return new Date(v).toISOString().replace(/\.000Z$/, "Z");
	}
	if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
	return String(v);
}

const loaded = new Map<string, Promise<DuckDbReader>>();

/**
 * Runs SQL over datasets with DuckDB-WASM. It loads on the first query. The page has an
 * opaque origin, so the worker starts from a blob: URL. The data files stay on the server,
 * and DuckDB reads them with range requests.
 */
export class DuckDbReader {
	readonly #db: duckdb.AsyncDuckDB;
	readonly #conn: duckdb.AsyncDuckDBConnection;
	readonly #base: URL;
	readonly #fetch: FetchFn;
	readonly #blob: string;
	readonly #versions = new Map<string, string>();
	#open = true;

	private constructor(
		db: duckdb.AsyncDuckDB,
		conn: duckdb.AsyncDuckDBConnection,
		base: URL,
		fetchFn: FetchFn,
		blob: string,
	) {
		this.#db = db;
		this.#conn = conn;
		this.#base = base;
		this.#fetch = fetchFn;
		this.#blob = blob;
	}

	/** Starts DuckDB for the datasets under base. A second call for the same base shares it. */
	static load(base: URL, opts: DuckDbOptions = {}): Promise<DuckDbReader> {
		const key = base.href;
		let p = loaded.get(key);
		if (!p) {
			p = DuckDbReader.#start(base, opts);
			loaded.set(key, p);
			p.catch(() => loaded.delete(key));
		}
		return p;
	}

	static async #start(base: URL, opts: DuckDbOptions): Promise<DuckDbReader> {
		const fetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
		const wasm = new URL(opts.wasm ?? wasmUrl, import.meta.url).href;
		const worker = new URL(opts.worker ?? workerUrl, import.meta.url).href;
		let blob = "";
		try {
			const res = await fetchFn(worker);
			if (!res.ok) throw new ReadError("sql", res.statusText || `HTTP ${res.status}`, res.status);
			blob = URL.createObjectURL(new Blob([await res.text()], { type: "text/javascript" }));
			const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(blob));
			await db.instantiate(wasm);
			await db.open({
				query: { castBigIntToDouble: true, castDecimalToDouble: true },
				// Set on purpose: with the defaults, DuckDB reads each file in full.
				filesystem: {
					reliableHeadRequests: true,
					allowFullHTTPReads: true,
					forceFullHTTPReads: false,
				},
			});
			const conn = await db.connect();
			// The engine loads Parquet from this folder, not from the internet.
			const repo = new URL(opts.extensions ?? extensionsUrl, import.meta.url).href;
			await conn.query(`SET custom_extension_repository = ${literal(repo)}`);
			return new DuckDbReader(db, conn, base, fetchFn, blob);
		} catch (err) {
			if (blob) URL.revokeObjectURL(blob);
			throw err instanceof ReadError ? err : new ReadError("sql", (err as Error).message);
		}
	}

	/** Runs the SQL. Each dataset in `datasets` is a view with its name. */
	async sql(text: string, datasets: string[]): Promise<RowSet> {
		if (!this.#open) throw new ReadError("sql", "DuckDB is closed");
		let version = 0;
		let asOf = "";
		for (const ds of datasets) {
			const idx = await this.#attach(ds);
			version = Math.max(version, idx.version);
			asOf = idx.as_of;
		}
		try {
			const table = await this.#conn.query(text);
			const fields = table.schema.fields;
			const columns: Column[] = fields.map((f) => ({
				name: f.name,
				type: columnType(String(f.type)),
			}));
			const rows: Row[] = [];
			for (const r of table.toArray()) {
				const o = r.toJSON() as Record<string, unknown>;
				const row: Row = {};
				columns.forEach((c) => {
					row[c.name] = value(o[c.name], c.type);
				});
				rows.push(row);
			}
			return { columns, rows, total: rows.length, version, asOf };
		} catch (err) {
			throw new ReadError("sql", (err as Error).message);
		}
	}

	async #index(ds: string): Promise<DatasetIndex> {
		const res = await this.#fetch(new URL(`${ds}/_dataset.json`, this.#base).href);
		if (!res.ok) {
			let message = res.statusText || `HTTP ${res.status}`;
			try {
				message =
					((await res.json()) as { error?: { message?: string } }).error?.message ?? message;
			} catch {
				// The text of the status stays.
			}
			throw new ReadError("http", message, res.status);
		}
		return (await res.json()) as DatasetIndex;
	}

	// One view for each dataset. The files are HTTP files that DuckDB reads by range.
	async #attach(ds: string): Promise<DatasetIndex> {
		const idx = await this.#index(ds);
		const stamp = `${idx.version}|${idx.files.map((f) => f.path).join(",")}`;
		if (this.#versions.get(ds) === stamp) return idx;
		const names: string[] = [];
		for (const [i, f] of idx.files.entries()) {
			const name = `${ds}/${i}.parquet`;
			await this.#db.registerFileURL(
				name,
				new URL(`${ds}/${f.path}`, this.#base).href,
				duckdb.DuckDBDataProtocol.HTTP,
				true,
			);
			names.push(literal(name));
		}
		const select = names.length
			? `SELECT * FROM read_parquet([${names.join(", ")}])`
			: `SELECT ${idx.schema.map((c) => `CAST(NULL AS ${sqlType(c.type)}) AS ${quote(c.name)}`).join(", ")} WHERE false`;
		try {
			await this.#conn.query(`CREATE OR REPLACE VIEW ${quote(ds)} AS ${select}`);
		} catch (err) {
			throw new ReadError("sql", (err as Error).message);
		}
		this.#versions.set(ds, stamp);
		return idx;
	}

	async close(): Promise<void> {
		if (!this.#open) return;
		this.#open = false;
		for (const [k, p] of loaded) if ((await p.catch(() => null)) === this) loaded.delete(k);
		await this.#conn.close();
		await this.#db.terminate();
		URL.revokeObjectURL(this.#blob);
	}
}
