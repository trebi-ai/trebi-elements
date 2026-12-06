import { userEvent } from "@vitest/browser/context";
import { afterEach, beforeEach, describe, expect, inject, it } from "vitest";
import plan from "../../examples/canvas/plan.json";
import type { CanvasDoc } from "../../src/canvas/camera";
import { CanvasViewer } from "../../src/canvas/canvas";
import { forwardEscape } from "../../src/canvas/escape";
import { PROTOCOL } from "../../src/runtime/protocol";
import { installDefaults } from "../../src/runtime/theme";
import { FakeHost } from "../helpers/host";
import { until, wait } from "../helpers/page";

const origin = inject("packServer");
const sample = plan as CanvasDoc;

/** Registers a canvas on the stand-in daemon: canvas.json and one small page for each board. */
async function register(doc: CanvasDoc, html = "<p>index</p>", frames = false): Promise<string> {
	const id = `cv${Math.random().toString(36).slice(2, 8)}`;
	const files: Record<string, string> = { "canvas.json": JSON.stringify(doc) };
	for (const p of Object.keys(doc.boards)) files[p] = `<!doctype html><body><h1>${p}</h1></body>`;
	const res = await fetch(`${origin}/__pages/${id}`, {
		method: "POST",
		body: JSON.stringify({ html, files, frames }),
	});
	expect(res.status, await res.clone().text()).toBe(200);
	return id;
}

const pageLog = async (id: string): Promise<string[]> =>
	(await fetch(`${origin}/__pagelog?id=${id}`)).json();

/** Waits until the stand-in daemon got a request for the page file. */
async function requested(id: string, file: string, ms = 10_000): Promise<void> {
	const end = Date.now() + ms;
	while (!(await pageLog(id)).includes(file)) {
		if (Date.now() > end) throw new Error(`no request for ${file}`);
		await wait(50);
	}
}

const hosts: HTMLElement[] = [];
const viewers: CanvasViewer[] = [];

beforeEach(() => installDefaults());
afterEach(() => {
	for (const v of viewers.splice(0)) v.destroy();
	for (const h of hosts.splice(0)) h.remove();
});

async function open(
	doc: CanvasDoc,
	host?: FakeHost,
	{ hidden = false, ...opts }: { maxFrames?: number; hidden?: boolean } = {},
) {
	const id = await register(doc);
	const el = document.createElement("div");
	el.style.cssText = `width: 1000px; height: 700px;${hidden ? " display: none;" : ""}`;
	document.body.append(el);
	hosts.push(el);
	const viewer = new CanvasViewer(el, {
		base: new URL(`${origin}/a/${id}/`),
		host: host?.runtime ?? null,
		...opts,
	});
	viewers.push(viewer);
	await viewer.load();
	const root = el.shadowRoot as ShadowRoot;
	return {
		id,
		el,
		viewer,
		root,
		vp: root.querySelector(".vp") as HTMLElement,
		readout: () => root.querySelector("output")?.textContent,
		board: (p: string) => root.querySelector(`[data-board="${p}"]`) as HTMLElement,
	};
}

const inside = (r: DOMRect, outer: DOMRect) =>
	r.left >= outer.left - 0.5 &&
	r.top >= outer.top - 0.5 &&
	r.right <= outer.right + 0.5 &&
	r.bottom <= outer.bottom + 0.5;

const meets = (a: DOMRect, b: DOMRect) =>
	a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Two frames: the frame of the ResizeObserver, then one more. */
const frames2 = () =>
	new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

describe("canvas viewer", () => {
	it("fit shows all boards and the readout", async () => {
		const c = await open(sample);
		expect(c.viewer.state).toBe("ready");
		const boards = [...c.root.querySelectorAll<HTMLElement>("[data-board]")];
		expect(boards.map((b) => b.dataset.board)).toEqual(sample.order);
		const outer = c.el.getBoundingClientRect();
		for (const b of boards) expect(inside(b.getBoundingClientRect(), outer)).toBe(true);
		expect(c.readout()).toBe(`${Math.round(c.viewer.camera.zoom * 100)}%`);
		expect(c.root.querySelectorAll(".nt.t1")).toHaveLength(5);
		for (const t of c.root.querySelectorAll<HTMLElement>(".nt.t1")) {
			expect(t.offsetHeight, `one line: ${t.textContent}`).toBeLessThan(t.offsetWidth);
		}
		expect(c.board("Architecture.dc.html").textContent).toContain("Structure");
	});

	it("wheel zooms around the pointer and the readout changes", async () => {
		const c = await open(sample);
		const before = c.viewer.camera;
		const label = c.readout();
		const r = c.vp.getBoundingClientRect();
		const at = { x: 300, y: 200 };
		const world = { x: (at.x - before.x) / before.zoom, y: (at.y - before.y) / before.zoom };
		c.vp.dispatchEvent(
			new WheelEvent("wheel", {
				deltaY: -300,
				clientX: r.left + at.x,
				clientY: r.top + at.y,
				bubbles: true,
				cancelable: true,
			}),
		);
		const after = c.viewer.camera;
		expect(after.zoom).toBeGreaterThan(before.zoom);
		expect(world.x * after.zoom + after.x).toBeCloseTo(at.x, 3);
		expect(world.y * after.zoom + after.y).toBeCloseTo(at.y, 3);
		expect(c.readout()).not.toBe(label);
	});

	it("double-click posts canvas.open", async () => {
		const host = new FakeHost([]);
		const c = await open(sample, host);
		const shield = c.board("Data.dc.html").querySelector(".sh") as HTMLElement;
		shield.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, composed: true }));
		await until(() => host.sent("event", "canvas.open").length === 1);
		expect(host.sent("event", "canvas.open")[0]).toEqual({
			v: PROTOCOL,
			type: "event",
			name: "canvas.open",
			data: { board: "Data.dc.html" },
		});
	});

	it("mounts no frame for a board out of view", async () => {
		const c = await open(sample);
		// Zoom in on the top left corner of the first board: only that board stays in view.
		const r = c.board("Main.dc.html").getBoundingClientRect();
		const v = c.vp.getBoundingClientRect();
		c.viewer.zoomBy(8, { x: r.left - v.left, y: r.top - v.top });
		await until(() => c.viewer.liveBoards().length > 0);
		await wait(200);
		expect(c.viewer.liveBoards()).toEqual(["Main.dc.html"]);
		expect(c.board("Plan.dc.html").querySelector("iframe")).toBeNull();
		const frame = c.board("Main.dc.html").querySelector("iframe") as HTMLIFrameElement;
		expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
		expect(frame.src).toBe(`${origin}/a/${c.id}/Main.dc.html`);
		await requested(c.id, "Main.dc.html");
		expect(await pageLog(c.id)).not.toContain("Plan.dc.html");
	});

	it("keeps at most the frame limit and no frame for a small board", async () => {
		const c = await open(sample, undefined, { maxFrames: 2 });
		c.viewer.fit();
		// At the fit zoom of the sample, a board is less than 160 px wide.
		expect(c.viewer.liveBoards()).toEqual([]);
		c.viewer.zoomBy(2.5);
		await until(() => c.viewer.liveBoards().length === 2);
		await wait(200);
		expect(c.viewer.liveBoards()).toHaveLength(2);
	});

	it("keyboard zoom and Tab focus", async () => {
		const host = new FakeHost([]);
		const c = await open(sample, host);
		const fit = c.viewer.camera.zoom;
		c.vp.focus();
		await userEvent.keyboard("+");
		expect(c.viewer.camera.zoom).toBeCloseTo(fit * 1.25);
		await userEvent.keyboard("-");
		expect(c.viewer.camera.zoom).toBeCloseTo(fit);
		const x = c.viewer.camera.x;
		await userEvent.keyboard("{ArrowRight}");
		expect(c.viewer.camera.x).toBeCloseTo(x - 80);
		await userEvent.keyboard("!");
		expect(c.viewer.camera.zoom).toBeCloseTo(fit);
		expect(c.viewer.camera.x).toBeCloseTo(x);

		// Tab goes from the canvas to the first board, then to the next one in order.
		c.vp.focus();
		await userEvent.keyboard("{Tab}");
		expect(c.root.activeElement).toBe(c.board("Main.dc.html"));
		await userEvent.keyboard("{Tab}");
		expect(c.root.activeElement).toBe(c.board("Architecture.dc.html"));

		// A focused board out of view comes to the middle.
		c.viewer.zoomBy(4, { x: 0, y: 0 });
		c.board("Plan.dc.html").focus();
		const r = c.board("Plan.dc.html").getBoundingClientRect();
		const v = c.vp.getBoundingClientRect();
		expect(r.left + r.width / 2).toBeCloseTo(v.left + v.width / 2, 0);
		await userEvent.keyboard("{Enter}");
		await until(() => host.sent("event", "canvas.open").length === 1);
		expect(host.sent("event", "canvas.open")[0]?.data).toEqual({ board: "Plan.dc.html" });
	});

	it("hides a board label that meets a row title and shows it again on zoom in", async () => {
		const c = await open(sample);
		expect(c.viewer.camera.zoom).toBeLessThan(0.1);
		const label = (p: string) => c.board(p).querySelector(".lb") as HTMLElement;
		expect(label("Main.dc.html").hidden).toBe(true);
		expect(label("Architecture.dc.html").hidden).toBe(false);
		const titles = [...c.root.querySelectorAll<HTMLElement>(".nt.t1")].map((t) =>
			t.getBoundingClientRect(),
		);
		for (const lb of c.root.querySelectorAll<HTMLElement>(".lb")) {
			if (lb.hidden) continue;
			const r = lb.getBoundingClientRect();
			for (const t of titles) expect(meets(r, t), lb.textContent ?? "").toBe(false);
		}
		const r = c.board("Main.dc.html").getBoundingClientRect();
		const v = c.vp.getBoundingClientRect();
		c.viewer.zoomBy(8, { x: r.left - v.left, y: r.top - v.top });
		expect(label("Main.dc.html").hidden).toBe(false);
	});

	it("keeps the camera when the host is hidden and a board gets the focus", async () => {
		const c = await open(sample);
		c.viewer.panBy(1, 0);
		const before = c.viewer.camera;
		c.el.style.display = "none";
		await wait(100);
		c.el.style.display = "";
		c.board("Main.dc.html").focus();
		expect(c.viewer.camera).toEqual(before);
		await frames2();
		expect(c.viewer.camera).toEqual(before);
	});

	it("ignores a zero size and fits when a hidden host shows", async () => {
		const c = await open(sample, undefined, { hidden: true });
		expect(c.viewer.state).toBe("ready");
		c.el.style.display = "";
		await frames2();
		await until(() => c.viewer.camera.zoom > 0.05);
		const outer = c.el.getBoundingClientRect();
		for (const b of c.root.querySelectorAll<HTMLElement>("[data-board]"))
			expect(inside(b.getBoundingClientRect(), outer), b.dataset.board).toBe(true);
		const main = c.board("Main.dc.html").querySelector(".lb") as HTMLElement;
		expect(main.hidden).toBe(true);
	});

	it("empty canvas text", async () => {
		const c = await open({ boards: {}, notes: { n: { x: 0, y: 0, text: "Later" } } });
		expect(c.viewer.state).toBe("empty");
		expect(c.root.querySelector(".st")?.textContent).toBe(
			"This canvas has no artboards. Ask the owner to add one.",
		);
	});

	it("shows the text of the daemon when canvas.json does not load", async () => {
		const el = document.createElement("div");
		document.body.append(el);
		hosts.push(el);
		const viewer = new CanvasViewer(el, { base: new URL(`${origin}/a/missing/`) });
		viewers.push(viewer);
		await viewer.load();
		expect(viewer.state).toBe("error");
		expect(el.shadowRoot?.querySelector("[role=alert]")?.textContent).toContain("canvas.json");
	});
});

// The page canvas.html, as the daemon serves it, in a sandbox frame. The test window is the host.
describe("canvas.html in a sandbox frame", () => {
	const frames: HTMLIFrameElement[] = [];
	const stops: (() => void)[] = [];

	afterEach(() => {
		for (const f of frames.splice(0)) f.remove();
		for (const s of stops.splice(0)) s();
	});

	it("shows the boards in frames and posts canvas.open on a double-click", async () => {
		const shell = await (await fetch(`${origin}/_t/elements@1/canvas.html`)).text();
		const doc: CanvasDoc = {
			title: "One board",
			boards: { "boards/one.html": { x: 0, y: 0, w: 1440, h: 900, title: "One" } },
		};
		const id = await register(doc, shell, true);
		const frame = document.createElement("iframe");
		frame.setAttribute("sandbox", "allow-scripts");
		frame.style.cssText = "width: 800px; height: 600px; border: 0";
		frames.push(frame);
		const seen: Record<string, unknown>[] = [];
		const onMessage = (e: MessageEvent) => {
			const m = e.data;
			if (e.source !== frame.contentWindow || m?.v !== PROTOCOL) return;
			seen.push(m);
			if (m.type === "hello") {
				frame.contentWindow?.postMessage(
					{
						v: PROTOCOL,
						type: "ready",
						artifact: { id, version: 1, title: "One board", type: "canvas" },
						capabilities: [],
						viewer: { kind: "owner", id: "owner" },
					},
					"*",
				);
			}
		};
		window.addEventListener("message", onMessage);
		stops.push(() => window.removeEventListener("message", onMessage));
		frame.src = `${origin}/a/${id}/`;
		document.body.append(frame);

		await requested(id, "boards/one.html");
		expect(await pageLog(id)).toContain("canvas.json");
		await userEvent.dblClick(frame);
		const open = await until(
			() => seen.find((m) => m.type === "event" && m.name === "canvas.open"),
			10_000,
		);
		expect(open.data).toEqual({ board: "boards/one.html" });
		expect(seen.some((m) => m.type === "event" && m.name === "page.error")).toBe(false);
	});
});

// board.js in a board page: an Escape that the page does not handle closes the board in the host.
describe("forwardEscape", () => {
	const frames: HTMLIFrameElement[] = [];
	const stops: (() => void)[] = [];

	afterEach(() => {
		for (const f of frames.splice(0)) f.remove();
		for (const s of stops.splice(0)) s();
	});

	async function board(script = ""): Promise<{ frame: HTMLIFrameElement; seen: unknown[] }> {
		const html = `<!doctype html><html><head><script type="module" src="/_t/elements@1/board.js"></script><script>${script}</script></head><body><h1>Board</h1><script type="module">parent.postMessage("loaded", "*")</script></body></html>`;
		const id = await register({ boards: {} }, html);
		const frame = document.createElement("iframe");
		frame.setAttribute("sandbox", "allow-scripts");
		frame.style.cssText = "width: 400px; height: 300px; border: 0";
		frames.push(frame);
		const seen: unknown[] = [];
		let loaded = false;
		const onMessage = (e: MessageEvent) => {
			if (e.source !== frame.contentWindow) return;
			if (e.data === "loaded") loaded = true;
			else seen.push(e.data);
		};
		window.addEventListener("message", onMessage);
		stops.push(() => window.removeEventListener("message", onMessage));
		frame.src = `${origin}/a/${id}/`;
		document.body.append(frame);
		// Module scripts run in order, so board.js listens before "loaded" comes.
		await until(() => loaded, 10_000);
		await userEvent.click(frame);
		return { frame, seen };
	}

	it("posts canvas.close on Escape", async () => {
		const { seen } = await board();
		await userEvent.keyboard("{Escape}");
		await until(() => seen.length > 0, 5_000);
		await wait(100);
		expect(seen).toEqual([{ v: PROTOCOL, type: "event", name: "canvas.close" }]);
	});

	it("posts nothing when the page handles Escape", async () => {
		const { seen } = await board(
			`addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); parent.postMessage("handled", "*"); } });`,
		);
		await userEvent.keyboard("{Escape}");
		await until(() => seen.includes("handled"), 5_000);
		await wait(200);
		expect(seen).toEqual(["handled"]);
	});

	it("does nothing in a top window", async () => {
		const posted: unknown[] = [];
		const top = Object.assign(new EventTarget(), {
			setTimeout: window.setTimeout.bind(window),
			postMessage: (m: unknown) => posted.push(m),
		}) as unknown as Window & { parent: Window };
		Object.defineProperty(top, "parent", { value: top });
		const stop = forwardEscape(top);
		stops.push(stop);
		top.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
		await wait(50);
		expect(posted).toEqual([]);
	});
});
