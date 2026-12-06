import type { PageEventData } from "../runtime/protocol";
import {
	type BoardSpec,
	boardOrder,
	boundsOf,
	type Camera,
	type CanvasDoc,
	centerOn,
	fitCamera,
	hiddenLabels,
	LABEL_GAP,
	LABEL_LINE,
	LABEL_PX,
	NOTE_PX,
	type NoteSpec,
	noteRect,
	pan,
	type Rect,
	type Size,
	TITLE_PX,
	toScreen,
	visibleBoards,
	zoomAt,
} from "./camera";

/** The part of the runtime that the viewer uses. */
export interface CanvasHost {
	emit(name: "canvas.open", data: PageEventData["canvas.open"]): void;
}

export interface CanvasOptions {
	/** The folder of canvas.json and the boards. The default is the base of the document. */
	base?: URL;
	host?: CanvasHost | null;
	/** At most this many boards show a live frame. */
	maxFrames?: number;
	/** A board shows a frame only when its screen width is at least this many pixels. */
	minFrameWidth?: number;
}

export type CanvasState = "loading" | "empty" | "error" | "offline" | "ready";

const FIT_PAD = 48;
const ZOOM_STEP = 1.25;
const KEY_PAN = 80;
const FRAME_DELAY_MS = 120;

const STYLE = `
:host { display: block; position: relative; overflow: clip; height: 100%; color: var(--t-foreground); font: 13px/1.4 var(--t-font-sans); }
.vp { position: absolute; inset: 0; overflow: clip; outline: none; touch-action: none; user-select: none; -webkit-user-select: none; cursor: grab;
	background-color: var(--t-background); background-image: radial-gradient(var(--t-border-strong) 1px, transparent 1px); background-size: 16px 16px; }
.vp.drag { cursor: grabbing; }
.sf { position: absolute; left: 0; top: 0; transform-origin: 0 0; --inv: 1; }
.bd { position: absolute; box-sizing: border-box; background: var(--t-panel); border: calc(1px * var(--inv)) solid var(--t-border); border-radius: calc(4px * var(--inv)); outline: none; }
.bd:focus-visible, .bd:focus { box-shadow: 0 0 0 calc(2px * var(--inv)) var(--t-primary); }
.lb { position: absolute; left: 0; bottom: 100%; max-width: 100%; margin-bottom: calc(${LABEL_GAP}px * var(--inv)); font-size: calc(${LABEL_PX}px * var(--inv)); line-height: ${LABEL_LINE}; color: var(--t-muted-foreground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
.cd { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 8%; box-sizing: border-box; text-align: center; color: var(--t-muted-foreground); font-size: calc(14px * var(--inv)); overflow: hidden; }
.bd iframe { position: absolute; left: 0; top: 0; border: 0; background: #fff; pointer-events: none; border-radius: inherit; }
.sh { position: absolute; inset: 0; z-index: 1; }
.nt { position: absolute; width: max-content; white-space: pre-wrap; overflow-wrap: anywhere; pointer-events: none; color: var(--t-muted-foreground); font-size: ${NOTE_PX}px; line-height: 1.3; }
.nt.t1 { color: var(--t-foreground); font-size: ${TITLE_PX}px; font-weight: 600; line-height: 1.15; }
.zc { position: absolute; right: 12px; bottom: 12px; z-index: 2; display: flex; gap: 2px; align-items: center; padding: 2px; background: var(--t-panel); border: 1px solid var(--t-border); border-radius: 6px; font-size: 11px; }
.zc button { font: inherit; color: var(--t-foreground); background: none; border: 0; border-radius: 4px; padding: 2px 8px; cursor: pointer; }
.zc button:hover { background: var(--t-accent); }
.zc button:focus-visible { outline: 2px solid var(--t-primary); outline-offset: 1px; }
.zc .fit { border-left: 1px solid var(--t-border); border-radius: 0 4px 4px 0; }
.zc output { padding: 2px 6px; min-width: 3.5em; text-align: center; color: var(--t-muted-foreground); font-variant-numeric: tabular-nums; }
.st { position: absolute; inset: 0; display: none; align-items: center; justify-content: center; padding: 24px; text-align: center; color: var(--t-muted-foreground); }
:host([data-state="empty"]) .st, :host([data-state="error"]) .st, :host([data-state="offline"]) .st { display: flex; }
:host([data-state="error"]) .st { color: var(--t-fail); }
:host(:not([data-state="ready"])) .zc, :host(:not([data-state="ready"])) .sf { display: none; }
`;

interface BoardView {
	path: string;
	spec: BoardSpec;
	el: HTMLElement;
	frame: HTMLIFrameElement | null;
}

/**
 * The viewer of a canvas: the boards of canvas.json on one surface with pan and zoom. Each
 * visible board shows its HTML file in a sandboxed frame. A double-click or Enter on a board
 * posts canvas.open to the host.
 */
export class CanvasViewer {
	readonly #host: HTMLElement;
	readonly #root: ShadowRoot;
	readonly #vp: HTMLElement;
	readonly #surface: HTMLElement;
	readonly #status: HTMLElement;
	readonly #readout: HTMLOutputElement;
	readonly #base: URL;
	readonly #bridge: CanvasHost | null;
	readonly #maxFrames: number;
	readonly #minFrameWidth: number;
	readonly #resize: ResizeObserver;
	#doc: CanvasDoc = { boards: {} };
	#boards = new Map<string, BoardView>();
	#labels = new Map<string, HTMLElement>();
	#noteViews: { el: HTMLElement; spec: NoteSpec }[] = [];
	/** The note areas in world pixels, read from the layout. */
	#notes: Rect[] = [];
	/** True until the notes are read while the viewer has a size. A hidden host has no layout. */
	#notesStale = true;
	/** The zoom of the last label check. 0 forces the next check. */
	#labelZoom = 0;
	#camera: Camera = { x: 0, y: 0, zoom: 1 };
	#view: Size = { w: 0, h: 0 };
	#fitted = true;
	#frameTimer: ReturnType<typeof setTimeout> | null = null;
	#drag: { id: number; x: number; y: number; moved: boolean } | null = null;

	constructor(host: HTMLElement, opts: CanvasOptions = {}) {
		this.#host = host;
		this.#base = opts.base ?? new URL(host.ownerDocument.baseURI);
		this.#bridge = opts.host ?? null;
		this.#maxFrames = opts.maxFrames ?? 16;
		this.#minFrameWidth = opts.minFrameWidth ?? 160;
		this.#root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
		const doc = host.ownerDocument;
		const style = doc.createElement("style");
		style.textContent = STYLE;
		this.#vp = el(doc, "div", "vp");
		this.#vp.tabIndex = 0;
		this.#vp.setAttribute("role", "application");
		this.#vp.setAttribute("aria-roledescription", "canvas");
		this.#surface = el(doc, "div", "sf");
		this.#status = el(doc, "div", "st");
		this.#vp.append(this.#surface, this.#status);
		const zc = el(doc, "div", "zc");
		this.#readout = doc.createElement("output");
		this.#readout.setAttribute("aria-live", "polite");
		zc.append(
			button(doc, "−", "Zoom out", () => this.zoomBy(1 / ZOOM_STEP)),
			this.#readout,
			button(doc, "+", "Zoom in", () => this.zoomBy(ZOOM_STEP)),
			button(doc, "Fit", "Show all boards", () => this.fit(), "fit"),
		);
		this.#root.replaceChildren(style, this.#vp, zc);
		this.#listen();
		this.#resize = new ResizeObserver(() => this.#measure());
		this.#resize.observe(this.#vp);
		this.#setState("loading");
	}

	get camera(): Camera {
		return { ...this.#camera };
	}

	get title(): string {
		return this.#doc.title ?? "";
	}

	get state(): CanvasState {
		return this.#host.getAttribute("data-state") as CanvasState;
	}

	/** Reads canvas.json from the base and shows it. */
	async load(src = "canvas.json"): Promise<void> {
		this.#setState("loading");
		let res: Response;
		try {
			res = await fetch(new URL(src, this.#base));
		} catch (err) {
			if (err instanceof TypeError || navigator.onLine === false)
				this.#setState("offline", "You are offline");
			else this.#setState("error", String(err));
			return;
		}
		const text = await res.text();
		let body: unknown = null;
		try {
			body = JSON.parse(text);
		} catch {
			// The text below names the fault.
		}
		if (!res.ok) {
			const message = (body as { error?: { message?: string } } | null)?.error?.message;
			this.#setState("error", message ?? `Could not read ${src} (${res.status})`);
			return;
		}
		if (body === null || typeof body !== "object" || Array.isArray(body)) {
			this.#setState("error", `${src} is not a canvas`);
			return;
		}
		this.show(body as CanvasDoc);
	}

	/** Shows a canvas. The camera fits all boards. */
	show(canvas: CanvasDoc): void {
		this.#doc = { ...canvas, boards: canvas.boards ?? {} };
		const doc = this.#host.ownerDocument;
		this.#clearFrameTimer();
		this.#boards.clear();
		this.#labels.clear();
		this.#noteViews = [];
		this.#notesStale = true;
		this.#labelZoom = 0;
		const nodes: HTMLElement[] = [];
		for (const n of Object.values(this.#doc.notes ?? {})) {
			if (!Number.isFinite(n.x) || !Number.isFinite(n.y) || typeof n.text !== "string") continue;
			const note = el(doc, "div", n.kind === "title1" ? "nt t1" : "nt");
			note.textContent = n.text;
			place(note, n.x, n.y);
			if (n.maxW && n.maxW > 0) note.style.maxWidth = `${n.maxW}px`;
			if (n.kind === "title1") note.setAttribute("role", "heading");
			nodes.push(note);
			this.#noteViews.push({ el: note, spec: n });
		}
		for (const path of boardOrder(this.#doc)) {
			const spec = this.#doc.boards[path] as BoardSpec;
			const title = spec.title || path;
			const board = el(doc, "div", "bd");
			board.dataset.board = path;
			board.tabIndex = 0;
			board.setAttribute("role", "button");
			board.setAttribute("aria-label", title);
			place(board, spec.x, spec.y, spec.w, spec.h);
			const label = el(doc, "span", "lb");
			label.textContent = title;
			const card = el(doc, "div", "cd");
			card.textContent = title;
			board.append(label, card, el(doc, "div", "sh"));
			nodes.push(board);
			this.#labels.set(path, label);
			this.#boards.set(path, { path, spec, el: board, frame: null });
		}
		this.#surface.replaceChildren(...nodes);
		if (this.#boards.size === 0) {
			this.#setState("empty", "This canvas has no artboards. Ask the owner to add one.");
			return;
		}
		this.#setState("ready");
		this.#measure();
		this.fit();
	}

	/** Shows all boards. */
	fit(): void {
		this.#fitted = true;
		// With no size, the next measure with a size fits.
		if (this.#view.w === 0 || this.#view.h === 0) return;
		this.#setCamera(fitCamera(boundsOf(this.#doc), this.#view, FIT_PAD), true);
	}

	/** Zooms by factor around a point of the view. The default point is the middle. */
	zoomBy(factor: number, at = { x: this.#view.w / 2, y: this.#view.h / 2 }): void {
		this.#setCamera(zoomAt(this.#camera, factor, at));
	}

	panBy(dx: number, dy: number): void {
		this.#setCamera(pan(this.#camera, dx, dy));
	}

	/** Asks the host to show one board in the full window. A page with no host opens the board. */
	open(path: string): void {
		if (!this.#boards.has(path)) return;
		const win = this.#host.ownerDocument.defaultView;
		if (this.#bridge && win && win.parent !== win)
			this.#bridge.emit("canvas.open", { board: path });
		else win?.location.assign(this.boardURL(path).href);
	}

	boardURL(path: string): URL {
		return new URL(path.split("/").map(encodeURIComponent).join("/"), this.#base);
	}

	/** The paths of the boards that show a live frame now. */
	liveBoards(): string[] {
		return [...this.#boards.values()].filter((b) => b.frame).map((b) => b.path);
	}

	destroy(): void {
		this.#clearFrameTimer();
		this.#resize.disconnect();
		this.#root.replaceChildren();
	}

	#setState(state: CanvasState, message = ""): void {
		this.#host.setAttribute("data-state", state);
		this.#host.setAttribute("aria-busy", String(state === "loading"));
		this.#status.textContent = message;
		if (state === "error") this.#status.setAttribute("role", "alert");
		else this.#status.removeAttribute("role");
	}

	#measure(): void {
		const r = this.#vp.getBoundingClientRect();
		// A hidden host has no size. Keep the last view, so that the camera stays.
		if (r.width === 0 || r.height === 0) return;
		if (this.#notesStale && this.#boards.size > 0) this.#readNotes();
		if (r.width === this.#view.w && r.height === this.#view.h) return;
		this.#view = { w: r.width, h: r.height };
		if (this.#fitted && this.#boards.size > 0) this.fit();
		else this.#scheduleFrames();
	}

	#setCamera(c: Camera, now = false): void {
		if (!now) this.#fitted = false;
		this.#camera = c;
		this.#surface.style.transform = `translate(${c.x}px, ${c.y}px) scale(${c.zoom})`;
		this.#surface.style.setProperty("--inv", String(1 / c.zoom));
		this.#vp.style.backgroundPosition = `${c.x}px ${c.y}px`;
		this.#readout.value = `${Math.round(c.zoom * 100)}%`;
		this.#placeLabels(c.zoom);
		if (now) this.#syncFrames();
		else this.#scheduleFrames();
	}

	/** Reads the area of each note. The scale is a transform, so offsets are world pixels. */
	#readNotes(): void {
		this.#notes = this.#noteViews.map(({ el, spec }) =>
			el.offsetWidth > 0
				? { x: spec.x, y: spec.y, w: el.offsetWidth, h: el.offsetHeight }
				: noteRect(spec),
		);
		this.#notesStale = false;
		this.#labelZoom = 0;
		this.#placeLabels(this.#camera.zoom);
	}

	/** Hides each label that meets a note or another board. A pan keeps the zoom and costs nothing. */
	#placeLabels(zoom: number): void {
		if (zoom === this.#labelZoom) return;
		this.#labelZoom = zoom;
		const hide = hiddenLabels(this.#doc, zoom, this.#notesStale ? undefined : this.#notes);
		for (const [path, label] of this.#labels) label.hidden = hide.has(path);
	}

	#scheduleFrames(): void {
		this.#clearFrameTimer();
		this.#frameTimer = setTimeout(() => this.#syncFrames(), FRAME_DELAY_MS);
	}

	#clearFrameTimer(): void {
		if (this.#frameTimer !== null) clearTimeout(this.#frameTimer);
		this.#frameTimer = null;
	}

	/** Mounts a frame on each visible board that is wide enough, up to the limit, nearest the middle first. */
	#syncFrames(): void {
		this.#clearFrameTimer();
		const c = this.#camera;
		const mid = { x: this.#view.w / 2, y: this.#view.h / 2 };
		const dist = (p: string) => {
			const r = toScreen(c, this.#doc.boards[p] as BoardSpec);
			return Math.hypot(r.x + r.w / 2 - mid.x, r.y + r.h / 2 - mid.y);
		};
		const live = new Set(
			visibleBoards(this.#doc, c, this.#view)
				.filter((p) => (this.#doc.boards[p] as BoardSpec).w * c.zoom >= this.#minFrameWidth)
				.sort((a, b) => dist(a) - dist(b))
				.slice(0, this.#maxFrames),
		);
		for (const b of this.#boards.values()) {
			if (live.has(b.path) && !b.frame) {
				const f = this.#host.ownerDocument.createElement("iframe");
				f.setAttribute("sandbox", "allow-scripts");
				f.setAttribute("referrerpolicy", "no-referrer");
				f.title = b.spec.title || b.path;
				f.tabIndex = -1;
				f.width = String(b.spec.w);
				f.height = String(b.spec.h);
				f.src = this.boardURL(b.path).href;
				b.el.insertBefore(f, b.el.lastChild);
				b.frame = f;
			} else if (!live.has(b.path) && b.frame) {
				b.frame.remove();
				b.frame = null;
			}
		}
	}

	#point(e: { clientX: number; clientY: number }) {
		const r = this.#vp.getBoundingClientRect();
		return { x: e.clientX - r.left, y: e.clientY - r.top };
	}

	#boardOf(target: EventTarget | null): string | null {
		const b = target instanceof Element ? target.closest<HTMLElement>("[data-board]") : null;
		return b?.dataset.board ?? null;
	}

	#listen(): void {
		const vp = this.#vp;
		vp.addEventListener(
			"wheel",
			(e) => {
				e.preventDefault();
				const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.#view.h : 1;
				// A pinch on a trackpad sends small steps with ctrlKey.
				const speed = e.ctrlKey ? 0.01 : 0.0015;
				if (e.deltaY !== 0) this.zoomBy(Math.exp(-e.deltaY * unit * speed), this.#point(e));
				if (e.deltaX !== 0 && !e.ctrlKey) this.panBy(-e.deltaX * unit, 0);
			},
			{ passive: false },
		);
		vp.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			this.#drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
		});
		vp.addEventListener("pointermove", (e) => {
			const d = this.#drag;
			if (!d || d.id !== e.pointerId) return;
			const dx = e.clientX - d.x;
			const dy = e.clientY - d.y;
			// The capture starts after a real move, so that a double-click still finds its board.
			if (!d.moved && Math.hypot(dx, dy) < 3) return;
			if (!d.moved) {
				d.moved = true;
				vp.setPointerCapture(e.pointerId);
				vp.classList.add("drag");
			}
			d.x = e.clientX;
			d.y = e.clientY;
			this.panBy(dx, dy);
		});
		const end = (e: PointerEvent) => {
			if (this.#drag?.id !== e.pointerId) return;
			this.#drag = null;
			vp.classList.remove("drag");
			if (vp.hasPointerCapture(e.pointerId)) vp.releasePointerCapture(e.pointerId);
		};
		vp.addEventListener("pointerup", end);
		vp.addEventListener("pointercancel", end);
		vp.addEventListener("dblclick", (e) => {
			const path = this.#boardOf(e.target);
			if (path) this.open(path);
		});
		vp.addEventListener("keydown", (e) => this.#key(e));
		vp.addEventListener("focusin", (e) => {
			// Focus scrolls a box with overflow hidden. The camera moves the surface instead.
			vp.scrollLeft = vp.scrollTop = 0;
			const path = this.#boardOf(e.target);
			if (!path) return;
			// The focus can come before the ResizeObserver, for example right after a hidden host shows.
			this.#measure();
			if (this.#view.w === 0 || this.#view.h === 0) return;
			const r = toScreen(this.#camera, this.#doc.boards[path] as BoardSpec);
			const inView = r.x >= 0 && r.y >= 0 && r.x + r.w <= this.#view.w && r.y + r.h <= this.#view.h;
			if (!inView)
				this.#setCamera(centerOn(this.#camera, this.#doc.boards[path] as BoardSpec, this.#view));
		});
	}

	#key(e: KeyboardEvent): void {
		const step = e.shiftKey ? KEY_PAN * 5 : KEY_PAN;
		const path = this.#boardOf(e.target);
		let done = true;
		if (e.key === "Enter" && path) this.open(path);
		else if (e.key === "!" || (e.code === "Digit1" && e.shiftKey)) this.fit();
		else if (e.key === "+" || e.key === "=") this.zoomBy(ZOOM_STEP);
		else if (e.key === "-" || e.key === "_") this.zoomBy(1 / ZOOM_STEP);
		else if (e.key === "ArrowLeft") this.panBy(step, 0);
		else if (e.key === "ArrowRight") this.panBy(-step, 0);
		else if (e.key === "ArrowUp") this.panBy(0, step);
		else if (e.key === "ArrowDown") this.panBy(0, -step);
		else done = false;
		if (done) e.preventDefault();
	}
}

function el(doc: Document, tag: string, cls: string): HTMLElement {
	const e = doc.createElement(tag);
	e.className = cls;
	return e;
}

function button(doc: Document, text: string, label: string, fn: () => void, cls = ""): HTMLElement {
	const b = doc.createElement("button");
	b.type = "button";
	b.textContent = text;
	b.className = cls;
	b.setAttribute("aria-label", label);
	b.title = label;
	b.addEventListener("click", fn);
	return b;
}

function place(e: HTMLElement, x: number, y: number, w?: number, h?: number): void {
	e.style.left = `${x}px`;
	e.style.top = `${y}px`;
	if (w !== undefined) e.style.width = `${w}px`;
	if (h !== undefined) e.style.height = `${h}px`;
}

// The page canvas.html has this attribute on <html>. A test that imports the class does not.
if (typeof document !== "undefined" && document.documentElement.hasAttribute("data-trebi-canvas")) {
	const root = document.getElementById("canvas");
	if (root) {
		const viewer = new CanvasViewer(root, { host: window.trebi ?? null });
		void viewer.load().then(() => {
			if (viewer.title) document.title = viewer.title;
		});
	}
}
