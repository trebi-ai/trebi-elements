import type { BridgeWindow } from "../../src/runtime/bridge";
import { Bridge } from "../../src/runtime/bridge";
import { type CapabilityName, PROTOCOL } from "../../src/runtime/protocol";
import { TrebiRuntime } from "../../src/runtime/trebi";

type Frame = Record<string, unknown> & { type: string };
type Answer = (frame: Frame) => { result: unknown } | { error: { code: string; message: string } };

/**
 * A stand-in for the host shell. It owns the window of the page: the bridge talks to it as
 * to a parent frame. It records each frame of the page and answers hello and requests.
 */
export class FakeHost {
	readonly frames: Frame[] = [];
	readonly runtime: TrebiRuntime;
	readonly #listeners = new Set<(e: MessageEvent) => void>();
	readonly #parent = {
		postMessage: (frame: Frame) => {
			this.frames.push(frame);
			queueMicrotask(() => this.#answer(frame));
		},
	};

	constructor(
		private readonly capabilities: CapabilityName[],
		private readonly answer: Answer = () => ({ result: {} }),
	) {
		const win: BridgeWindow = {
			parent: this.#parent,
			addEventListener: (_t, fn) => this.#listeners.add(fn),
			removeEventListener: (_t, fn) => this.#listeners.delete(fn),
		};
		this.runtime = new TrebiRuntime(new Bridge(win, { helloEveryMs: 1000 }));
	}

	/** Makes window.trebi the runtime of this host. */
	install(): void {
		(window as unknown as { trebi: unknown }).trebi = this.runtime;
	}

	/** Sends an event of the host to the page. */
	send(name: string, data?: unknown): void {
		this.#post({ v: PROTOCOL, type: "event", name, data });
	}

	/** The frames of the page of one type, and for an event, one name. */
	sent(type: string, name?: string): Frame[] {
		return this.frames.filter((f) => f.type === type && (name === undefined || f.name === name));
	}

	#post(data: unknown): void {
		for (const fn of this.#listeners) fn({ source: this.#parent, data } as unknown as MessageEvent);
	}

	#answer(frame: Frame): void {
		if (frame.type === "hello") {
			this.#post({
				v: PROTOCOL,
				type: "ready",
				artifact: { id: "art_1", version: 1, title: "Doc", type: "doc" },
				capabilities: this.capabilities,
				viewer: { kind: "owner", id: "owner" },
			});
		} else if (frame.type === "request") {
			this.#post({ v: PROTOCOL, type: "response", id: frame.id, ...this.#reply(frame) });
		}
	}

	#reply(frame: Frame): Record<string, unknown> {
		const r = this.answer(frame);
		return "error" in r ? { type: "error", error: r.error } : { result: r.result };
	}
}
