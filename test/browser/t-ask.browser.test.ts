import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TAsk } from "../../src/elements/t-ask";
import { installDefaults } from "../../src/runtime/theme";
import "../../src/index";
import { FakeHost } from "../helpers/host";
import { cleanup, mount, ready, until } from "../helpers/page";

beforeEach(() => installDefaults());
afterEach(cleanup);

const fixtures = import.meta.glob("../../contract/*ask*.json", {
	eager: true,
	query: "?raw",
	import: "default",
}) as Record<string, string>;

const fixture = (name: string) =>
	JSON.parse(fixtures[`../../contract/${name}.json`] as string) as Record<string, unknown>;

const ask = (html: string) => mount(html).querySelector("t-ask") as TAsk;
const box = (el: Element) => el.shadowRoot?.querySelector("textarea") as HTMLTextAreaElement;
const answerText = (el: Element) =>
	el.shadowRoot?.querySelector("[part=answer] t-markdown")?.shadowRoot?.textContent ?? "";

describe("t-ask", () => {
	it("posts an ask message that matches ask fixture", async () => {
		const request = fixture("request.ask");
		const host = new FakeHost(["ask"], () => ({ result: fixture("response.ask.json").result }));
		host.install();
		const el = ask(
			`<t-ask format="json" prompt="Which deals are at risk? Answer as a JSON list of ids." context='{"deals":[{"id":"5521","days_idle":41}]}'></t-ask>`,
		);
		await ready(el);
		await el.ask();
		const [frame] = host.sent("request");
		expect({ ...frame, id: request.id }).toEqual(request);
		await until(() => answerText(el).includes("5521"));
	});

	it("asks for text and shows the answer as Markdown", async () => {
		const host = new FakeHost(["ask"], () => ({
			result: { text: "Deal **5521** is at risk.", took_ms: 5 },
		}));
		host.install();
		const el = ask(`<t-ask placeholder="Ask about the deals" label="Send"></t-ask>`);
		await ready(el);
		expect(box(el).placeholder).toBe("Ask about the deals");
		expect(el.shadowRoot?.querySelector("button")?.textContent).toBe("Send");
		box(el).value = "Which deals are at risk?";
		el.shadowRoot?.querySelector("form")?.requestSubmit();
		await until(() => answerText(el).includes("Deal 5521 is at risk."));
		const [frame] = host.sent("request");
		expect(frame).toMatchObject({
			capability: "ask",
			method: "ask",
			args: { prompt: "Which deals are at risk?", format: "text" },
		});
		const strong = el.shadowRoot
			?.querySelector("[part=answer] t-markdown")
			?.shadowRoot?.querySelector("strong");
		expect(strong?.textContent).toBe("5521");
	});

	it("shows the text of the error as it is", async () => {
		const host = new FakeHost(["ask"], () => ({
			error: { code: "rate_limited", message: "Too many asks. Try again in a minute." },
		}));
		host.install();
		const el = ask("<t-ask></t-ask>");
		await ready(el);
		box(el).value = "Hello";
		await el.ask();
		expect(el.shadowRoot?.querySelector("[part=status]")?.textContent).toBe(
			"Too many asks. Try again in a minute.",
		);
		expect(el.shadowRoot?.querySelector("[part=status]")?.getAttribute("role")).toBe("alert");
		expect(el.shadowRoot?.querySelector("[part=submit]")).toHaveProperty("disabled", false);
	});

	it("says so when the page did not declare ask", async () => {
		new FakeHost(["db"]).install();
		const el = ask("<t-ask></t-ask>");
		await ready(el);
		box(el).value = "Hello";
		await el.ask();
		expect(el.shadowRoot?.querySelector("[part=status]")?.textContent).toBe(
			"This page cannot ask questions",
		);
	});

	it("sends nothing for an empty box", async () => {
		const host = new FakeHost(["ask"]);
		host.install();
		const el = ask("<t-ask></t-ask>");
		await ready(el);
		await el.ask();
		expect(host.sent("request")).toEqual([]);
	});
});
