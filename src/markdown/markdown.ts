import { Lexer, Parser, type Token, type Tokens } from "marked";
import { Sanitizer } from "./sanitize";

/** The elements that a fenced block can make. A block names its element in the info string. */
export const BLOCK_ELEMENTS = new Set([
	"t-dataset",
	"t-query",
	"t-param",
	"t-chart",
	"t-table",
	"t-kpi",
	"t-card",
	"t-bars",
	"t-form",
	"t-button",
	"t-ask",
]);

export type Piece =
	| { kind: "html"; fragment: DocumentFragment }
	| {
			kind: "element";
			name: string;
			/** The block id from `#id` in the info string. */
			id: string | null;
			attrs: Record<string, string>;
			text?: string;
	  }
	| { kind: "error"; id: string | null; message: string };

const FENCE = /^t-[a-z][a-z0-9-]*$/;
const ID = /^[A-Za-z0-9_-]+$/;
// A body must not set a handler, a style, or the id of the block.
const FORBIDDEN_ATTR = /^(on|style$|class$|id$|slot$|data-block$|is$)/i;
const ATTR_NAME = /^[a-z][a-z0-9-]*$/i;

/**
 * Turns Markdown into pieces: sanitized HTML, and the elements of fenced blocks. A fence is
 * ```t-chart #revenue, then a JSON body. A body is the attributes of the element. The body of
 * t-chart is its spec, plus the block keys values (inline rows) and height.
 */
export class MarkdownRenderer {
	readonly #sanitizer = new Sanitizer();

	render(src: string): Piece[] {
		const tokens = Lexer.lex(src, { gfm: true });
		const pieces: Piece[] = [];
		let run: Token[] = [];
		const flush = () => {
			// Blank lines between two fences make no piece, so that the fences stay adjacent.
			if (run.every((t) => t.type === "space")) {
				run = [];
				return;
			}
			const html = Parser.parse(run, { gfm: true });
			pieces.push({ kind: "html", fragment: this.#sanitizer.clean(html) });
			run = [];
		};
		for (const t of tokens) {
			const fence = t.type === "code" ? this.#fence(t as Tokens.Code) : null;
			if (fence) {
				flush();
				pieces.push(fence);
			} else run.push(t);
		}
		flush();
		return pieces;
	}

	/** The piece of a fenced block, or null when the code block is plain code. */
	#fence(code: Tokens.Code): Piece | null {
		if (code.codeBlockStyle === "indented") return null;
		const [name = "", ...rest] = (code.lang ?? "").trim().split(/\s+/);
		if (!FENCE.test(name)) return null;
		const tag = rest.find((w) => w.startsWith("#"))?.slice(1);
		const id = tag && ID.test(tag) ? tag : null;
		const label = `${name}${id ? ` #${id}` : ""}`;
		if (!BLOCK_ELEMENTS.has(name)) {
			return { kind: "error", id, message: `${label} is not an element of this page library` };
		}
		let body: unknown = {};
		if (code.text.trim() !== "") {
			try {
				body = JSON.parse(code.text);
			} catch (err) {
				return {
					kind: "error",
					id,
					message: `The body of ${label} is not valid JSON: ${(err as Error).message}`,
				};
			}
		}
		if (body === null || typeof body !== "object" || Array.isArray(body)) {
			return { kind: "error", id, message: `The body of ${label} must be a JSON object` };
		}
		if (name === "t-chart")
			return { kind: "element", name, id, attrs: this.#chart(code.text, body) };
		// A t-bars flag can be false, so false stays as text there.
		const keepFalse = name === "t-bars";
		return {
			kind: "element",
			name,
			id,
			...this.#attributes(body as Record<string, unknown>, keepFalse),
		};
	}

	/** The spec of a chart body. The block keys values and height become attributes. */
	#chart(text: string, body: object): Record<string, string> {
		const { values, height, ...rest } = body as Record<string, unknown>;
		if (values === undefined && height === undefined) return { spec: text };
		const attrs: Record<string, string> = { spec: JSON.stringify(rest) };
		if (values !== undefined) attrs.values = JSON.stringify(values);
		if (height !== undefined && height !== null) attrs.height = String(height);
		return attrs;
	}

	#attributes(
		body: Record<string, unknown>,
		keepFalse = false,
	): { attrs: Record<string, string>; text?: string } {
		const attrs: Record<string, string> = {};
		let text: string | undefined;
		for (const [key, value] of Object.entries(body)) {
			if (value === null || value === undefined || (value === false && !keepFalse)) continue;
			const v = typeof value === "string" ? value : value === true ? "" : JSON.stringify(value);
			if (key === "text") text = v;
			else if (ATTR_NAME.test(key) && !FORBIDDEN_ATTR.test(key)) attrs[key] = v;
		}
		return { attrs, text };
	}
}
