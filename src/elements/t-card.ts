import { TElement } from "./base";
import { toneOf, toneRules } from "./tone";

const STYLE = `
:host { display: block; }
[part="card"] { --tone: var(--t-muted-foreground); display: flex; flex-wrap: wrap; gap: 14px; padding: 12px 14px; border: 1px solid var(--t-border); border-left: 3px solid var(--tone); border-radius: 10px; background: var(--t-panel); }
${toneRules('[part="card"]', "--tone")}
[part="image"] { flex: none; width: 120px; height: 90px; object-fit: cover; border-radius: 6px; background: var(--t-muted); }
[part="main"] { flex: 1 1 240px; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
[part="head"] { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
[part="heading"] { flex: 1 1 auto; min-width: 0; font-size: 15px; font-weight: 600; line-height: 1.35; }
[part="heading"] a { color: inherit; text-decoration: none; }
[part="heading"] a:hover { color: var(--t-primary); text-decoration: underline; }
[part="badge"], [part="tag"] { flex: none; font-size: 11px; font-weight: 500; line-height: 18px; padding: 0 8px; border-radius: 999px; white-space: nowrap; }
[part="badge"] { color: var(--tone); background: color-mix(in oklch, var(--tone) 16%, transparent); }
[part="tag"] { color: var(--t-muted-foreground); background: var(--t-muted); }
[part="subtitle"] { font-size: 13px; color: var(--t-muted-foreground); }
[part="facts"] { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 13px; }
[part="fact-label"] { color: var(--t-muted-foreground); margin-right: 6px; }
[part="fact-value"] { font-variant-numeric: tabular-nums; }
[part="body"] { display: flex; flex-direction: column; gap: 8px; font-size: 13px; line-height: 1.5; }
[part="body"] > * { margin: 0; }
[part="body"] ul, [part="body"] ol { padding-left: 20px; }
[part="body"] a { color: var(--t-primary); }
[part="body"] code { font: 12px var(--t-font-mono); background: var(--t-muted); padding: 1px 5px; border-radius: 4px; }
[part="body"] pre { overflow: auto; background: var(--t-muted); border-radius: 6px; padding: 10px 12px; }
[part="body"] pre code { background: none; padding: 0; }
[part="body"] img { max-width: 100%; height: auto; border-radius: 6px; }
[part="body"] table { border-collapse: collapse; }
[part="body"] th, [part="body"] td { text-align: left; padding: 4px 8px; border-bottom: 1px solid var(--t-border-soft); }
`;

const FACTS_ERROR = "The facts attribute is a JSON array of text or {label, value}";

type Fact = { label?: string; value: string };

const isText = (v: unknown): v is string | number =>
	typeof v === "string" || (typeof v === "number" && Number.isFinite(v));

function parseFacts(raw: string | null): Fact[] {
	if (!raw?.trim()) return [];
	let list: unknown;
	try {
		list = JSON.parse(raw);
	} catch {
		throw new Error(FACTS_ERROR);
	}
	if (!Array.isArray(list)) throw new Error(FACTS_ERROR);
	return list.map((item): Fact => {
		if (isText(item)) return { value: String(item) };
		const { label, value } = (item ?? {}) as { label?: unknown; value?: unknown };
		if (typeof item !== "object" || typeof label !== "string" || !isText(value)) {
			throw new Error(FACTS_ERROR);
		}
		return { label, value: String(value) };
	});
}

/** An absolute http or https link, or null. */
function safeHref(value: string | null): string | null {
	if (!value) return null;
	try {
		const url = new URL(value);
		return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
	} catch {
		return null;
	}
}

/** An https URL, or a relative path with no `..` segment. Else null. */
function safeImage(value: string | null): string | null {
	const v = value?.trim() ?? "";
	if (!v) return null;
	if (/^[a-z][a-z0-9+.-]*:/i.test(v)) {
		try {
			return new URL(v).protocol === "https:" ? v : null;
		} catch {
			return null;
		}
	}
	// biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are the point
	if (/^[/\\]|[\u0000-\u001f\\]/.test(v)) return null;
	let path: string;
	try {
		path = decodeURIComponent(v.split(/[?#]/)[0] ?? "");
	} catch {
		return null;
	}
	return path.split("/").includes("..") ? null : v;
}

/** The text with the common indent of its lines removed, so that HTML indent is not code. */
function dedent(text: string): string {
	const lines = text
		.replace(/^\s*\n/, "")
		.trimEnd()
		.split("\n");
	const indent = Math.min(
		...lines.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)?.[0].length ?? 0),
	);
	return Number.isFinite(indent) ? lines.map((l) => l.slice(indent)).join("\n") : "";
}

/**
 * One item of a list: a car, a deal, a repository. Attributes: heading, href (http or https),
 * subtitle, badge, tag, tone (good, warn, bad, info, neutral), facts (a JSON array of text or
 * {label, value}), image (an https URL or a relative path). The element text is a Markdown body.
 * The viewer ignores image-source: it keeps the original URL of a copied image for mail.
 */
export class TCard extends TElement {
	static observedAttributes = [
		"heading",
		"href",
		"badge",
		"tone",
		"tag",
		"subtitle",
		"facts",
		"image",
	];

	#text = new MutationObserver(() => this.schedule());

	constructor() {
		super(STYLE);
	}

	protected override connected(): void {
		this.#text.observe(this, { childList: true, characterData: true, subtree: true });
	}

	protected override disconnected(): void {
		this.#text.disconnect();
	}

	protected async load(gen: number): Promise<void> {
		const facts = parseFacts(this.getAttribute("facts"));
		const text = dedent(this.textContent ?? "");
		let body: DocumentFragment[] = [];
		if (text) {
			this.show("loading");
			const { MarkdownRenderer } = await import("../markdown/markdown");
			if (!this.current(gen)) return;
			// A t-* fence in a card makes no element: the card keeps only the HTML.
			body = new MarkdownRenderer()
				.render(text)
				.flatMap((p) => (p.kind === "html" ? [p.fragment] : []));
		}
		this.#render(facts, body);
		this.show("ready");
		this.dispatchEvent(new Event("draw"));
	}

	#render(facts: Fact[], body: DocumentFragment[]): void {
		const part = (tag: string, name: string, text?: string) => {
			const el = document.createElement(tag);
			el.setAttribute("part", name);
			if (text !== undefined) el.textContent = text;
			return el;
		};
		const attr = (name: string) => this.getAttribute(name)?.trim() || "";

		const card = part("article", "card");
		card.setAttribute("data-tone", toneOf(this.getAttribute("tone")) ?? "neutral");

		const src = safeImage(this.getAttribute("image"));
		if (src) {
			const img = part("img", "image") as HTMLImageElement;
			img.alt = "";
			img.src = src;
			card.append(img);
		}

		const main = part("div", "main");
		const head = part("div", "head");
		const heading = part("div", "heading");
		const href = safeHref(this.getAttribute("href"));
		if (href) {
			const a = document.createElement("a");
			a.href = href;
			a.target = "_blank";
			a.rel = "noopener noreferrer";
			a.textContent = attr("heading") || href;
			heading.append(a);
		} else heading.textContent = attr("heading");
		head.append(heading);
		if (attr("tag")) head.append(part("span", "tag", attr("tag")));
		if (attr("badge")) head.append(part("span", "badge", attr("badge")));
		main.append(head);

		if (attr("subtitle")) main.append(part("div", "subtitle", attr("subtitle")));
		if (facts.length) {
			const list = part("ul", "facts");
			for (const f of facts) {
				const li = part("li", "fact");
				if (f.label) li.append(part("span", "fact-label", f.label));
				li.append(part("span", "fact-value", f.value));
				list.append(li);
			}
			main.append(list);
		}
		if (body.length) {
			const box = part("div", "body");
			box.append(...body);
			main.append(box);
		}
		card.append(main);
		this.content.replaceChildren(card);
	}
}
