import { messageOf, TElement } from "./base";

const STYLE = `
:host { display: block; }
form { display: flex; flex-direction: column; gap: 8px; }
textarea { font: inherit; color: var(--t-foreground); background: var(--t-background); border: 1px solid var(--t-border-strong); border-radius: var(--t-radius, 8px); padding: 8px 10px; min-height: 40px; resize: vertical; }
[part="actions"] { display: flex; align-items: center; gap: 10px; }
[part="submit"] { background: var(--t-primary); color: var(--t-primary-foreground); border-color: transparent; }
[part="status"] { font-size: 12px; color: var(--t-muted-foreground); }
[part="status"][role="alert"] { color: var(--t-fail); }
[part="answer"] { margin-top: 10px; }
[part="answer"][hidden] { display: none; }
`;

const json = (text: string | null, what: string): unknown => {
	if (text === null || text.trim() === "") return undefined;
	try {
		return JSON.parse(text);
	} catch (err) {
		throw new Error(`${what} is not valid JSON: ${(err as Error).message}`);
	}
};

/**
 * A prompt box. The person types a question, and the element asks the owner agent through the
 * ask capability. The answer shows as Markdown, in a t-markdown.
 * Attributes: prompt (the first text), placeholder, label (the button), format (text or json),
 * context (JSON that goes with the question as data).
 * The events: `answer` with the result in `detail`, and `fail`.
 */
export class TAsk extends TElement {
	static observedAttributes = ["prompt", "placeholder", "label", "format", "context"];

	#input: HTMLTextAreaElement;
	#button: HTMLButtonElement;
	#status: HTMLElement;
	#answer: HTMLElement;
	#prompt: string | null = null;

	constructor() {
		super(STYLE);
		const form = document.createElement("form");
		this.#input = document.createElement("textarea");
		this.#input.rows = 2;
		this.#input.setAttribute("part", "input");
		this.#input.setAttribute("aria-label", "Question");
		this.#button = document.createElement("button");
		this.#button.type = "submit";
		this.#button.setAttribute("part", "submit");
		this.#status = document.createElement("span");
		this.#status.setAttribute("part", "status");
		this.#status.setAttribute("aria-live", "polite");
		const actions = document.createElement("div");
		actions.setAttribute("part", "actions");
		actions.append(this.#button, this.#status);
		form.append(this.#input, actions);
		this.#answer = document.createElement("div");
		this.#answer.setAttribute("part", "answer");
		this.#answer.hidden = true;
		this.content.append(form, this.#answer);
		form.addEventListener("submit", (e) => {
			e.preventDefault();
			void this.ask();
		});
		this.#input.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
				e.preventDefault();
				void this.ask();
			}
		});
	}

	protected async load(): Promise<void> {
		this.#input.placeholder = this.getAttribute("placeholder") ?? "Ask a question";
		this.#button.textContent = this.getAttribute("label") ?? "Ask";
		const first = this.getAttribute("prompt");
		if (first !== this.#prompt) {
			this.#prompt = first;
			this.#input.value = first ?? "";
		}
		this.show("ready");
	}

	/** Sends the text of the box. A click on the button does this. */
	async ask(): Promise<void> {
		const prompt = this.#input.value.trim();
		if (!prompt || this.#button.disabled) return;
		this.#button.disabled = true;
		this.#say("Asking…", false);
		try {
			const cap = await window.trebi?.use("ask");
			if (!cap) throw new Error("This page cannot ask questions");
			const data = json(this.getAttribute("context"), "The context attribute");
			const asJson = this.getAttribute("format") === "json";
			const result = await cap.ask(prompt, { data, json: asJson });
			this.#show(
				asJson
					? `\`\`\`json\n${JSON.stringify(result.json, null, 2)}\n\`\`\``
					: (result.text ?? ""),
			);
			this.#say("", false);
			this.dispatchEvent(new CustomEvent("answer", { detail: result }));
		} catch (err) {
			this.#say(messageOf(err), true);
			this.dispatchEvent(new Event("fail"));
		} finally {
			this.#button.disabled = false;
		}
	}

	#show(markdown: string): void {
		const view = document.createElement("t-markdown") as HTMLElement & { markdown: string | null };
		view.markdown = markdown;
		this.#answer.replaceChildren(view);
		this.#answer.hidden = false;
	}

	#say(message: string, error: boolean): void {
		this.#status.textContent = message;
		if (error) this.#status.setAttribute("role", "alert");
		else this.#status.removeAttribute("role");
	}
}
