import { DataRegistry } from "../data/registry";
import type { DatasetStore } from "../data/store";
import type { DatasetIndex, RowSet, RowsQuery } from "../data/types";

/**
 * A dataset of the page. It shows nothing. Other elements read it by its name.
 * The attribute src is the path of the dataset. The default is data/<name>.
 */
export class TDataset extends HTMLElement {
	static observedAttributes = ["name", "src"];

	#store: DatasetStore | null = null;

	/** The store that all elements of this dataset share. */
	get store(): DatasetStore {
		const name = this.getAttribute("name");
		if (!name) throw new Error("t-dataset needs the name attribute");
		this.#store ??= DataRegistry.of(this.ownerDocument).store(
			name,
			this.getAttribute("src") ?? undefined,
		);
		return this.#store;
	}

	connectedCallback(): void {
		this.hidden = true;
		if (this.getAttribute("name")) void this.store;
	}

	attributeChangedCallback(): void {
		this.#store = null;
		if (this.isConnected && this.getAttribute("name")) void this.store;
	}

	index(): Promise<DatasetIndex> {
		return this.store.index();
	}

	rows(q?: RowsQuery): Promise<RowSet> {
		return this.store.query(q);
	}

	/**
	 * Asks the host for a new version, when the manifest declares a refresh for this dataset.
	 * The elements read again after it. Without a host, it reads the index again.
	 */
	async refresh(): Promise<void> {
		const data = await window.trebi?.use("data");
		const version = data ? await data.refresh(this.store.name) : null;
		this.store.invalidate(version?.version);
	}
}
