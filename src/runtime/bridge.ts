import {
	type CallRequest,
	decode,
	encode,
	encodeCancel,
	encodeEvent,
	encodeHello,
	type HostEventData,
	type HostEventName,
	type PageEventData,
	type PageEventName,
	type ReadyFrame,
} from "./protocol";

/** `no_host` and `timeout` come from the runtime. Any other code comes from the daemon. */
export class BridgeError extends Error {
	readonly code: string;
	readonly details?: Record<string, unknown>;

	constructor(code: string, message: string, details?: Record<string, unknown>) {
		super(message);
		this.name = "BridgeError";
		this.code = code;
		this.details = details;
	}
}

interface Host {
	postMessage(message: unknown, targetOrigin: string, transfer?: Transferable[]): void;
}

/** The part of Window that the bridge uses. */
export interface BridgeWindow {
	parent: Host;
	addEventListener(type: "message", fn: (e: MessageEvent) => void): void;
	removeEventListener(type: "message", fn: (e: MessageEvent) => void): void;
}

export interface BridgeOptions {
	runtime?: string;
	/** How often the page repeats hello until the host answers. */
	helloEveryMs?: number;
}

export interface RequestOptions {
	transfer?: Transferable[];
	/** Without it, a request waits as long as the person needs for a dialog. */
	timeoutMs?: number;
	signal?: AbortSignal;
}

interface Pending {
	resolve(result: unknown): void;
	reject(err: unknown): void;
	done(): void;
}

type Listener = (data: never) => void;

const DEFAULT_RUNTIME = "trebi.js/1";
const CONNECT_TIMEOUT_MS = 3000;

/** The page side of trebi-artifact/1: one handshake, then requests and events. */
export class Bridge {
	readonly #win: BridgeWindow;
	readonly #runtime: string;
	readonly #helloEveryMs: number;
	readonly #pending = new Map<string, Pending>();
	readonly #listeners = new Map<string, Set<Listener>>();
	readonly #last = new Map<string, unknown>();
	#ready: ReadyFrame | null = null;
	#connecting: Promise<ReadyFrame> | null = null;
	#onReady: ((r: ReadyFrame) => void) | null = null;
	#seq = 0;

	constructor(win: BridgeWindow = window as unknown as BridgeWindow, opts: BridgeOptions = {}) {
		this.#win = win;
		this.#runtime = opts.runtime ?? DEFAULT_RUNTIME;
		this.#helloEveryMs = opts.helloEveryMs ?? 250;
		win.addEventListener("message", this.#onMessage);
	}

	/** The ready frame, or null before the handshake ends. */
	get ready(): ReadyFrame | null {
		return this.#ready;
	}

	/** Sends hello until the host answers ready. Fails with no_host when nobody answers. */
	connect(timeoutMs: number = CONNECT_TIMEOUT_MS): Promise<ReadyFrame> {
		if (this.#ready) return Promise.resolve(this.#ready);
		this.#connecting ??= this.#handshake(timeoutMs).finally(() => {
			this.#connecting = null;
		});
		return this.#connecting;
	}

	async request<T>(req: CallRequest, opts: RequestOptions = {}): Promise<T> {
		await this.connect();
		const id = `r${++this.#seq}`;
		return new Promise<T>((resolve, reject) => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const onAbort = () => fail(opts.signal?.reason ?? new DOMException("Aborted", "AbortError"));
			const done = () => {
				clearTimeout(timer);
				opts.signal?.removeEventListener("abort", onAbort);
				this.#pending.delete(id);
			};
			const fail = (err: unknown) => {
				if (!this.#pending.has(id)) return;
				done();
				this.#post(encodeCancel(id));
				reject(err);
			};
			if (opts.signal?.aborted) {
				reject(opts.signal.reason ?? new DOMException("Aborted", "AbortError"));
				return;
			}
			this.#pending.set(id, { resolve: (r) => resolve(r as T), reject, done });
			opts.signal?.addEventListener("abort", onAbort);
			if (opts.timeoutMs !== undefined) {
				timer = setTimeout(
					() => fail(new BridgeError("timeout", `no answer in ${opts.timeoutMs} ms`)),
					opts.timeoutMs,
				);
			}
			this.#post(encode(req, id), opts.transfer);
		});
	}

	/** Listens to an event of the host. It returns a function that stops the listener. */
	on<N extends HostEventName>(name: N, fn: (data: HostEventData[N]) => void): () => void {
		const set = this.#listeners.get(name) ?? new Set<Listener>();
		set.add(fn as Listener);
		this.#listeners.set(name, set);
		return () => set.delete(fn as Listener);
	}

	/** The newest data of an event, or undefined when none came. */
	last<N extends HostEventName>(name: N): HostEventData[N] | undefined {
		return this.#last.get(name) as HostEventData[N] | undefined;
	}

	/** Tells the host about the page. Nobody answers an event. */
	emit<N extends PageEventName>(name: N, data: PageEventData[N]): void {
		if (this.#win.parent === (this.#win as unknown)) return;
		this.#post(encodeEvent(name, data));
	}

	close(): void {
		this.#win.removeEventListener("message", this.#onMessage);
		for (const p of [...this.#pending.values()]) {
			p.done();
			p.reject(new BridgeError("no_host", "the bridge is closed"));
		}
	}

	#handshake(timeoutMs: number): Promise<ReadyFrame> {
		if (this.#win.parent === (this.#win as unknown)) {
			return Promise.reject(new BridgeError("no_host", "the page has no host"));
		}
		return new Promise((resolve, reject) => {
			const hello = () => this.#post(encodeHello(this.#runtime));
			const timer = setInterval(hello, this.#helloEveryMs);
			const giveUp = setTimeout(() => {
				cleanup();
				reject(new BridgeError("no_host", "the host did not answer"));
			}, timeoutMs);
			const cleanup = () => {
				clearInterval(timer);
				clearTimeout(giveUp);
				this.#onReady = null;
			};
			this.#onReady = (r) => {
				cleanup();
				resolve(r);
			};
			hello();
		});
	}

	#post(frame: unknown, transfer?: Transferable[]): void {
		this.#win.parent.postMessage(frame, "*", transfer);
	}

	readonly #onMessage = (e: MessageEvent): void => {
		if (e.source !== (this.#win.parent as unknown)) return;
		const f = decode(e.data);
		if (!f) return;
		switch (f.type) {
			case "ready":
				this.#ready = f;
				this.#onReady?.(f);
				return;
			case "response":
				this.#settle(f.id, (p) => p.resolve(f.result));
				return;
			case "error":
				this.#settle(f.id, (p) =>
					p.reject(new BridgeError(f.error.code, f.error.message, f.error.details)),
				);
				return;
			case "event":
				this.#last.set(f.name, f.data);
				for (const fn of this.#listeners.get(f.name) ?? []) (fn as (d: unknown) => void)(f.data);
				return;
		}
	};

	#settle(id: string, fn: (p: Pending) => void): void {
		const p = this.#pending.get(id);
		if (!p) return;
		p.done();
		fn(p);
	}
}
