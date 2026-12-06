import { Bridge, BridgeError } from "./bridge";
import {
	BridgeAsk,
	BridgeConnectors,
	BridgeData,
	BridgeDb,
	BridgeDownloads,
	type Capabilities,
	type DataReader,
} from "./capabilities";
import { type CapabilityName, PROTOCOL, type ThemeEvent } from "./protocol";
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

/** Sets window.trebi once. A second load of the script keeps the first runtime. */
export function install(win: Window = window, opts: TrebiOptions = {}): Trebi {
	if (win.trebi) return win.trebi;
	installDefaults(win.document);
	const bridge = new Bridge(win as unknown as ConstructorParameters<typeof Bridge>[0]);
	const trebi = new TrebiRuntime(bridge, { data: contentData, ...opts });
	win.trebi = trebi;
	// Start the handshake now, so the theme arrives before the first paint of most pages.
	bridge.connect().catch(() => {});
	return trebi;
}

if (typeof window !== "undefined") install();
