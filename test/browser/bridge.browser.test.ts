import { afterEach, describe, expect, it } from "vitest";
import { Bridge, type BridgeWindow } from "../../src/runtime/bridge";
import { PROTOCOL } from "../../src/runtime/protocol";

// The test window is the host. Each iframe is a page with its own window. The
// Bridge code runs in the realm of the test window, so the host sees the test
// window as source of the page frames. The page side sees the real source.

const frames: HTMLIFrameElement[] = [];
const stops: (() => void)[] = [];

function pageFrame(): HTMLIFrameElement {
	const f = document.createElement("iframe");
	document.body.append(f);
	frames.push(f);
	return f;
}

function listen(fn: (e: MessageEvent) => void) {
	window.addEventListener("message", fn);
	stops.push(() => window.removeEventListener("message", fn));
}

afterEach(() => {
	for (const f of frames.splice(0)) f.remove();
	for (const s of stops.splice(0)) s();
});

describe("Bridge in a browser", () => {
	it("shakes hands and answers a request through postMessage", async () => {
		const page = pageFrame();
		const seen: string[] = [];
		listen((e) => {
			const m = e.data;
			if (m?.v !== PROTOCOL) return;
			seen.push(m.type);
			if (m.type === "hello") {
				page.contentWindow?.postMessage(
					{
						v: PROTOCOL,
						type: "ready",
						artifact: { id: "art_1", version: 1, title: "T", type: "app" },
						capabilities: ["db"],
						viewer: { kind: "owner", id: "owner" },
					},
					"*",
				);
			}
			if (m.type === "request") {
				page.contentWindow?.postMessage(
					{ v: PROTOCOL, type: "response", id: m.id, result: { record: null, echo: m.args } },
					"*",
				);
			}
		});

		const bridge = new Bridge(page.contentWindow as unknown as BridgeWindow, {
			helloEveryMs: 20,
		});
		const ready = await bridge.connect();
		expect(ready.capabilities).toEqual(["db"]);
		const result = await bridge.request<{ echo: unknown }>({
			capability: "db",
			method: "get",
			args: { collection: "notes", key: "k" },
		});
		expect(result.echo).toEqual({ collection: "notes", key: "k" });
		expect(seen.slice(0, 1)).toEqual(["hello"]);
		expect(seen).toContain("request");
		bridge.close();
	});

	it("takes events only from the host window", async () => {
		const page = pageFrame();
		const stranger = pageFrame();
		listen((e) => {
			if (e.data?.v === PROTOCOL && e.data.type === "hello") {
				page.contentWindow?.postMessage(
					{
						v: PROTOCOL,
						type: "ready",
						artifact: { id: "a", version: 1, title: "T", type: "app" },
						capabilities: [],
						viewer: { kind: "owner", id: "owner" },
					},
					"*",
				);
			}
		});
		const bridge = new Bridge(page.contentWindow as unknown as BridgeWindow, { helloEveryMs: 20 });
		const modes: string[] = [];
		bridge.on("theme", (t) => modes.push(t.mode));
		await bridge.connect();

		// A sibling frame posts to the page. Its source is not window.parent.
		const run = stranger.contentWindow as unknown as { eval(code: string): void };
		run.eval(
			`parent.frames[${frames.indexOf(page)}].postMessage({v:"${PROTOCOL}",type:"event",name:"theme",data:{mode:"light"}},"*")`,
		);
		page.contentWindow?.postMessage(
			{ v: PROTOCOL, type: "event", name: "theme", data: { mode: "dark" } },
			"*",
		);
		await new Promise((r) => setTimeout(r, 100));
		expect(modes).toEqual(["dark"]);
		bridge.close();
	});
});
