import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Bridge, BridgeError, type BridgeWindow } from "../../src/runtime/bridge";
import { PROTOCOL, type ReadyFrame } from "../../src/runtime/protocol";
import { TrebiRuntime } from "../../src/runtime/trebi";

class FakeHost {
	frames: Record<string, unknown>[] = [];
	postMessage(message: unknown) {
		this.frames.push(message as Record<string, unknown>);
	}
	ofType(type: string) {
		return this.frames.filter((f) => f.type === type);
	}
}

class FakeWindow implements BridgeWindow {
	parent: FakeHost = new FakeHost();
	readonly other = new FakeHost();
	#listeners = new Set<(e: MessageEvent) => void>();
	addEventListener(_type: "message", fn: (e: MessageEvent) => void) {
		this.#listeners.add(fn);
	}
	removeEventListener(_type: "message", fn: (e: MessageEvent) => void) {
		this.#listeners.delete(fn);
	}
	get listeners() {
		return this.#listeners.size;
	}
	/** Delivers a message as if `source` posted it. */
	deliver(data: unknown, source: unknown = this.parent) {
		for (const fn of this.#listeners) fn({ data, source } as MessageEvent);
	}
}

const ready = (capabilities: ReadyFrame["capabilities"]): ReadyFrame => ({
	v: PROTOCOL,
	type: "ready",
	artifact: { id: "art_1", version: 1, title: "T", type: "app" },
	capabilities,
	viewer: { kind: "owner", id: "owner" },
});

const response = (id: string, result: unknown) => ({ v: PROTOCOL, type: "response", id, result });

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
});

describe("Bridge", () => {
	it("sends hello again until the host answers ready", async () => {
		const win = new FakeWindow();
		const bridge = new Bridge(win, { helloEveryMs: 100 });
		const p = bridge.connect();
		await vi.advanceTimersByTimeAsync(250);
		expect(win.parent.ofType("hello").length).toBe(3);
		win.deliver(ready(["db"]));
		await expect(p).resolves.toMatchObject({ type: "ready" });
		await vi.advanceTimersByTimeAsync(500);
		expect(win.parent.ofType("hello").length).toBe(3);
	});

	it("fails with no_host when no ready comes", async () => {
		const win = new FakeWindow();
		const bridge = new Bridge(win);
		const p = bridge.connect(1000);
		const caught = p.catch((e: unknown) => e);
		await vi.advanceTimersByTimeAsync(1000);
		const err = await caught;
		expect(err).toBeInstanceOf(BridgeError);
		expect((err as BridgeError).code).toBe("no_host");
	});

	it("fails with no_host at once when the page is the top window", async () => {
		const win = new FakeWindow();
		win.parent = win as unknown as FakeHost;
		await expect(new Bridge(win).connect()).rejects.toMatchObject({ code: "no_host" });
	});

	it("ignores a reply whose source is not window.parent", async () => {
		const win = new FakeWindow();
		const bridge = new Bridge(win);
		const p = bridge.connect(1000);
		const caught = p.catch((e: unknown) => e);
		win.deliver(ready(["db"]), win.other);
		await vi.advanceTimersByTimeAsync(1000);
		expect(((await caught) as BridgeError).code).toBe("no_host");
		expect(bridge.ready).toBeNull();
	});

	it("ignores a frame of another protocol version", async () => {
		const win = new FakeWindow();
		const bridge = new Bridge(win);
		const p = bridge.connect(500);
		const caught = p.catch((e: unknown) => e);
		win.deliver({ ...ready(["db"]), v: "trebi-artifact/2" });
		await vi.advanceTimersByTimeAsync(500);
		expect(((await caught) as BridgeError).code).toBe("no_host");
	});

	it("answers a request with the result of the matching response", async () => {
		const win = new FakeWindow();
		const bridge = new Bridge(win);
		win.deliver(ready(["db"]));
		const p = bridge.request({
			capability: "db",
			method: "get",
			args: { collection: "n", key: "k" },
		});
		await vi.advanceTimersByTimeAsync(0);
		const [req] = win.parent.ofType("request");
		expect(req).toMatchObject({
			capability: "db",
			method: "get",
			args: { collection: "n", key: "k" },
		});
		win.deliver(response("other", { record: 1 }));
		win.deliver(response(req?.id as string, { record: null }));
		await expect(p).resolves.toEqual({ record: null });
	});

	it("rejects with the code of an error frame", async () => {
		const win = new FakeWindow();
		const bridge = new Bridge(win);
		win.deliver(ready(["ask"]));
		const p = bridge.request({ capability: "ask", method: "ask", args: { prompt: "x" } });
		const caught = p.catch((e: unknown) => e);
		await vi.advanceTimersByTimeAsync(0);
		const [req] = win.parent.ofType("request");
		win.deliver({
			v: PROTOCOL,
			type: "error",
			id: req?.id,
			error: { code: "rate_limited", message: "slow down", details: { retry_after_ms: 5 } },
		});
		const err = (await caught) as BridgeError;
		expect(err).toBeInstanceOf(BridgeError);
		expect(err.code).toBe("rate_limited");
		expect(err.message).toBe("slow down");
		expect(err.details).toEqual({ retry_after_ms: 5 });
	});

	it("sends cancel and fails with timeout when a request takes too long", async () => {
		const win = new FakeWindow();
		const bridge = new Bridge(win);
		win.deliver(ready(["ask"]));
		const p = bridge.request(
			{ capability: "ask", method: "ask", args: { prompt: "x" } },
			{ timeoutMs: 100 },
		);
		const caught = p.catch((e: unknown) => e);
		await vi.advanceTimersByTimeAsync(100);
		expect(((await caught) as BridgeError).code).toBe("timeout");
		const [req] = win.parent.ofType("request");
		expect(win.parent.ofType("cancel")).toEqual([{ v: PROTOCOL, type: "cancel", id: req?.id }]);
	});

	it("sends cancel when the signal aborts", async () => {
		const win = new FakeWindow();
		const bridge = new Bridge(win);
		win.deliver(ready(["ask"]));
		const ctl = new AbortController();
		const p = bridge.request(
			{ capability: "ask", method: "ask", args: { prompt: "x" } },
			{ signal: ctl.signal },
		);
		const caught = p.catch((e: unknown) => e);
		await vi.advanceTimersByTimeAsync(0);
		ctl.abort();
		expect(((await caught) as DOMException).name).toBe("AbortError");
		expect(win.parent.ofType("cancel").length).toBe(1);
	});

	it("passes each event to its listeners and keeps the newest one", async () => {
		const win = new FakeWindow();
		const bridge = new Bridge(win);
		const seen: unknown[] = [];
		const off = bridge.on("theme", (t) => seen.push(t));
		const frame = (mode: string) => ({
			v: PROTOCOL,
			type: "event",
			name: "theme",
			data: { mode },
		});
		win.deliver(frame("dark"));
		win.deliver({ v: PROTOCOL, type: "event", name: "unknown.event", data: 1 });
		off();
		win.deliver(frame("light"));
		expect(seen).toEqual([{ mode: "dark" }]);
		expect(bridge.last("theme")).toEqual({ mode: "light" });
	});

	it("posts a page event to the host", () => {
		const win = new FakeWindow();
		new Bridge(win).emit("page.error", { message: "boom" });
		expect(win.parent.ofType("event")).toEqual([
			{ v: PROTOCOL, type: "event", name: "page.error", data: { message: "boom" } },
		]);
	});

	it("stops listening on close and fails the open requests", async () => {
		const win = new FakeWindow();
		const bridge = new Bridge(win);
		win.deliver(ready(["db"]));
		const p = bridge.request({ capability: "db", method: "list", args: { collection: "n" } });
		const caught = p.catch((e: unknown) => e);
		await vi.advanceTimersByTimeAsync(0);
		bridge.close();
		expect(((await caught) as BridgeError).code).toBe("no_host");
		expect(win.listeners).toBe(0);
	});
});

describe("Trebi.use", () => {
	it("returns null for a capability that ready does not list", async () => {
		const win = new FakeWindow();
		const trebi = new TrebiRuntime(new Bridge(win));
		win.deliver(ready(["db"]));
		expect(await trebi.use("ask")).toBeNull();
		expect(await trebi.use("downloads")).toBeNull();
		expect(await trebi.use("db")).not.toBeNull();
	});

	it("returns the same object for a second use", async () => {
		const win = new FakeWindow();
		const trebi = new TrebiRuntime(new Bridge(win));
		win.deliver(ready(["db"]));
		expect(await trebi.use("db")).toBe(await trebi.use("db"));
	});

	it("returns null with no host, and the reader of data when one is set", async () => {
		const win = new FakeWindow();
		win.parent = win as unknown as FakeHost;
		const reader = { index: async () => 1, rows: async () => 2 };
		const bare = new TrebiRuntime(new Bridge(win));
		expect(await bare.use("data")).toBeNull();
		expect(await bare.use("db")).toBeNull();
		const withData = new TrebiRuntime(new Bridge(win), { data: reader });
		expect(await withData.use("db")).toBeNull();
		const data = await withData.use("data");
		expect(await data?.index("deals")).toBe(1);
		await expect(data?.list()).rejects.toMatchObject({ code: "no_host" });
	});

	it("maps a db call to a request and unwraps the record", async () => {
		const win = new FakeWindow();
		const trebi = new TrebiRuntime(new Bridge(win));
		win.deliver(ready(["db"]));
		const db = await trebi.use("db");
		const p = db?.get("notes", "k1");
		await vi.advanceTimersByTimeAsync(0);
		const [req] = win.parent.ofType("request");
		expect(req).toMatchObject({
			capability: "db",
			method: "get",
			args: { collection: "notes", key: "k1" },
		});
		win.deliver(response(req?.id as string, { record: null }));
		expect(await p).toBeNull();
	});

	it("reports the newest theme", async () => {
		const win = new FakeWindow();
		const trebi = new TrebiRuntime(new Bridge(win));
		expect(trebi.theme()).toBeNull();
		win.deliver({ v: PROTOCOL, type: "event", name: "theme", data: { mode: "light" } });
		expect(trebi.theme()).toEqual({ mode: "light" });
	});
});
