import {
	type ChartSpec,
	initChart,
	loadChartModules,
	markOf,
	mergeOption,
	queryFor,
	readChartTheme,
	toEChartsOption,
	validateChartSpec,
} from "../chart";
import type { DataSource } from "../data/store";
import type { Row, RowSet } from "../data/types";
import type { DataReader } from "../runtime/capabilities";
import type { BlockImage } from "../runtime/protocol";
import { resolveSource } from "./base";
import { type Snapshottable, settled } from "./snapshot";

type ChartInstance = Awaited<ReturnType<typeof initChart>>;
type State = "loading" | "empty" | "error" | "offline" | "ready";

const DEFAULT_HEIGHT = "280px";

const STYLE = `
:host { display: block; min-width: 0; color: var(--t-foreground); font-family: var(--t-font-sans); }
[part="frame"] { position: relative; width: 100%; }
[part="chart"] { position: absolute; inset: 0; }
[part="state"] { position: absolute; inset: 0; display: none; align-items: center; justify-content: center; padding: 16px; box-sizing: border-box; text-align: center; font-size: 13px; color: var(--t-muted-foreground); }
:host([data-state="loading"]) [part="state"],
:host([data-state="empty"]) [part="state"],
:host([data-state="error"]) [part="state"],
:host([data-state="offline"]) [part="state"] { display: flex; }
:host([data-state="loading"]) [part="chart"],
:host([data-state="empty"]) [part="chart"],
:host([data-state="error"]) [part="chart"],
:host([data-state="offline"]) [part="chart"] { visibility: hidden; }
:host([data-state="error"]) [part="state"] { color: var(--t-fail); }
[part="skeleton"] { width: 100%; height: 100%; border-radius: var(--t-radius, 8px); background: var(--t-muted); animation: pulse 1.4s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: 0.55; } }
@media (prefers-reduced-motion: reduce) { [part="skeleton"] { animation: none; } }
`;

function json(text: string | null, what: string): unknown {
	if (text === null || text.trim() === "") return undefined;
	try {
		return JSON.parse(text);
	} catch (err) {
		throw new Error(`${what} is not valid JSON: ${(err as Error).message}`);
	}
}

/** The series form to load: the mark of the spec, or all forms for a raw option. */
const formOf = (spec: ChartSpec | null, raw: unknown) =>
	spec && !spec.option && !raw ? markOf(spec) : "all";

const isOffline = (err: unknown) =>
	err instanceof TypeError || (typeof navigator !== "undefined" && navigator.onLine === false);

/**
 * A chart of a dataset. The spec is trebi-chart/1, in the spec attribute or in a child
 * script of type application/json. The option attribute is a raw ECharts option that wins.
 * The element sends a `draw` event after each draw.
 */
export class TChart extends HTMLElement implements Snapshottable {
	static observedAttributes = ["data", "spec", "option", "height", "values"];

	/** Reads the rows. When unset, the chart reads the dataset or query that the data attribute names. */
	reader: DataReader | null = null;

	readonly #frame: HTMLElement;
	readonly #canvas: HTMLElement;
	readonly #state: HTMLElement;
	#chart: ChartInstance | null = null;
	#spec: ChartSpec | null = null;
	#rows: RowSet | null = null;
	#gen = 0;
	#queued = false;
	#redrawQueued = false;
	#resize: ResizeObserver | null = null;
	#watch: MutationObserver | null = null;
	#theme: MutationObserver | null = null;
	#offTheme: (() => void) | null = null;
	#scheme: MediaQueryList | null = null;
	readonly #onScheme = () => this.#redraw();
	#source: DataSource | null = null;
	readonly #onSource = () => this.#schedule();

	constructor() {
		super();
		const root = this.attachShadow({ mode: "open" });
		const style = document.createElement("style");
		style.textContent = STYLE;
		this.#frame = document.createElement("div");
		this.#frame.setAttribute("part", "frame");
		this.#frame.setAttribute("role", "img");
		this.#canvas = document.createElement("div");
		this.#canvas.setAttribute("part", "chart");
		this.#state = document.createElement("div");
		this.#state.setAttribute("part", "state");
		this.#frame.append(this.#canvas, this.#state);
		root.append(style, this.#frame);
		this.#applyHeight();
	}

	connectedCallback(): void {
		this.#resize = new ResizeObserver(() => this.#chart?.resize());
		this.#resize.observe(this.#frame);
		this.#watch = new MutationObserver(() => this.#schedule());
		this.#watch.observe(this, { childList: true, characterData: true, subtree: true });
		this.#theme = new MutationObserver(() => this.#redraw());
		this.#theme.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["data-theme"],
		});
		this.#offTheme = window.trebi?.onTheme(() => this.#redraw()) ?? null;
		this.#scheme = window.matchMedia("(prefers-color-scheme: dark)");
		this.#scheme.addEventListener("change", this.#onScheme);
		this.#schedule();
	}

	disconnectedCallback(): void {
		this.#gen++;
		this.#resize?.disconnect();
		this.#watch?.disconnect();
		this.#theme?.disconnect();
		this.#offTheme?.();
		this.#scheme?.removeEventListener("change", this.#onScheme);
		this.#follow(null);
		this.#resize = this.#watch = this.#theme = this.#offTheme = this.#scheme = null;
		this.#chart?.dispose();
		this.#chart = null;
	}

	attributeChangedCallback(name: string): void {
		if (name === "height") this.#applyHeight();
		else if (this.isConnected) this.#schedule();
	}

	/** Reads the rows again and draws again. */
	refresh(): Promise<void> {
		return this.#run();
	}

	/** The chart as a PNG on the panel color. It is null until the chart is drawn. */
	async snapshot(): Promise<BlockImage | null> {
		if ((await settled(this)) !== "ready" || !this.#chart) return null;
		const url = this.#chart.getDataURL({
			type: "png",
			pixelRatio: 2,
			backgroundColor: readChartTheme(this).tooltipBg,
		});
		return { png: url.slice(url.indexOf(",") + 1) };
	}

	#applyHeight(): void {
		const h = this.getAttribute("height")?.trim();
		this.#frame.style.height = !h ? DEFAULT_HEIGHT : /^\d+(\.\d+)?$/.test(h) ? `${h}px` : h;
	}

	#show(state: State, message = ""): void {
		this.setAttribute("data-state", state);
		this.#state.replaceChildren();
		this.#state.removeAttribute("role");
		if (state === "loading") {
			const sk = document.createElement("div");
			sk.setAttribute("part", "skeleton");
			this.#state.append(sk);
			return;
		}
		if (state === "ready") return;
		const text = document.createElement("span");
		text.setAttribute("part", "message");
		text.textContent = message;
		this.#state.append(text);
		if (state === "error") this.#state.setAttribute("role", "alert");
	}

	#schedule(): void {
		if (this.#queued) return;
		this.#queued = true;
		queueMicrotask(() => {
			this.#queued = false;
			void this.#run();
		});
	}

	// Several signals can come for one change of theme. One draw answers them all.
	#redraw(): void {
		if (this.#redrawQueued) return;
		this.#redrawQueued = true;
		setTimeout(() => {
			this.#redrawQueued = false;
			if (this.#chart && (this.#rows || this.#rawOnly())) void this.#draw(this.#gen);
		}, 0);
	}

	#rawOnly(): boolean {
		return !this.#spec && this.getAttribute("option") !== null;
	}

	#readSpec(): ChartSpec | null {
		const attr = this.getAttribute("spec");
		let text = attr;
		if (attr === null) {
			text = this.querySelector('script[type="application/json"]')?.textContent ?? null;
		}
		const raw = json(text, "The chart spec");
		if (raw === undefined) return null;
		const res = validateChartSpec(raw);
		if (!res.ok) {
			throw new Error(res.errors.map((e) => `${e.path || "/"} ${e.message}`).join("; "));
		}
		return res.spec;
	}

	async #run(): Promise<void> {
		const gen = ++this.#gen;
		this.#rows = null;
		try {
			this.#spec = this.#readSpec();
			if (!this.#spec && !this.#rawOnly()) {
				this.#show("empty", "No chart spec");
				return;
			}
			if (this.#spec) {
				this.#show("loading");
				this.#preload(this.#spec);
				const rows = await this.#fetch(this.#spec);
				if (gen !== this.#gen) return;
				this.#rows = rows;
				if (rows.rows.length === 0) {
					this.#show("empty", "No data");
					return;
				}
			}
			await this.#draw(gen);
		} catch (err) {
			if (gen !== this.#gen) return;
			if (isOffline(err)) this.#show("offline", "You are offline");
			else this.#show("error", err instanceof Error ? err.message : String(err));
		}
	}

	/** Starts the chart modules while the rows load. #draw waits for the same promise. */
	#preload(spec: ChartSpec): void {
		try {
			const raw = json(this.getAttribute("option"), "The option attribute");
			loadChartModules(formOf(spec, raw)).catch(() => {});
		} catch {
			// #draw shows the fault of a bad option.
		}
	}

	async #fetch(spec: ChartSpec): Promise<RowSet> {
		const values = json(this.getAttribute("values"), "The values attribute");
		if (values !== undefined) {
			if (!Array.isArray(values)) throw new Error("The values attribute must be a list of rows");
			return { columns: [], rows: values as Row[], version: 0, asOf: "" };
		}
		const name = this.getAttribute("data") ?? spec.data;
		if (!name) throw new Error("The chart has no data: set the data attribute or data in the spec");
		if (this.reader) return (await this.reader.rows(name, queryFor(spec))) as RowSet;
		const source = resolveSource(this, name);
		this.#follow(source);
		return source.query(queryFor(spec));
	}

	#follow(source: DataSource | null): void {
		if (source === this.#source) return;
		this.#source?.removeEventListener("change", this.#onSource);
		this.#source = source;
		source?.addEventListener("change", this.#onSource);
	}

	async #draw(gen: number): Promise<void> {
		try {
			const spec = this.#spec;
			const raw = json(this.getAttribute("option"), "The option attribute") as
				| Record<string, unknown>
				| undefined;
			await loadChartModules(formOf(spec, raw));
			if (gen !== this.#gen) return;
			if (!this.#chart) {
				const chart = await initChart(this.#canvas);
				if (gen !== this.#gen) {
					chart.dispose();
					return;
				}
				this.#chart = chart;
			}
			let option = {};
			if (spec && this.#rows) option = toEChartsOption(spec, this.#rows, readChartTheme(this));
			if (raw) option = mergeOption(option, raw);
			if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
				option = mergeOption(option, { animation: false });
			}
			this.#frame.setAttribute("aria-label", spec?.title ?? "Chart");
			this.#show("ready");
			this.#chart.setOption(option, { notMerge: true });
			this.#chart.resize();
			this.dispatchEvent(new Event("draw"));
		} catch (err) {
			if (gen !== this.#gen) return;
			this.#show("error", err instanceof Error ? err.message : String(err));
		}
	}
}
