import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installDefaults } from "../../src/runtime/theme";
import "../../src/index";
import { cleanup, mount, ready, textOf } from "../helpers/page";

beforeEach(() => installDefaults());
afterEach(cleanup);

async function card(html: string): Promise<HTMLElement> {
	const el = mount(html).querySelector("t-card") as HTMLElement;
	await ready(el);
	return el;
}

const inside = (el: Element, selector: string) => el.shadowRoot?.querySelector(selector) ?? null;

/** The computed color of a token, as the browser writes it. */
function tokenColor(token: string): string {
	const probe = mount(`<span style="color: var(${token})"></span>`).querySelector(
		"span",
	) as HTMLElement;
	return getComputedStyle(probe).color;
}

describe("t-card", () => {
	it("shows the heading as a link, the facts and the Markdown body", async () => {
		const facts = JSON.stringify([
			"Diesel",
			{ label: "Price", value: "$24,900" },
			{ label: "Km", value: 41000 },
		]);
		const el = await card(
			`<t-card heading="Volvo XC60" href="https://example.com/cars/1" subtitle="2021, Stockholm" badge="New" tag="SUV" facts='${facts}'>
				Seen **twice** this week.

				- One owner
			</t-card>`,
		);
		const text = textOf(el);
		for (const s of [
			"Volvo XC60",
			"2021, Stockholm",
			"New",
			"SUV",
			"Diesel",
			"Price",
			"$24,900",
			"Km",
			"41000",
		]) {
			expect(text).toContain(s);
		}
		const a = inside(el, "a[href]") as HTMLAnchorElement;
		expect(a.getAttribute("href")).toBe("https://example.com/cars/1");
		expect(a.textContent).toBe("Volvo XC60");
		expect(a.rel).toBe("noopener noreferrer");
		expect(inside(el, "[part=body] strong")?.textContent).toBe("twice");
		expect(inside(el, "[part=body] li")?.textContent).toBe("One owner");
		expect(inside(el, "[part=body] pre")).toBeNull();
	});

	it("shows heading and ignores title", async () => {
		const el = await card(`<t-card title="Old" heading="New"></t-card>`);
		expect(inside(el, "[part=heading]")?.textContent).toBe("New");
		expect(textOf(el)).not.toContain("Old");
	});

	it("drops a javascript: href and a non-https image", async () => {
		for (const image of [
			"http://example.com/a.png",
			"../secret.png",
			"a/%2e%2e/b.png",
			"/abs.png",
			"data:image/png;base64,iVBORw0KGgo=",
		]) {
			const el = await card(
				`<t-card heading="X" href="javascript:alert(1)" image="${image}"></t-card>`,
			);
			expect(inside(el, "a")).toBeNull();
			expect(inside(el, "img")).toBeNull();
			expect(textOf(el)).toContain("X");
		}
	});

	it("shows an https image and a relative image, and ignores image-source", async () => {
		const https = await card(
			`<t-card heading="A" image="https://example.com/a.png" image-source="https://example.com/b.png"></t-card>`,
		);
		expect(inside(https, "img")?.getAttribute("src")).toBe("https://example.com/a.png");
		const rel = await card(
			`<t-card heading="B" image="assets/car-1.jpg" image-source="https://example.com/c.jpg"></t-card>`,
		);
		expect(inside(rel, "img")?.getAttribute("src")).toBe("assets/car-1.jpg");
	});

	it("shows the error state for bad facts", async () => {
		for (const facts of ["{not json", '{"a":1}', '[{"label":"x"}]', "[true]"]) {
			const el = mount(`<t-card heading="X" facts='${facts}'></t-card>`).querySelector(
				"t-card",
			) as HTMLElement;
			await ready(el, "error");
			expect(textOf(el)).toContain("The facts attribute is a JSON array of text or {label, value}");
		}
	});

	it("colors the border from tone", async () => {
		const bad = await card(`<t-card heading="X" tone="bad" badge="Late"></t-card>`);
		const box = inside(bad, "[part=card]") as HTMLElement;
		expect(getComputedStyle(box).borderLeftColor).toBe(tokenColor("--t-fail"));
		expect(getComputedStyle(inside(bad, "[part=badge]") as HTMLElement).color).toBe(
			tokenColor("--t-fail"),
		);
		const odd = await card(`<t-card heading="Y" tone="purple"></t-card>`);
		expect(inside(odd, "[part=card]")?.getAttribute("data-tone")).toBe("neutral");
	});

	it("drops a t-* fence in the body and keeps other code", async () => {
		const el = await card(
			`<t-card heading="X">Text.\n\n\`\`\`t-kpi\n{"text":"1"}\n\`\`\`\n\n\`\`\`js\nconst a = 1;\n\`\`\`</t-card>`,
		);
		expect(inside(el, "t-kpi")).toBeNull();
		expect(inside(el, "[part=body] pre code")?.textContent).toContain("const a = 1;");
	});

	it("draws again when the text changes", async () => {
		const el = await card(`<t-card heading="X">First</t-card>`);
		el.textContent = "Second";
		await expect.poll(() => inside(el, "[part=body]")?.textContent).toContain("Second");
	});
});
