import { toCsv } from "../data/csv";
import { DataRegistry } from "../data/registry";
import { messageOf, resolveSource, TElement } from "./base";

const STYLE = `
:host { display: inline-flex; align-items: center; gap: 10px; }
[part="content"] { display: inline-flex; align-items: center; gap: 10px; }
[part="result"] { font-size: 13px; color: var(--t-muted-foreground); }
[part="result"][role="alert"] { color: var(--t-fail); }
`;

/**
 * A button. Attributes: action (refresh, download, call), data, format (csv or parquet),
 * connection, operation, input (JSON). The text of the element is the label.
 * refresh asks for a new version of the dataset in data. download saves the rows of data,
 * with the filters of the page. call runs a connector operation.
 */
export class TButton extends TElement {
	static observedAttributes = ["action", "data", "format", "connection", "operation", "input"];

	#button!: HTMLButtonElement;
	#result!: HTMLElement;

	constructor() {
		super(STYLE);
		this.#button = document.createElement("button");
		this.#button.type = "button";
		this.#button.setAttribute("part", "button");
		this.#button.append(document.createElement("slot"));
		this.#result = document.createElement("span");
		this.#result.setAttribute("part", "result");
		this.#result.setAttribute("aria-live", "polite");
		this.content.append(this.#button, this.#result);
		this.#button.addEventListener("click", () => void this.run());
	}

	protected async load(): Promise<void> {
		this.show("ready");
	}

	/** Does the action. A click does this. */
	async run(): Promise<void> {
		this.#button.disabled = true;
		this.#say("", false);
		try {
			switch (this.getAttribute("action")) {
				case "refresh":
					await this.#refresh();
					this.#say("Refreshed", false);
					break;
				case "download":
					await this.#download();
					break;
				case "call":
					await this.#call();
					this.#say("Done", false);
					break;
				default:
					throw new Error("Set the action attribute to refresh, download or call");
			}
			this.dispatchEvent(new Event("done"));
		} catch (err) {
			this.#say(messageOf(err), true);
			this.dispatchEvent(new Event("fail"));
		} finally {
			this.#button.disabled = false;
		}
	}

	#say(message: string, error: boolean): void {
		this.#result.textContent = message;
		this.#result.setAttribute("role", error ? "alert" : "status");
	}

	#name(): string {
		const name = this.getAttribute("data");
		if (!name) throw new Error("Set the data attribute to the name of a dataset");
		return name;
	}

	async #refresh(): Promise<void> {
		const name = this.#name();
		const named = this.getRootNode() as Document | ShadowRoot;
		const el = named.querySelector?.(`t-dataset[name="${name}"]`) as {
			refresh?: () => Promise<void>;
		} | null;
		if (el?.refresh) return el.refresh();
		const data = await window.trebi?.use("data");
		const v = data ? await data.refresh(name) : null;
		DataRegistry.of(this.ownerDocument).store(name).invalidate(v?.version);
	}

	async #download(): Promise<void> {
		const name = this.#name();
		const format = this.getAttribute("format") ?? "csv";
		const downloads = await window.trebi?.use("downloads");
		if (!downloads) throw new Error("This page cannot save files");
		const source = resolveSource(this, name);
		if (format === "csv") {
			const rs = await source.query();
			await downloads.save(`${name}.csv`, toCsv(rs.rows, rs.columns), "text/csv");
		} else if (format === "parquet") {
			const store = DataRegistry.of(this.ownerDocument).store(name);
			const idx = await store.index();
			const file = idx.files[0];
			if (!file || idx.files.length !== 1) {
				throw new Error(`This dataset has ${idx.files.length} files. Download CSV instead.`);
			}
			const res = await fetch(new URL(`data/${name}/${file.path}`, this.ownerDocument.baseURI));
			if (!res.ok) throw new Error(res.statusText || `HTTP ${res.status}`);
			await downloads.save(
				`${name}.parquet`,
				await res.arrayBuffer(),
				"application/vnd.apache.parquet",
			);
		} else {
			throw new Error("The format is csv or parquet");
		}
		this.#say("Saved", false);
	}

	async #call(): Promise<void> {
		const connection = this.getAttribute("connection");
		const operation = this.getAttribute("operation");
		if (!connection || !operation) throw new Error("Set the connection and operation attributes");
		const raw = this.getAttribute("input");
		let input: Record<string, unknown> | undefined;
		if (raw) {
			try {
				input = JSON.parse(raw) as Record<string, unknown>;
			} catch (err) {
				throw new Error(`The input attribute is not valid JSON: ${(err as Error).message}`);
			}
		}
		const connectors = await window.trebi?.use("connectors");
		if (!connectors) throw new Error("This page cannot call connectors");
		await connectors.call(connection, operation, input);
	}
}
