import type { Anchor } from "../runtime/protocol";

const BLOCKS = "p,li,h1,h2,h3,h4,h5,h6,td,th,blockquote,pre,figcaption,div,summary";
// Characters that Markdown source has and the rendered text does not.
const MARKUP = /[*_`~]/g;

interface Run {
	node: Text;
	start: number;
}

/**
 * The text of a rendered document, with the map from an offset to a text node. Text inside a
 * block element (a chart, a table) is not part of it. Blocks are apart by a line break.
 */
export class TextIndex {
	readonly text: string;
	readonly #runs: Run[] = [];

	constructor(root: ParentNode) {
		const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT, {
			acceptNode: (n) =>
				n.parentElement?.closest("[data-block]")
					? NodeFilter.FILTER_REJECT
					: NodeFilter.FILTER_ACCEPT,
		});
		let text = "";
		let last: Element | null = null;
		for (let n = walker.nextNode(); n; n = walker.nextNode()) {
			const block = n.parentElement?.closest(BLOCKS) ?? null;
			if (last && block !== last) text += "\n";
			last = block;
			this.#runs.push({ node: n as Text, start: text.length });
			text += n.textContent ?? "";
		}
		this.text = text;
	}

	/** The range of the anchor quote in the text, or null. A prefix or suffix picks one of equal quotes. */
	find(a: Anchor): [number, number] | null {
		if (!a.quote) return null;
		const quote = this.text.includes(a.quote) ? a.quote : a.quote.replace(MARKUP, "");
		if (!quote) return null;
		let best: [number, number] | null = null;
		let score = -1;
		for (let at = this.text.indexOf(quote); at >= 0; at = this.text.indexOf(quote, at + 1)) {
			const end = at + quote.length;
			const s =
				(a.prefix && this.text.slice(0, at).endsWith(a.prefix.replace(MARKUP, "")) ? 1 : 0) +
				(a.suffix && this.text.slice(end).startsWith(a.suffix.replace(MARKUP, "")) ? 1 : 0);
			if (s > score) {
				best = [at, end];
				score = s;
			}
			if (s === (a.prefix ? 1 : 0) + (a.suffix ? 1 : 0)) break;
		}
		return best;
	}

	/** Wraps the range in `mark` elements, one for each text node. It returns them. */
	mark(range: [number, number], id: string): HTMLElement[] {
		const [from, to] = range;
		const marks: HTMLElement[] = [];
		// Go backwards, so that a split does not move the runs that are still to do.
		for (const run of [...this.#runs].reverse()) {
			const len = run.node.length;
			const a = Math.max(from, run.start) - run.start;
			const b = Math.min(to, run.start + len) - run.start;
			if (a >= b) continue;
			const r = document.createRange();
			r.setStart(run.node, a);
			r.setEnd(run.node, b);
			const m = document.createElement("mark");
			m.setAttribute("part", "anchor");
			m.setAttribute("data-comment", id);
			r.surroundContents(m);
			marks.unshift(m);
		}
		return marks;
	}
}

/** Puts the open comments on a rendered document. A resolved or orphaned comment shows nothing. */
export class Highlights {
	constructor(private readonly root: ParentNode) {}

	apply(comments: { id: string; anchor: Anchor; state: string; orphaned?: boolean }[]): void {
		this.clear();
		const live = comments.filter((c) => c.state !== "resolved" && !c.orphaned);
		for (const c of live) {
			if (c.anchor.block && !c.anchor.quote) {
				this.root
					.querySelector(`[data-block="${CSS.escape(c.anchor.block)}"]`)
					?.setAttribute("data-commented", c.id);
			}
		}
		// One index for all quotes would go stale after the first split. Rebuild it for each.
		for (const c of live) {
			if (!c.anchor.quote) continue;
			const index = new TextIndex(this.root);
			const range = index.find(c.anchor);
			if (range) index.mark(range, c.id);
		}
	}

	clear(): void {
		for (const el of Array.from(this.root.querySelectorAll("[data-commented]"))) {
			el.removeAttribute("data-commented");
		}
		for (const m of Array.from(this.root.querySelectorAll("mark[data-comment]"))) {
			m.replaceWith(...Array.from(m.childNodes));
		}
		(this.root as Node).normalize();
	}
}
