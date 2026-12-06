import { userEvent } from "@vitest/browser/context";
import { afterEach, beforeEach, describe, expect, inject, it } from "vitest";
import plan from "../../examples/canvas/plan.json";
import type { CanvasDoc } from "../../src/canvas/camera";
import { CanvasViewer } from "../../src/canvas/canvas";
import { forwardKeys, forwardLinks } from "../../src/canvas/escape";
import { PROTOCOL } from "../../src/runtime/protocol";
import { installDefaults } from "../../src/runtime/theme";
import { FakeHost } from "../helpers/host";
import { until, wait } from "../helpers/page";

const origin = inject("packServer");
const sample = plan as CanvasDoc;

/** Registers a canvas on the stand-in daemon: canvas.json and one small page for each board. */
async function register(
	doc: CanvasDoc,
	html = "<p>index</p>",
	frames = false,
	extra: Record<string, string> = {},
): Promise<string> {
	const id = `cv${Math.random().toString(36).slice(2, 8)}`;
	const files: Record<string, string> = { "canvas.json": JSON.stringify(doc) };
	for (const p of Object.keys(doc.boards)) files[p] = `<!doctype html><body><h1>${p}</h1></body>`;
	Object.assign(files, extra);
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
		layer: root.querySelector(".pl") as HTMLElement,
		bar: root.querySelector(".pb") as HTMLElement,
		playTitle: () => root.querySelector(".pt")?.textContent,
		count: () => root.querySelector(".pb output")?.textContent,
		playFrame: () => root.querySelector(".ps iframe") as HTMLIFrameElement | null,
		btn: (label: string) =>
			root.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement,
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

	const wheelAt = (c: { vp: HTMLElement }, at: { x: number; y: number }, init: WheelEventInit) => {
		const r = c.vp.getBoundingClientRect();
		c.vp.dispatchEvent(
			new WheelEvent("wheel", {
				clientX: r.left + at.x,
				clientY: r.top + at.y,
				bubbles: true,
				cancelable: true,
				...init,
			}),
		);
	};

	it("wheel pans in x and y", async () => {
		const c = await open(sample);
		const before = c.viewer.camera;
		wheelAt(c, { x: 300, y: 200 }, { deltaX: 30, deltaY: 40 });
		const after = c.viewer.camera;
		expect(after.x).toBeCloseTo(before.x - 30);
		expect(after.y).toBeCloseTo(before.y - 40);
		expect(after.zoom).toBe(before.zoom);
	});

	it("ctrl+wheel and meta+wheel zoom around the pointer", async () => {
		const c = await open(sample);
		for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
			const before = c.viewer.camera;
			const label = c.readout();
			const at = { x: 300, y: 200 };
			const world = { x: (at.x - before.x) / before.zoom, y: (at.y - before.y) / before.zoom };
			wheelAt(c, at, { deltaY: -300, ...mod });
			const after = c.viewer.camera;
			expect(after.zoom).toBeCloseTo(before.zoom * Math.exp(0.25));
			expect(world.x * after.zoom + after.x).toBeCloseTo(at.x, 3);
			expect(world.y * after.zoom + after.y).toBeCloseTo(at.y, 3);
			expect(c.readout()).not.toBe(label);
		}
	});

	it("gesturechange zooms by scale", async () => {
		const c = await open(sample);
		const before = c.viewer.camera;
		const r = c.vp.getBoundingClientRect();
		const at = { x: 400, y: 300 };
		const gesture = (type: string, scale: number) => {
			const e = new UIEvent(type, { bubbles: true, cancelable: true });
			Object.assign(e, { scale, clientX: r.left + at.x, clientY: r.top + at.y });
			c.vp.dispatchEvent(e);
		};
		gesture("gesturestart", 1);
		gesture("gesturechange", 2);
		const after = c.viewer.camera;
		expect(after.zoom).toBeCloseTo(before.zoom * 2);
		const world = (at.x - before.x) / before.zoom;
		expect(world * after.zoom + after.x).toBeCloseTo(at.x, 3);
		// A Ctrl wheel during a gesture does nothing.
		wheelAt(c, at, { deltaY: -300, ctrlKey: true });
		expect(c.viewer.camera.zoom).toBeCloseTo(after.zoom);
		gesture("gestureend", 2);
	});

	it("double-click starts Play at the board", async () => {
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
		expect(c.viewer.playing).toBe("Data.dc.html");
		expect(c.layer.hidden).toBe(false);
		expect(c.playTitle()).toBe("Data: Parquet datasets");
		expect(c.count()).toBe("5 of 12");
		expect(c.playFrame()?.src).toBe(`${origin}/a/${c.id}/Data.dc.html`);
		expect(c.playFrame()?.getAttribute("sandbox")).toBe("allow-scripts");
		expect(c.root.activeElement).toBe(c.layer);
	});

	it("Enter, the toolbar Play and the label Play start Play", async () => {
		const c = await open(sample);
		c.board("Bridge.dc.html").focus();
		await userEvent.keyboard("{Enter}");
		expect(c.viewer.playing).toBe("Bridge.dc.html");
		c.viewer.stop();
		c.btn("Play the boards").click();
		expect(c.viewer.playing).toBe("Main.dc.html");
		c.viewer.stop();
		const label = c.btn("Play from Charts");
		expect(label.closest("[role=button]")).toBeNull();
		expect(label.tabIndex).toBe(-1);
		label.click();
		expect(c.viewer.playing).toBe("Charts.dc.html");
	});

	it("arrows and Prev/Next move Play, with no wrap at the ends", async () => {
		const c = await open(sample);
		c.viewer.play();
		expect(c.btn("Previous board").disabled).toBe(true);
		await userEvent.keyboard("{ArrowLeft}");
		expect(c.viewer.playing).toBe("Main.dc.html");
		await userEvent.keyboard("{ArrowRight}");
		expect(c.viewer.playing).toBe("Architecture.dc.html");
		c.btn("Next board").click();
		expect(c.viewer.playing).toBe("Bundle.dc.html");
		c.btn("Previous board").click();
		expect(c.viewer.playing).toBe("Architecture.dc.html");
		c.viewer.play("Plan.dc.html");
		expect(c.count()).toBe("12 of 12");
		expect(c.btn("Next board").disabled).toBe(true);
		c.viewer.step(1);
		expect(c.viewer.playing).toBe("Plan.dc.html");
	});

	it("Restart goes to board 1 with a new frame element", async () => {
		const c = await open(sample);
		c.viewer.play();
		const first = c.playFrame();
		c.viewer.play("Main.dc.html");
		expect(c.playFrame()).toBe(first);
		c.btn("Restart from the first board").click();
		expect(c.viewer.playing).toBe("Main.dc.html");
		expect(c.playFrame()).not.toBe(first);
		expect(first?.isConnected).toBe(false);
	});

	it("each move makes a new frame and removes the old one", async () => {
		const c = await open(sample);
		c.viewer.play("Main.dc.html");
		const a = c.playFrame();
		c.viewer.step(1);
		const b = c.playFrame();
		expect(b).not.toBe(a);
		expect(a?.isConnected).toBe(false);
		expect(c.root.querySelectorAll(".ps iframe")).toHaveLength(1);
		expect(b?.src).toBe(`${origin}/a/${c.id}/Architecture.dc.html`);
	});

	it("Escape and Back end Play", async () => {
		const host = new FakeHost([]);
		const c = await open(sample, host);
		c.viewer.panBy(5, 0);
		const camera = c.viewer.camera;
		c.board("Architecture.dc.html").focus();
		await userEvent.keyboard("{Enter}");
		await userEvent.keyboard("{Escape}");
		expect(c.viewer.playing).toBeNull();
		expect(c.layer.hidden).toBe(true);
		expect(c.viewer.camera).toEqual(camera);
		expect(c.root.activeElement).toBe(c.board("Architecture.dc.html"));
		await until(() => host.sent("event", "canvas.close").length === 1);
		c.viewer.play("Main.dc.html");
		c.btn("Back to the canvas").click();
		expect(c.viewer.playing).toBeNull();
		expect(c.root.activeElement).toBe(c.board("Main.dc.html"));
		await until(() => host.sent("event", "canvas.close").length === 2);
		// stop() with no Play sends nothing.
		c.viewer.stop();
		await wait(50);
		expect(host.sent("event", "canvas.close")).toHaveLength(2);
	});

	it("Play bar layout", async () => {
		const c = await open(sample);
		c.viewer.play("Types.dc.html");
		const back = c.btn("Back to the canvas");
		expect(back.title).toBe("Back to the canvas (Esc)");
		expect(back.getBoundingClientRect().width).toBeLessThan(
			c.bar.getBoundingClientRect().width / 2,
		);
		expect(c.playTitle()).toBe("Types and views");
		// The frame fits in the stage and is never above 100%.
		const stage = (c.root.querySelector(".ps") as HTMLElement).getBoundingClientRect();
		const f = (c.playFrame() as HTMLIFrameElement).getBoundingClientRect();
		expect(inside(f, stage)).toBe(true);
		expect(f.width).toBeLessThanOrEqual(1440);
	});

	it("host canvas.play before load shows the board after load; canvas.stop ends it; an unknown board sends canvas.close", async () => {
		const host = new FakeHost([]);
		const id = await register(sample);
		const el = document.createElement("div");
		el.style.cssText = "width: 1000px; height: 700px;";
		document.body.append(el);
		hosts.push(el);
		const viewer = new CanvasViewer(el, {
			base: new URL(`${origin}/a/${id}/`),
			host: host.runtime,
		});
		viewers.push(viewer);
		host.send("canvas.play", { board: "Cloud.dc.html" });
		expect(viewer.playing).toBeNull();
		await viewer.load();
		expect(viewer.playing).toBe("Cloud.dc.html");
		await until(() => host.sent("event", "canvas.open").length === 1);
		expect(host.sent("event", "canvas.open")[0]?.data).toEqual({ board: "Cloud.dc.html" });
		host.send("canvas.play", {});
		expect(viewer.playing).toBe("Main.dc.html");
		host.send("canvas.stop");
		expect(viewer.playing).toBeNull();
		await until(() => host.sent("event", "canvas.close").length === 1);
		host.send("canvas.play", { board: "../secret.html" });
		await until(() => host.sent("event", "canvas.close").length === 2);
		expect(viewer.playing).toBeNull();
	});

	it("with no host, Play works and posts nothing", async () => {
		const c = await open(sample);
		const posted: unknown[] = [];
		const onMessage = (e: MessageEvent) => posted.push(e.data);
		window.addEventListener("message", onMessage);
		try {
			c.viewer.play("Doc.dc.html");
			expect(c.viewer.playing).toBe("Doc.dc.html");
			c.viewer.stop();
			await wait(50);
			expect(posted).toEqual([]);
		} finally {
			window.removeEventListener("message", onMessage);
		}
	});

	it("no preview frames during Play; they come back after stop", async () => {
		const c = await open(sample);
		c.viewer.zoomBy(2.5);
		await until(() => c.viewer.liveBoards().length > 0);
		c.viewer.play();
		expect(c.viewer.liveBoards()).toEqual([]);
		expect(c.root.querySelectorAll(".bd iframe")).toHaveLength(0);
		c.viewer.stop();
		expect(c.viewer.liveBoards().length).toBeGreaterThan(0);
	});

	it("shows a spinner while canvas.json loads", async () => {
		const el = document.createElement("div");
		el.style.cssText = "width: 600px; height: 400px;";
		document.body.append(el);
		hosts.push(el);
		const viewer = new CanvasViewer(el, { base: new URL(`${origin}/a/none/`) });
		viewers.push(viewer);
		const st = el.shadowRoot?.querySelector(".st") as HTMLElement;
		expect(viewer.state).toBe("loading");
		expect(el.getAttribute("aria-busy")).toBe("true");
		expect(getComputedStyle(st).display).toBe("flex");
		expect(getComputedStyle(st, "::before").animationName).toBe("spin");
	});

	it("a board shows a spinner until its frame loads", async () => {
		const c = await open(sample);
		c.viewer.zoomBy(2.5);
		const board = await until(() => c.root.querySelector<HTMLElement>(".bd:has(iframe)"));
		const frame = board.querySelector("iframe") as HTMLIFrameElement;
		if (frame.classList.contains("ld")) {
			expect(board.classList.contains("ld")).toBe(true);
			expect(getComputedStyle(frame).opacity).toBe("0");
			expect(getComputedStyle(board.querySelector(".cd") as Element, "::after").animationName).toBe(
				"spin",
			);
		}
		await until(() => !frame.classList.contains("ld"));
		expect(board.classList.contains("ld")).toBe(false);
		expect(getComputedStyle(frame).opacity).toBe("1");
	});

	it("framesLoaded resolves after the first frames load, or at the timeout", async () => {
		const c = await open(sample, undefined, { maxFrames: 2 });
		// At the fit zoom no board is wide enough, so no frame is live.
		await c.viewer.framesLoaded(10_000);
		const t = performance.now();
		const el = document.createElement("div");
		el.style.cssText = "width: 1000px; height: 700px;";
		document.body.append(el);
		hosts.push(el);
		const big = await register({ boards: { "a.html": { x: 0, y: 0, w: 800, h: 600 } } });
		const viewer = new CanvasViewer(el, { base: new URL(`${origin}/a/${big}/`) });
		viewers.push(viewer);
		const loaded = viewer.framesLoaded(10_000);
		await viewer.load();
		await loaded;
		expect(viewer.liveBoards()).toEqual(["a.html"]);
		expect(
			((el.shadowRoot as ShadowRoot).querySelector("iframe") as HTMLElement).classList.contains(
				"ld",
			),
		).toBe(false);
		expect(performance.now() - t).toBeLessThan(10_000);
		// A viewer that never loads resolves at the timeout.
		const lone = document.createElement("div");
		hosts.push(lone);
		const never = new CanvasViewer(lone, {});
		viewers.push(never);
		const t2 = performance.now();
		await never.framesLoaded(100);
		expect(performance.now() - t2).toBeGreaterThanOrEqual(90);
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

	/** A board page with board.js. The link covers the page, so a click in the middle hits it. */
	const boardPage = (title: string, link = "") =>
		`<!doctype html><html><head><script type="module" src="/_t/elements@1/board.js"></script></head><body style="margin:0"><h1>${title}</h1>${link ? `<a href="${link}" style="position:fixed;inset:0;display:block">${link}</a>` : ""}</body></html>`;

	async function viewer(doc: CanvasDoc, extra: Record<string, string> = {}) {
		const shell = await (await fetch(`${origin}/_t/elements@1/canvas.html`)).text();
		const id = await register(doc, shell, true, extra);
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
						artifact: { id, version: 1, title: doc.title ?? "", type: "canvas" },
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
		const events = (name: string) => seen.filter((m) => m.type === "event" && m.name === name);
		return { id, frame, seen, events };
	}

	it("shows the boards in frames, posts page.ready, and starts Play on a double-click", async () => {
		const doc: CanvasDoc = {
			title: "One board",
			boards: { "boards/one.html": { x: 0, y: 0, w: 1440, h: 900, title: "One" } },
		};
		const v = await viewer(doc);
		await requested(v.id, "boards/one.html");
		expect(await pageLog(v.id)).toContain("canvas.json");
		await until(() => v.events("page.ready").length === 1, 10_000);
		await userEvent.dblClick(v.frame);
		const open = await until(() => v.events("canvas.open")[0], 10_000);
		expect(open.data).toEqual({ board: "boards/one.html" });
		await wait(100);
		expect(v.events("page.ready")).toHaveLength(1);
		expect(v.events("page.error")).toHaveLength(0);
	});

	it("a board link moves Play, an arrow in the board steps, and Escape in the board ends Play", async () => {
		const doc: CanvasDoc = {
			title: "Flow",
			order: ["A.html", "B.html", "C.html"],
			boards: {
				"A.html": { x: 0, y: 0, w: 400, h: 300, title: "A" },
				"B.html": { x: 500, y: 0, w: 400, h: 300, title: "B" },
				"C.html": { x: 1000, y: 0, w: 400, h: 300, title: "C" },
			},
		};
		const v = await viewer(doc, {
			"A.html": boardPage("A", "B.html"),
			"B.html": boardPage("B"),
			"C.html": boardPage("C"),
		});
		await until(() => v.events("page.ready").length === 1, 10_000);
		await userEvent.dblClick(v.frame, { position: { x: 130, y: 300 } });
		await until(() => v.events("canvas.open").length === 1, 10_000);
		expect(v.events("canvas.open")[0]?.data).toEqual({ board: "A.html" });
		// Wait until board.js in the Play frame of A runs: the frame asks for board.js after A.html.
		await wait(500);
		await userEvent.click(v.frame);
		await until(() => v.events("canvas.open").length === 2, 10_000);
		expect(v.events("canvas.open")[1]?.data).toEqual({ board: "B.html" });
		await wait(500);
		await userEvent.click(v.frame);
		await userEvent.keyboard("{ArrowRight}");
		await until(() => v.events("canvas.open").length === 3, 10_000);
		expect(v.events("canvas.open")[2]?.data).toEqual({ board: "C.html" });
		await wait(500);
		await userEvent.click(v.frame);
		await userEvent.keyboard("{Escape}");
		await until(() => v.events("canvas.close").length === 1, 10_000);
		expect(v.events("page.error")).toHaveLength(0);
	});
});

// board.js in a board page: it posts page.ready, and Escape, the arrows and the links that the
// page does not handle go to the parent.
describe("board.js", () => {
	const frames: HTMLIFrameElement[] = [];
	const stops: (() => void)[] = [];

	afterEach(() => {
		for (const f of frames.splice(0)) f.remove();
		for (const s of stops.splice(0)) s();
	});

	async function board(
		script = "",
		body = "<h1>Board</h1>",
	): Promise<{ frame: HTMLIFrameElement; seen: unknown[]; ready: unknown[]; id: string }> {
		const html = `<!doctype html><html><head><script type="module" src="/_t/elements@1/board.js"></script><script>${script}</script></head><body style="margin:0">${body}<script type="module">parent.postMessage("loaded", "*")</script></body></html>`;
		const id = await register({ boards: {} }, html);
		const frame = document.createElement("iframe");
		frame.setAttribute("sandbox", "allow-scripts");
		frame.style.cssText = "width: 400px; height: 300px; border: 0";
		frames.push(frame);
		const seen: unknown[] = [];
		const ready: unknown[] = [];
		let loaded = false;
		const onMessage = (e: MessageEvent) => {
			if (e.source !== frame.contentWindow) return;
			if (e.data === "loaded") loaded = true;
			else if ((e.data as { name?: string })?.name === "page.ready") ready.push(e.data);
			else seen.push(e.data);
		};
		window.addEventListener("message", onMessage);
		stops.push(() => window.removeEventListener("message", onMessage));
		frame.src = `${origin}/a/${id}/`;
		document.body.append(frame);
		// Module scripts run in order, so board.js listens before "loaded" comes.
		await until(() => loaded, 10_000);
		return { frame, seen, ready, id };
	}

	it("posts page.ready once at load", async () => {
		const { ready } = await board();
		await until(() => ready.length > 0, 5_000);
		await wait(100);
		expect(ready).toEqual([{ v: PROTOCOL, type: "event", name: "page.ready" }]);
	});

	it("posts canvas.close on Escape", async () => {
		const { frame, seen } = await board();
		await userEvent.click(frame);
		await userEvent.keyboard("{Escape}");
		await until(() => seen.length > 0, 5_000);
		await wait(100);
		expect(seen).toEqual([{ v: PROTOCOL, type: "event", name: "canvas.close" }]);
	});

	it("posts nothing when the page handles Escape", async () => {
		const { frame, seen } = await board(
			`addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); parent.postMessage("handled", "*"); } });`,
		);
		await userEvent.click(frame);
		await userEvent.keyboard("{Escape}");
		await until(() => seen.includes("handled"), 5_000);
		await wait(200);
		expect(seen).toEqual(["handled"]);
	});

	it("posts canvas.step for an arrow that the page does not handle", async () => {
		const { frame, seen } = await board();
		await userEvent.click(frame);
		await userEvent.keyboard("{ArrowRight}");
		await userEvent.keyboard("{ArrowLeft}");
		await until(() => seen.length === 2, 5_000);
		expect(seen).toEqual([
			{ v: PROTOCOL, type: "event", name: "canvas.step", data: { by: 1 } },
			{ v: PROTOCOL, type: "event", name: "canvas.step", data: { by: -1 } },
		]);
	});

	it("posts no canvas.step in an input or when the page handles the arrow", async () => {
		const { frame, seen } = await board(
			`addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") { e.preventDefault(); parent.postMessage("handled", "*"); } });`,
			'<input style="position:fixed;inset:0;width:100%;height:100%">',
		);
		await userEvent.click(frame);
		await userEvent.keyboard("{ArrowRight}");
		await userEvent.keyboard("{ArrowLeft}");
		await until(() => seen.includes("handled"), 5_000);
		await wait(200);
		expect(seen).toEqual(["handled"]);
	});

	it("posts canvas.link and stops the navigation for a board link", async () => {
		const { frame, seen, id } = await board(
			"",
			'<a href="other.html?x=1" style="position:fixed;inset:0;display:block">other</a>',
		);
		await userEvent.click(frame);
		await until(() => seen.length > 0, 5_000);
		expect(seen).toEqual([
			{
				v: PROTOCOL,
				type: "event",
				name: "canvas.link",
				data: { href: `${origin}/a/${id}/other.html?x=1` },
			},
		]);
		await wait(200);
		expect(await pageLog(id)).not.toContain("other.html");
	});

	it("does nothing in a top window", async () => {
		const posted: unknown[] = [];
		const top = Object.assign(new EventTarget(), {
			setTimeout: window.setTimeout.bind(window),
			postMessage: (m: unknown) => posted.push(m),
		}) as unknown as Window & { parent: Window };
		Object.defineProperty(top, "parent", { value: top });
		stops.push(forwardKeys(top));
		top.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
		top.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
		await wait(50);
		expect(posted).toEqual([]);
	});
});

describe("forwardLinks", () => {
	const page = "http://content.test/a/k3/A.html";

	/** A stand-in window over a real element, so that clicks on its links reach the listener. */
	function setup(top = false) {
		const box = document.createElement("div");
		document.body.append(box);
		const posted: unknown[] = [];
		const win = {
			addEventListener: (t: string, fn: EventListener) => box.addEventListener(t, fn),
			removeEventListener: (t: string, fn: EventListener) => box.removeEventListener(t, fn),
			location: { href: page },
			document: { baseURI: page },
			parent: { postMessage: (m: unknown) => posted.push(m) },
		};
		if (top) win.parent = win as unknown as typeof win.parent;
		const stop = forwardLinks(win as unknown as Window);
		// This listener runs after forwardLinks. It records the result and keeps the test page.
		const prevented: boolean[] = [];
		box.addEventListener("click", (e) => {
			prevented.push(e.defaultPrevented);
			e.preventDefault();
		});
		const click = (html: string, init: MouseEventInit = {}) => {
			box.innerHTML = html;
			const a = box.querySelector("a") as HTMLAnchorElement;
			a.dispatchEvent(
				new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }),
			);
			return prevented.at(-1);
		};
		return {
			posted,
			click,
			done: () => {
				stop();
				box.remove();
			},
		};
	}

	it("posts canvas.link and stops the navigation for a same-origin .html link", () => {
		const t = setup();
		expect(t.click('<a href="B.html">B</a>')).toBe(true);
		expect(t.click('<a href="../k3/sub/C.htm#top" target="_self">C</a>')).toBe(true);
		expect(t.posted).toEqual([
			{
				v: PROTOCOL,
				type: "event",
				name: "canvas.link",
				data: { href: "http://content.test/a/k3/B.html" },
			},
			{
				v: PROTOCOL,
				type: "event",
				name: "canvas.link",
				data: { href: "http://content.test/a/k3/sub/C.htm#top" },
			},
		]);
		t.done();
	});

	it("posts nothing for a modifier, _blank, download, a hash, another origin, a handled click, or another file type", () => {
		const t = setup();
		expect(t.click('<a href="B.html">B</a>', { metaKey: true })).toBe(false);
		expect(t.click('<a href="B.html">B</a>', { button: 1 })).toBe(false);
		expect(t.click('<a href="B.html" target="_blank">B</a>')).toBe(false);
		expect(t.click('<a href="B.html" download>B</a>')).toBe(false);
		expect(t.click('<a href="#part">B</a>')).toBe(false);
		expect(t.click('<a href="A.html#part">B</a>')).toBe(false);
		expect(t.click('<a href="https://other.test/B.html">B</a>')).toBe(false);
		expect(t.click('<a href="data.csv">B</a>')).toBe(false);
		expect(t.click('<a href="B.html" onclick="event.preventDefault()">B</a>')).toBe(true);
		expect(t.posted).toEqual([]);
		t.done();
	});

	it("posts nothing in a top window", () => {
		const t = setup(true);
		expect(t.click('<a href="B.html">B</a>')).toBe(false);
		expect(t.posted).toEqual([]);
		t.done();
	});
});
