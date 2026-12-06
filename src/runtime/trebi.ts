import { Bridge, BridgeError } from "./bridge";
import {
	BridgeAsk,
	BridgeAssets,
	BridgeComments,
	BridgeConnectors,
	BridgeData,
	BridgeDb,
	BridgeDownloads,
	BridgeUser,
	type Capabilities,
	type DataReader,
} from "./capabilities";
import {
	type CapabilityName,
	type HostEventData,
	type HostEventName,
	type PageEventData,
	type PageEventName,
	PROTOCOL,
	type ThemeEvent,
} from "./protocol";
import { applyTheme, installDefaults, type ThemeRoot } from "./theme";

export type { Capabilities, CapabilityName, ThemeEvent };
export { Bridge, BridgeError };

export interface Trebi {
	readonly protocol: typeof PROTOCOL;
	/** Returns null when the page did not declare the capability. */
	use<N extends CapabilityName>(name: N): Promise<Capabilities[N] | null>;
	theme(): ThemeEvent | null;
	onTheme(fn: (t: ThemeEvent) => void): () => void;
	/** The host tells the page that a dataset has a new version. */
	onDatasetChanged(fn: (e: { dataset: string; version: number }) => void): () => void;
	/** Listens to any event of the host. It returns a function that stops the listener. */
	on<N extends HostEventName>(name: N, fn: (data: HostEventData[N]) => void): () => void;
	/** Tells the host about the page. A page with no host does nothing. */
	emit<N extends PageEventName>(name: N, data: PageEventData[N]): void;
	/** Tells the host that the page drew its first view. It posts page.ready once. A page with no host does nothing. */
	ready(): void;
}

export interface TrebiOptions {
	/** Reads datasets over HTTP. It also works when the page has no host. */
	data?: DataReader;
	/** The element that gets the theme. The default is the root of the document. */
	root?: ThemeRoot;
}

export class TrebiRuntime implements Trebi {
	readonly protocol = PROTOCOL;
	readonly #bridge: Bridge;
	readonly #caps = new Map<CapabilityName, Capabilities[CapabilityName]>();
	readonly #data?: DataReader;
	#readySent = false;

	constructor(bridge: Bridge, opts: TrebiOptions = {}) {
		this.#bridge = bridge;
		this.#data = opts.data;
		const root = opts.root ?? (typeof document === "undefined" ? null : document.documentElement);
		if (root) bridge.on("theme", (t) => applyTheme(t, root));
	}

	async use<N extends CapabilityName>(name: N): Promise<Capabilities[N] | null> {
		let listed: readonly CapabilityName[] = [];
		try {
			listed = (await this.#bridge.connect()).capabilities;
		} catch (err) {
			// No host: only the reads of data work, over HTTP.
			if (!(err instanceof BridgeError) || err.code !== "no_host") throw err;
			if (name !== "data" || !this.#data) return null;
			listed = ["data"];
		}
		if (!listed.includes(name)) return null;
		let cap = this.#caps.get(name);
		if (!cap) {
			cap = this.#make(name);
			this.#caps.set(name, cap);
		}
		return cap as Capabilities[N];
	}

	theme(): ThemeEvent | null {
		return this.#bridge.last("theme") ?? null;
	}

	onTheme(fn: (t: ThemeEvent) => void): () => void {
		return this.#bridge.on("theme", fn);
	}

	onDatasetChanged(fn: (e: { dataset: string; version: number }) => void): () => void {
		return this.#bridge.on("dataset.changed", fn);
	}

	on<N extends HostEventName>(name: N, fn: (data: HostEventData[N]) => void): () => void {
		return this.#bridge.on(name, fn);
	}

	emit<N extends PageEventName>(name: N, data: PageEventData[N]): void {
		this.#bridge.emit(name, data);
	}

	ready(): void {
		if (this.#readySent) return;
		this.#readySent = true;
		this.#bridge.emit("page.ready", undefined);
	}

	#make<N extends CapabilityName>(name: N): Capabilities[CapabilityName] {
		const b = this.#bridge;
		switch (name) {
			case "data":
				return new BridgeData(b, this.#data);
			case "connectors":
				return new BridgeConnectors(b);
			case "db":
				return new BridgeDb(b);
			case "ask":
				return new BridgeAsk(b);
			case "downloads":
				return new BridgeDownloads(b);
			case "assets":
				return new BridgeAssets(b);
			case "comments":
				return new BridgeComments(b);
			case "user":
				return new BridgeUser(b);
		}
		throw new BridgeError("not_declared", `unknown capability ${name}`);
	}
}

declare global {
	interface Window {
		trebi?: Trebi;
	}
}

// The reader of data is a separate chunk. A page that reads no data does not load it.
const contentData: DataReader = {
	index: async (ds) => (await import("../data/registry")).DataRegistry.of().data.index(ds),
	rows: async (ds, q) => (await import("../data/registry")).DataRegistry.of().data.rows(ds, q),
};

/**
 * Sets window.trebi once. A second load of the script keeps the first runtime. At the load
 * event it posts page.ready, unless <html> has data-trebi-ready="manual": then the page calls
 * ready() itself.
 */
export function install(win: Window = window, opts: TrebiOptions = {}): Trebi {
	if (win.trebi) return win.trebi;
	installDefaults(win.document);
	const bridge = new Bridge(win as unknown as ConstructorParameters<typeof Bridge>[0]);
	const trebi = new TrebiRuntime(bridge, { data: contentData, ...opts });
	win.trebi = trebi;
	// Start the handshake now, so the theme arrives before the first paint of most pages.
	bridge.connect().catch(() => {});
	const auto = () => {
		if (win.document.documentElement.getAttribute("data-trebi-ready") !== "manual") trebi.ready();
	};
	if (win.document.readyState === "complete") auto();
	else win.addEventListener("load", auto, { once: true });
	return trebi;
}

if (typeof window !== "undefined") install();
