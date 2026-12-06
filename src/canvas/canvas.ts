import type { HostEventData, PageEventData } from "../runtime/protocol";
import {
	type BoardSpec,
	boardOfUrl,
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
	playScale,
	type Rect,
	type Size,
	TITLE_PX,
	toScreen,
	visibleBoards,
	wheelAction,
	zoomAt,
} from "./camera";

/** The part of the runtime that the viewer uses. The host steers Play. */
export interface CanvasHost {
	emit<N extends "canvas.open" | "canvas.close">(name: N, data: PageEventData[N]): void;
	on<N extends "canvas.play" | "canvas.stop">(
		name: N,
		fn: (data: HostEventData[N]) => void,
	): () => void;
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
const PLAY_PAD = 24;
const PROTOCOL = "trebi-artifact/1";
const ARROW =
	'<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** The gesture events of WebKit: a trackpad pinch in Safari and in Trebi.app. */
interface WebKitGestureEvent extends UIEvent {
	scale: number;
	clientX: number;
	clientY: number;
}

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
iframe.ld { opacity: 0; }
.bd.ld .cd { flex-direction: column; gap: calc(10px * var(--inv)); }
:host([data-state="loading"]) .st::before, .bd.ld .cd::after, .ps.ld::after { content: ""; box-sizing: border-box; width: calc(20px * var(--inv, 1)); height: calc(20px * var(--inv, 1)); border: calc(2px * var(--inv, 1)) solid var(--t-border-strong); border-top-color: var(--t-primary); border-radius: 50%; animation: spin 0.8s linear infinite; }
.ps.ld::after { position: absolute; left: 50%; top: 50%; margin: -10px 0 0 -10px; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .st::before, .cd::after, .ps::after { animation-duration: 3s !important; } }
.pp { position: absolute; display: none; z-index: 1; transform: translate(-100%, -100%); font: inherit; font-size: calc(11px * var(--inv)); line-height: 1.3; padding: calc(1px * var(--inv)) calc(6px * var(--inv)); color: var(--t-foreground); background: var(--t-panel); border: calc(1px * var(--inv)) solid var(--t-border); border-radius: calc(4px * var(--inv)); cursor: pointer; }
.bd:hover + .pp, .bd:focus + .pp, .pp:hover, .pp:focus-visible { display: block; }
@media (hover: none) { .pp { display: block; } }
.pp.hd { display: none !important; }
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
:host([data-state="loading"]) .st, :host([data-state="empty"]) .st, :host([data-state="error"]) .st, :host([data-state="offline"]) .st { display: flex; }
:host([data-state="error"]) .st { color: var(--t-fail); }
:host(:not([data-state="ready"])) .zc, :host(:not([data-state="ready"])) .sf { display: none; }
.pl { position: absolute; inset: 0; z-index: 3; display: flex; flex-direction: column; background: var(--t-background); outline: none; }
.pl[hidden] { display: none; }
.pb { display: flex; align-items: center; gap: 4px; padding: 6px 8px; border-bottom: 1px solid var(--t-border); background: var(--t-panel); font-size: 12px; }
.pb button { font: inherit; color: var(--t-foreground); background: none; border: 0; border-radius: 4px; padding: 3px 8px; cursor: pointer; width: auto; }
.pb button:hover:not(:disabled) { background: var(--t-accent); }
.pb button:disabled { opacity: 0.4; cursor: default; }
.pb button:focus-visible { outline: 2px solid var(--t-primary); outline-offset: 1px; }
.pb .bk { display: inline-flex; align-items: center; gap: 4px; flex: none; }
.pt { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; padding-left: 8px; }
.pb .sp { flex: 1; }
.pb output { color: var(--t-muted-foreground); font-variant-numeric: tabular-nums; padding: 0 6px; white-space: nowrap; }
.ps { position: relative; flex: 1; overflow: hidden; }
.ps iframe { position: absolute; border: 0; background: #fff; transform-origin: 0 0; box-shadow: 0 1px 12px rgb(0 0 0 / 0.25); }
`;

interface BoardView {
	path: string;
	spec: BoardSpec;
	el: HTMLElement;
	/** The Play button over the label. */
	play: HTMLElement;
	frame: HTMLIFrameElement | null;
}

/** The board in Play and its frame. A link to another file of the bundle shows in the same stage. */
interface PlayView {
	path: string;
	frame: HTMLIFrameElement;
}

/**
 * The viewer of a canvas: the boards of canvas.json on one surface with pan and zoom. Each
 * visible board shows its HTML file in a sandboxed frame. Play shows one board at a time in a
 * layer over the canvas, in the order of the boards. The viewer tells the host about each
 * change of Play with canvas.open and canvas.close. The host steers it with canvas.play and
 * canvas.stop.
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
	readonly #layer: HTMLElement;
	readonly #stage: HTMLElement;
	readonly #playTitle: HTMLElement;
	readonly #playCount: HTMLOutputElement;
	readonly #prev: HTMLButtonElement;
	readonly #next: HTMLButtonElement;
	readonly #offHost: (() => void)[] = [];
	#play: PlayView | null = null;
	/** A canvas.play of the host that came before the canvas loaded. */
	#pendingPlay: { board?: string } | null = null;
	/** The frames of the first sync after show() that did not load yet. null until that sync. */
	#firstFrames: Set<HTMLIFrameElement> | null = null;
	#framesDone = false;
	#framesWaiters: (() => void)[] = [];
	#gesture: { scale: number; at: { x: number; y: number } } | null = null;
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
			button(doc, "Play", "Play the boards", () => this.play()),
		);
		this.#layer = el(doc, "div", "pl");
		this.#layer.hidden = true;
		this.#layer.tabIndex = -1;
		this.#layer.setAttribute("role", "region");
		this.#layer.setAttribute("aria-label", "Play");
		const bar = el(doc, "div", "pb");
		const back = button(doc, "Back to the canvas", "Back to the canvas", () => this.stop(), "bk");
		back.title = "Back to the canvas (Esc)";
		back.insertAdjacentHTML("afterbegin", ARROW);
		this.#playTitle = el(doc, "span", "pt");
		this.#playCount = doc.createElement("output");
		this.#prev = button(doc, "‹", "Previous board", () => this.step(-1));
		this.#next = button(doc, "›", "Next board", () => this.step(1));
		bar.append(
			back,
			this.#playTitle,
			el(doc, "span", "sp"),
			this.#playCount,
			this.#prev,
			this.#next,
			button(doc, "↺", "Restart from the first board", () => this.restart()),
		);
		this.#stage = el(doc, "div", "ps");
		this.#layer.append(bar, this.#stage);
		this.#root.replaceChildren(style, this.#vp, zc, this.#layer);
		this.#listen();
		this.#resize = new ResizeObserver(() => {
			this.#measure();
			this.#placePlay();
		});
		this.#resize.observe(this.#vp);
		this.#resize.observe(this.#stage);
		const bridge = this.#bridge;
		if (bridge) {
			this.#offHost.push(
				bridge.on("canvas.play", (d) =>
					this.#hostPlay(typeof d?.board === "string" ? d.board : undefined),
				),
				bridge.on("canvas.stop", () => {
					this.#pendingPlay = null;
					this.stop();
				}),
			);
		}
		doc.defaultView?.addEventListener("message", this.#onBoardMessage);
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

	/** The board in Play, or null. */
	get playing(): string | null {
		return this.#play?.path ?? null;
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
		this.#firstFrames = null;
		this.#framesDone = false;
		this.#endPlay();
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
			// A sibling, not a child: no button inside role=button. Tab keeps one stop for each board.
			const play = button(doc, "▶ Play", `Play from ${title}`, () => this.play(path), "pp");
			play.tabIndex = -1;
			place(play, spec.x + spec.w, spec.y);
			nodes.push(board, play);
			this.#labels.set(path, label);
			this.#boards.set(path, { path, spec, el: board, play, frame: null });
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

	/**
	 * Starts Play at a board, or at the first board in order. During Play it moves to that board.
	 * An unknown board, or a canvas that is not ready, does nothing.
	 */
	play(path?: string): void {
		this.#playAt(path, false, false);
	}

	/** Ends Play. The camera stays, and the last board gets the focus. */
	stop(): void {
		const last = this.#play?.path;
		if (!this.#endPlay() || last === undefined) return;
		this.#syncFrames();
		this.#boards.get(last)?.el.focus();
		this.#bridge?.emit("canvas.close", undefined);
	}

	/** Moves Play to the next or the previous board. It does nothing at the ends. */
	step(by: 1 | -1): void {
		if (!this.#play) return;
		const order = boardOrder(this.#doc);
		const next = order[order.indexOf(this.#play.path) + by];
		if (next !== undefined) this.play(next);
	}

	/** Shows the first board in a new frame, also when Play is on it. */
	restart(): void {
		this.#playAt(boardOrder(this.#doc)[0], false, true);
	}

	/** Resolves when each frame of the first sync after show() loaded, or at the timeout. */
	framesLoaded(timeoutMs = 3000): Promise<void> {
		if (this.#framesDone) return Promise.resolve();
		return new Promise((resolve) => {
			const done = () => {
				clearTimeout(timer);
				resolve();
			};
			const timer = setTimeout(done, timeoutMs);
			this.#framesWaiters.push(done);
		});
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
		for (const off of this.#offHost.splice(0)) off();
		this.#host.ownerDocument.defaultView?.removeEventListener("message", this.#onBoardMessage);
		this.#endPlay();
		this.#root.replaceChildren();
	}

	#setState(state: CanvasState, message = ""): void {
		this.#host.setAttribute("data-state", state);
		this.#host.setAttribute("aria-busy", String(state === "loading"));
		this.#status.textContent = message;
		if (state === "error") this.#status.setAttribute("role", "alert");
		else this.#status.removeAttribute("role");
		if (state === "loading") return;
		// No frames come for a canvas that did not load.
		if (state !== "ready") {
			this.#firstFrames = new Set();
			this.#checkFrames();
		}
		const pending = this.#pendingPlay;
		this.#pendingPlay = null;
		if (pending) this.#playAt(pending.board, true, false);
	}

	#hostPlay(board: string | undefined): void {
		if (this.state === "loading") this.#pendingPlay = { board };
		else this.#playAt(board, true, false);
	}

	/**
	 * Shows a board in Play. A board that the host asked for and that is not on the canvas sends
	 * canvas.close, so that the host clears its address.
	 */
	#playAt(path: string | undefined, fromHost: boolean, fresh: boolean): void {
		const p = path ?? boardOrder(this.#doc)[0];
		const b = p === undefined ? undefined : this.#boards.get(p);
		if (!b || this.state !== "ready") {
			if (!fromHost) return;
			if (this.#play) this.stop();
			else this.#bridge?.emit("canvas.close", undefined);
			return;
		}
		const starting = !this.#play;
		if (this.#play?.path !== b.path || fresh) this.#showInStage(b, this.boardURL(b.path).href);
		const order = boardOrder(this.#doc);
		const i = order.indexOf(b.path);
		const title = b.spec.title || b.path;
		this.#playTitle.textContent = title;
		this.#playTitle.title = title;
		this.#playCount.value = `${i + 1} of ${order.length}`;
		this.#prev.disabled = i <= 0;
		this.#next.disabled = i >= order.length - 1;
		if (starting) {
			this.#layer.hidden = false;
			this.#syncFrames();
			this.#placePlay();
		}
		const active = this.#root.activeElement;
		if (!active || !this.#layer.contains(active)) this.#layer.focus({ preventScroll: true });
		this.#bridge?.emit("canvas.open", { board: b.path });
	}

	/** Puts a new frame with the URL in the stage, at the size of the board, and removes the old one. */
	#showInStage(b: BoardView, src: string): void {
		const f = this.#frame(b.spec, src);
		f.classList.add("ld");
		this.#stage.classList.add("ld");
		f.addEventListener(
			"load",
			() => {
				f.classList.remove("ld");
				if (this.#play?.frame === f) this.#stage.classList.remove("ld");
			},
			{ once: true },
		);
		this.#play?.frame.remove();
		this.#play = { path: b.path, frame: f };
		this.#stage.append(f);
		this.#placePlay();
	}

	/** Hides the Play layer. Returns false when Play was not on. */
	#endPlay(): boolean {
		if (!this.#play) return false;
		this.#play.frame.remove();
		this.#play = null;
		this.#stage.classList.remove("ld");
		this.#layer.hidden = true;
		return true;
	}

	/** Scales and centers the frame of Play in the stage. */
	#placePlay(): void {
		const p = this.#play;
		const spec = p && (this.#doc.boards[p.path] as BoardSpec | undefined);
		if (!p || !spec) return;
		const r = this.#stage.getBoundingClientRect();
		if (r.width === 0 || r.height === 0) return;
		const s = playScale(spec, { w: r.width, h: r.height }, PLAY_PAD);
		p.frame.style.left = `${(r.width - spec.w * s) / 2}px`;
		p.frame.style.top = `${(r.height - spec.h * s) / 2}px`;
		p.frame.style.transform = `scale(${s})`;
	}

	#frame(spec: BoardSpec, src: string): HTMLIFrameElement {
		const f = this.#host.ownerDocument.createElement("iframe");
		f.setAttribute("sandbox", "allow-scripts");
		f.setAttribute("referrerpolicy", "no-referrer");
		f.title = spec.title || "Board";
		f.width = String(spec.w);
		f.height = String(spec.h);
		// The src goes before the frame is in the document, so the load adds no history entry.
		f.src = src;
		return f;
	}

	/** The events that board.js in the frame of Play posts. */
	readonly #onBoardMessage = (e: MessageEvent): void => {
		const p = this.#play;
		const m = e.data as { v?: unknown; type?: unknown; name?: unknown; data?: unknown } | null;
		if (!p || e.source !== p.frame.contentWindow || m?.v !== PROTOCOL || m.type !== "event") return;
		const data = m.data as { by?: unknown; href?: unknown } | undefined;
		if (m.name === "canvas.close") this.stop();
		else if (m.name === "canvas.step" && (data?.by === 1 || data?.by === -1)) this.step(data.by);
		else if (m.name === "canvas.link" && typeof data?.href === "string") this.#link(data.href);
	};

	/** A link in a board: a board moves Play, and another file of the bundle shows in the stage. */
	#link(href: string): void {
		const board = boardOfUrl(this.#doc, href, this.#base);
		if (board) {
			this.play(board);
			return;
		}
		const b = this.#play && this.#boards.get(this.#play.path);
		let url: URL;
		try {
			url = new URL(href);
		} catch {
			return;
		}
		if (b && url.href.startsWith(new URL("./", this.#base).href)) this.#showInStage(b, url.href);
	}

	#checkFrames(): void {
		if (this.#framesDone || !this.#firstFrames || this.#firstFrames.size > 0) return;
		this.#framesDone = true;
		for (const done of this.#framesWaiters.splice(0)) done();
	}

	#frameGone(f: HTMLIFrameElement): void {
		this.#firstFrames?.delete(f);
		this.#checkFrames();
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
		for (const [path, label] of this.#labels) {
			label.hidden = hide.has(path);
			this.#boards.get(path)?.play.classList.toggle("hd", label.hidden);
		}
	}

	#scheduleFrames(): void {
		this.#clearFrameTimer();
		this.#frameTimer = setTimeout(() => this.#syncFrames(), FRAME_DELAY_MS);
	}

	#clearFrameTimer(): void {
		if (this.#frameTimer !== null) clearTimeout(this.#frameTimer);
		this.#frameTimer = null;
	}

	/**
	 * Mounts a frame on each visible board that is wide enough, up to the limit, nearest the
	 * middle first. During Play no board shows a frame.
	 */
	#syncFrames(): void {
		this.#clearFrameTimer();
		const c = this.#camera;
		const mid = { x: this.#view.w / 2, y: this.#view.h / 2 };
		const dist = (p: string) => {
			const r = toScreen(c, this.#doc.boards[p] as BoardSpec);
			return Math.hypot(r.x + r.w / 2 - mid.x, r.y + r.h / 2 - mid.y);
		};
		const live = new Set(
			this.#play
				? []
				: visibleBoards(this.#doc, c, this.#view)
						.filter((p) => (this.#doc.boards[p] as BoardSpec).w * c.zoom >= this.#minFrameWidth)
						.sort((a, b) => dist(a) - dist(b))
						.slice(0, this.#maxFrames),
		);
		const added = new Set<HTMLIFrameElement>();
		for (const b of this.#boards.values()) {
			if (live.has(b.path) && !b.frame) {
				const f = this.#frame(b.spec, this.boardURL(b.path).href);
				f.tabIndex = -1;
				f.classList.add("ld");
				b.el.classList.add("ld");
				f.addEventListener(
					"load",
					() => {
						f.classList.remove("ld");
						if (b.frame === f) b.el.classList.remove("ld");
						this.#frameGone(f);
					},
					{ once: true },
				);
				b.el.insertBefore(f, b.el.lastChild);
				b.frame = f;
				added.add(f);
			} else if (!live.has(b.path) && b.frame) {
				const f = b.frame;
				f.remove();
				b.frame = null;
				b.el.classList.remove("ld");
				this.#frameGone(f);
			}
		}
		if (this.#firstFrames === null && this.state === "ready") {
			this.#firstFrames = added;
			this.#checkFrames();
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
				// A pinch in Safari sends gesture events and Ctrl wheel events. The gesture wins.
				if (this.#gesture && (e.ctrlKey || e.metaKey)) return;
				const a = wheelAction(e, this.#view.h);
				if ("zoom" in a) this.zoomBy(a.zoom, this.#point(e));
				else this.panBy(a.dx, a.dy);
			},
			{ passive: false },
		);
		vp.addEventListener("gesturestart", (e) => {
			e.preventDefault();
			this.#gesture = { scale: 1, at: this.#point(e as WebKitGestureEvent) };
		});
		vp.addEventListener("gesturechange", (e) => {
			const g = this.#gesture;
			const scale = (e as WebKitGestureEvent).scale;
			if (!g || !(scale > 0)) return;
			e.preventDefault();
			this.zoomBy(scale / g.scale, g.at);
			g.scale = scale;
		});
		vp.addEventListener("gestureend", () => {
			this.#gesture = null;
		});
		// The page does not zoom during Play.
		const layer = this.#layer;
		layer.addEventListener(
			"wheel",
			(e) => {
				if (e.ctrlKey || e.metaKey) e.preventDefault();
			},
			{ passive: false },
		);
		layer.addEventListener("gesturestart", (e) => e.preventDefault());
		layer.addEventListener("keydown", (e) => this.#playKey(e));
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
			if (path) this.play(path);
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
		if (e.key === "Enter" && path) this.play(path);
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

	/** The keys of Play. A key in the frame of a board does not come here: board.js posts it. */
	#playKey(e: KeyboardEvent): void {
		if (e.key === "Escape") this.stop();
		else if (e.key === "ArrowLeft") this.step(-1);
		else if (e.key === "ArrowRight") this.step(1);
		else return;
		e.preventDefault();
	}
}

function el(doc: Document, tag: string, cls: string): HTMLElement {
	const e = doc.createElement(tag);
	e.className = cls;
	return e;
}

function button(
	doc: Document,
	text: string,
	label: string,
	fn: () => void,
	cls = "",
): HTMLButtonElement {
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
		void viewer.load().then(async () => {
			if (viewer.title) document.title = viewer.title;
			await viewer.framesLoaded();
			window.trebi?.ready();
		});
	}
}
