import type { DataReader } from "../runtime/capabilities";
import { DatasetStore } from "./store";
import type { DatasetIndex, Reader, RowSet, RowsQuery } from "./types";

/** Loads hyparquet on the first read, so that the page loads it only when it reads data. */
class LazyReader implements Reader {
	#inner: Promise<Reader> | null = null;

	constructor(private readonly base: URL) {}

	#load(): Promise<Reader> {
		this.#inner ??= import("./hyparquet").then((m) => new m.HyparquetReader(this.base));
		return this.#inner;
	}

	async index(ds: string): Promise<DatasetIndex> {
		return (await this.#load()).index(ds);
	}

	async read(ds: string, q?: RowsQuery): Promise<RowSet> {
		return (await this.#load()).read(ds, q);
	}

	forget(ds: string): void {
		void this.#load().then((r) => r.forget?.(ds));
	}
}

const registries = new WeakMap<Document, DataRegistry>();

/** The datasets of one page. The elements and the data capability share its stores. */
export class DataRegistry {
	readonly #stores = new Map<string, DatasetStore>();
	readonly #doc: Document;
	#off: (() => void) | null = null;

	constructor(
		doc: Document,
		readonly reader: Reader = new LazyReader(new URL("data/", doc.baseURI)),
	) {
		this.#doc = doc;
	}

	/** The registry of a document. The first call makes it. */
	static of(doc: Document = document): DataRegistry {
		let r = registries.get(doc);
		if (!r) {
			r = new DataRegistry(doc);
			registries.set(doc, r);
		}
		r.#listen();
		return r;
	}

	/** Replaces the registry of a document, for example with a reader of a test. */
	static install(doc: Document, reader?: Reader): DataRegistry {
		const old = registries.get(doc);
		if (old) old.#off?.();
		const r = new DataRegistry(doc, reader);
		registries.set(doc, r);
		return r;
	}

	// A data.changed event of the host drops the store of the dataset.
	#listen(): void {
		if (this.#off) return;
		this.#off =
			this.#doc.defaultView?.trebi?.onDatasetChanged?.((e) =>
				this.invalidate(e.dataset, e.version),
			) ?? null;
	}

	/** The store of a dataset. `src` is its path when it is not data/<name>. The first call decides. */
	store(name: string, src?: string): DatasetStore {
		let s = this.#stores.get(name);
		if (!s) {
			const path = src?.replace(/\/+$/, "");
			if (path && path !== `data/${name}`) {
				const cut = path.lastIndexOf("/") + 1;
				const base = new URL(path.slice(0, cut), this.#doc.baseURI);
				s = new DatasetStore(name, new LazyReader(base), path.slice(cut));
			} else {
				s = new DatasetStore(name, this.reader);
			}
			this.#stores.set(name, s);
		}
		return s;
	}

	invalidate(dataset: string, version?: number): void {
		this.reader.forget?.(dataset);
		this.#stores.get(dataset)?.invalidate(version);
	}

	/** The reads of the data capability. They go to the same reader as the elements. */
	get data(): DataReader {
		return {
			index: (ds) => this.reader.index(ds),
			rows: (ds, q) => this.reader.read(ds, q as RowsQuery | undefined),
		};
	}
}
