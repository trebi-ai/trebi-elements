import { Highlights } from "../markdown/anchor";
import type { Piece } from "../markdown/markdown";
import type { BlockImage, CommentRecord } from "../runtime/protocol";
import { messageOf, type State, TElement } from "./base";
import { isSnapshottable, settled } from "./snapshot";

const STYLE = `
:host { display: block; line-height: 1.54; }
[part="content"] { display: flex; flex-direction: column; gap: 8px; min-width: 0; overflow-wrap: anywhere; }
[part="content"] > * { margin: 0; }
h1 { font-size: 20px; font-weight: 600; line-height: 28px; letter-spacing: -0.3px; }
h2, h3 { font-size: 15px; font-weight: 600; line-height: 22px; }
h4, h5, h6 { font-size: 13px; font-weight: 600; }
strong, b { font-weight: 600; }
ul, ol { padding-left: 16px; }
a { color: var(--t-primary); text-underline-offset: 2px; }
code { font: 12px var(--t-font-mono); }
pre { overflow: auto; background: var(--t-muted); border-radius: 6px; padding: 8px; font: 12px/16px var(--t-font-mono); }
blockquote { background: var(--t-muted); border-radius: 6px; padding: 8px 12px; color: var(--t-muted-foreground); }
blockquote > :first-child { margin-top: 0; }
blockquote > :last-child { margin-bottom: 0; }
hr { border: 0; border-top: 1px solid var(--t-border); width: 100%; }
img { max-width: 100%; height: auto; border-radius: 6px; }
[part="table"] { overflow-x: auto; }
table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 12px; line-height: 16px; }
th, td { border: 1px solid var(--t-border); padding: 4px 8px; text-align: left; vertical-align: top; }
th { background: var(--t-muted); font-weight: 500; }
mark[part="anchor"] { background: color-mix(in oklch, var(--t-wait) 25%, transparent); color: inherit; border-radius: 3px; cursor: pointer; }
t-chart[data-block], t-kpi[data-block], t-bars[data-block], t-ask[data-block] { border: 1px solid var(--t-border); border-radius: 10px; padding: 12px 14px; }
[data-block] { scroll-margin-top: 16px; }
[part="kpi-row"] { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
[data-commented] { outline: 2px solid color-mix(in oklch, var(--t-wait) 55%, transparent); outline-offset: 2px; }
slot[hidden], [part="state"][hidden] { display: none !important; }
[part="block-error"] { border: 1px solid var(--t-fail); border-radius: 8px; padding: 10px 12px; font-size: 13px; color: var(--t-fail); }
`;

/**
 * Markdown with live blocks. The text comes from the markdown property, the src attribute
 * (a path next to the page), or a child script of type text/markdown. The HTML passes a
 * sanitizer. A fence ```t-chart #revenue with a JSON body makes <t-chart data-block="revenue">.
 *
 * With the comments capability, an open comment shows on its quote or its block. A click on a
 * comment, or on a block, sends the event comment.focus to the host.
 *
 * A child [data-prerender] (the text that the daemon renders) shows in place of the skeleton
 * until the Markdown is drawn.
 */
export class TMarkdown extends TElement {
	static observedAttributes = ["src"];

	#markdown: string | null = null;
	#comments: CommentRecord[] = [];
	#commentsOn = false;
	#highlights: Highlights;
	#offChanged: (() => void) | null = null;
	readonly #slot: HTMLSlotElement;

	constructor() {
		super(STYLE);
		this.#highlights = new Highlights(this.content);
		this.content.addEventListener("click", (e) => this.#click(e));
		this.#slot = document.createElement("slot");
		this.shadow.append(this.#slot);
		this.#prerender(null);
	}

	get markdown(): string | null {
		return this.#markdown;
	}

	/** The Markdown text. It wins over src and over the child script. */
	set markdown(text: string | null) {
		this.#markdown = text;
		if (this.isConnected) this.schedule();
	}

	get comments(): CommentRecord[] {
		return this.#comments;
	}

	/** The comments to show. The capability sets them too. */
	set comments(list: CommentRecord[]) {
		this.#comments = list;
		this.#highlights.apply(list);
	}

	protected override show(state: State, message = ""): void {
		super.show(state, message);
		this.#prerender(state);
	}

	/** Shows the prerendered text while the element has no state yet or loads. */
	#prerender(state: State | null): void {
		const on =
			(state === null || state === "loading") &&
			this.querySelector(":scope > [data-prerender]") !== null;
		this.#slot.hidden = !on;
		this.status.hidden = on;
	}

	/**
	 * Waits until the Markdown is drawn and each block leaves the loading state. It resolves at
	 * the timeout too.
	 */
	async settled(timeoutMs = 10_000): Promise<void> {
		const end = Date.now() + timeoutMs;
		await settled(this, timeoutMs);
		// t-dataset and t-query have no state.
		const blocks = [...this.content.querySelectorAll("[data-block]")].filter(
			(el) => el.localName !== "t-dataset" && el.localName !== "t-query",
		);
		await Promise.all(blocks.map((el) => settled(el, Math.max(0, end - Date.now()))));
	}

	protected override disconnected(): void {
		this.#offChanged?.();
		this.#offChanged = null;
	}

	protected async load(gen: number): Promise<void> {
		this.show("loading");
		const text = await this.#text();
		if (!this.current(gen)) return;
		if (text.trim() === "") {
			this.show("empty", "No content");
			return;
		}
		const { MarkdownRenderer } = await import("../markdown/markdown");
		if (!this.current(gen)) return;
		this.content.replaceChildren(...this.#nodes(new MarkdownRenderer().render(text)));
		this.show("ready");
		this.#highlights.apply(this.#comments);
		this.dispatchEvent(new Event("draw"));
		void this.#followComments(gen);
	}

	async #text(): Promise<string> {
		if (this.#markdown !== null) return this.#markdown;
		const src = this.getAttribute("src");
		if (src) {
			const res = await fetch(new URL(src, this.ownerDocument.baseURI));
			if (!res.ok) throw new Error(`Could not read ${src} (${res.status})`);
			return res.text();
		}
		return this.querySelector('script[type="text/markdown"]')?.textContent ?? "";
	}

	/** The nodes of the pieces. Two or more adjacent t-kpi blocks share one kpi-row. */
	#nodes(pieces: Piece[]): Node[] {
		const out: Node[] = [];
		let kpis: Node[] = [];
		const flush = () => {
			if (kpis.length >= 2) {
				const row = document.createElement("div");
				row.setAttribute("part", "kpi-row");
				row.append(...kpis);
				out.push(row);
			} else out.push(...kpis);
			kpis = [];
		};
		for (const p of pieces) {
			const node = this.#node(p);
			if (p.kind === "element" && p.name === "t-kpi") kpis.push(node);
			else {
				flush();
				out.push(node);
			}
		}
		flush();
		return out;
	}

	#node(p: Piece): Node {
		if (p.kind === "html") {
			// A wide table scrolls in its own box.
			for (const table of p.fragment.querySelectorAll("table")) {
				const box = document.createElement("div");
				box.setAttribute("part", "table");
				table.replaceWith(box);
				box.append(table);
			}
			return p.fragment;
		}
		if (p.kind === "error") return this.#error(p.message);
		const el = document.createElement(p.name);
		for (const [k, v] of Object.entries(p.attrs)) el.setAttribute(k, v);
		if (p.id) el.setAttribute("data-block", p.id);
		if (p.text !== undefined) el.textContent = p.text;
		return el;
	}

	#error(message: string): HTMLElement {
		const box = document.createElement("div");
		box.setAttribute("part", "block-error");
		box.setAttribute("role", "alert");
		box.textContent = message;
		return box;
	}

	/** Reads the comments when the page declares the capability. Without it, nothing shows. */
	async #followComments(gen: number): Promise<void> {
		const trebi = window.trebi;
		if (!trebi) return;
		try {
			const cap = await trebi.use("comments");
			if (!cap || !this.current(gen)) return;
			this.#commentsOn = true;
			const read = async () => {
				try {
					this.comments = await cap.list();
				} catch (err) {
					console.warn(`t-markdown: ${messageOf(err)}`);
				}
			};
			this.#offChanged?.();
			this.#offChanged = trebi.on("comments.changed", () => void read());
			await read();
		} catch {
			// No comments here: the host did not declare them, or there is no host.
		}
	}

	#click(e: Event): void {
		if (!this.#commentsOn) return;
		const target = e.target as Element | null;
		const mark = target?.closest("mark[data-comment]");
		if (mark) {
			window.trebi?.emit("comment.focus", { comment: mark.getAttribute("data-comment") ?? "" });
			return;
		}
		const block = target?.closest("[data-block]")?.getAttribute("data-block");
		if (block) window.trebi?.emit("comment.focus", { block });
	}

	/**
	 * An image for each block that can draw one, by block id. `ids` limits it. A block with no
	 * image (a table) is not in the result: the export uses its data.
	 */
	async snapshot(ids?: string[]): Promise<Record<string, BlockImage>> {
		await settled(this);
		const images: Record<string, BlockImage> = {};
		for (const el of this.content.querySelectorAll("[data-block]")) {
			const id = el.getAttribute("data-block") ?? "";
			if (ids && !ids.includes(id)) continue;
			if (!isSnapshottable(el)) continue;
			const image = await el.snapshot();
			if (image) images[id] = image;
		}
		return images;
	}
}
