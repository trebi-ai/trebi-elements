const ALLOWED = new Set(
	`a abbr b blockquote br code del details div em figcaption figure h1 h2 h3 h4 h5 h6 hr i img input
	ins kbd li mark ol p pre s small span strong sub summary sup table tbody td tfoot th thead tr u ul`.split(
		/\s+/,
	),
);

// These tags go with their content. Any other unknown tag keeps its text.
const DROPPED = new Set(
	`base button embed form head iframe link math meta noscript object option script select style
	svg template textarea title`.split(/\s+/),
);

const ATTRS: Record<string, string[]> = {
	a: ["href", "title"],
	img: ["src", "alt", "title", "width", "height"],
	input: ["checked"],
	td: ["align", "colspan", "rowspan"],
	th: ["align", "colspan", "rowspan"],
	ol: ["start"],
	code: ["class"],
	details: ["open"],
};

const LINK_SCHEMES = new Set(["http", "https", "mailto", "tel"]);
const IMAGE_SCHEMES = new Set(["http", "https", "blob"]);
const RASTER_DATA = /^data:image\/(png|jpe?g|gif|webp)[;,]/i;

/** Keeps a URL with no scheme (a path or a fragment) and a URL with an allowed scheme. */
function safeUrl(value: string, schemes: Set<string>, data: boolean): boolean {
	// Browsers ignore control characters and spaces inside a scheme.
	// biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are the point
	const flat = value.replace(/[\u0000- ]/g, "");
	const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(flat)?.[1]?.toLowerCase();
	if (!scheme) return true;
	if (scheme === "data") return data && RASTER_DATA.test(flat);
	return schemes.has(scheme);
}

/** Copies the allowed part of untrusted HTML into new nodes. Nothing else gets through. */
export class Sanitizer {
	clean(html: string): DocumentFragment {
		const src = new DOMParser().parseFromString(html, "text/html").body;
		const out = document.createDocumentFragment();
		this.#copy(src, out);
		return out;
	}

	#copy(from: Node, to: Node): void {
		for (const node of Array.from(from.childNodes)) {
			if (node.nodeType === Node.TEXT_NODE) {
				to.appendChild(document.createTextNode(node.textContent ?? ""));
				continue;
			}
			if (node.nodeType !== Node.ELEMENT_NODE) continue;
			const el = node as Element;
			const tag = el.localName;
			if (DROPPED.has(tag)) continue;
			if (!ALLOWED.has(tag)) {
				this.#copy(el, to);
				continue;
			}
			const copy = document.createElement(tag);
			if (this.#attributes(el, copy)) {
				this.#copy(el, copy);
				to.appendChild(copy);
			}
		}
	}

	/** Copies the allowed attributes. It returns false for an element that must go. */
	#attributes(from: Element, to: Element): boolean {
		const tag = from.localName;
		const allowed = ATTRS[tag] ?? [];
		for (const name of allowed) {
			const value = from.getAttribute(name);
			if (value === null) continue;
			if (name === "href" && !safeUrl(value, LINK_SCHEMES, false)) continue;
			if (name === "src" && !safeUrl(value, IMAGE_SCHEMES, true)) continue;
			if (name === "class" && !/^language-[\w-]+$/.test(value)) continue;
			to.setAttribute(name, value);
		}
		if (tag === "input") {
			if (from.getAttribute("type") !== "checkbox") return false;
			to.setAttribute("type", "checkbox");
			to.setAttribute("disabled", "");
		}
		if (tag === "a" && to.hasAttribute("href")) {
			to.setAttribute("rel", "noopener noreferrer");
			if (!/^#/.test(to.getAttribute("href") ?? "")) to.setAttribute("target", "_blank");
		}
		if (tag === "img") to.setAttribute("loading", "lazy");
		return true;
	}
}
