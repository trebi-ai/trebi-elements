import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DataRegistry } from "../../src/data/registry";
import type { TMarkdown } from "../../src/elements/t-markdown";
import type { CommentRecord } from "../../src/runtime/protocol";
import { installDefaults } from "../../src/runtime/theme";
import "../../src/index";
import { FakeHost } from "../helpers/host";
import { cleanup, mount, origin, ready, rowsReader, until } from "../helpers/page";

beforeEach(() => installDefaults());
afterEach(cleanup);

const columns = [
	{ name: "stage", type: "string" },
	{ name: "amount", type: "float64" },
];

const chartBody = JSON.stringify({
	mark: "bar",
	data: "deals",
	x: { field: "stage" },
	y: { field: "amount", aggregate: "sum" },
});

const fence = (info: string, body: string) => `\`\`\`${info}\n${body}\n\`\`\``;

async function render(markdown: string): Promise<TMarkdown> {
	const el = mount("<t-markdown></t-markdown>").querySelector("t-markdown") as TMarkdown;
	el.markdown = markdown;
	await ready(el);
	return el;
}

const inside = (el: Element, selector: string) => el.shadowRoot?.querySelector(selector) ?? null;

const comment = (id: string, anchor: CommentRecord["anchor"], extra: Partial<CommentRecord> = {}) =>
	({
		id,
		artifact_id: "art_1",
		version: 1,
		anchor,
		text: "Note",
		author_kind: "user",
		author: "You",
		state: "open",
		revision: 1,
		created_at: "2026-12-06T09:00:00Z",
		updated_at: "2026-12-06T09:00:00Z",
		...extra,
	}) satisfies CommentRecord;

describe("t-markdown", () => {
	it("renders a t-chart fence as t-chart with data-block", async () => {
		DataRegistry.install(
			document,
			rowsReader(columns, [
				{ stage: "won", amount: 5 },
				{ stage: "lost", amount: 3 },
			]),
		);
		const md = await render(
			`# Q4 memo\n\nRevenue is up.\n\n${fence("t-chart #revenue", chartBody)}\n\nAfter the chart.`,
		);
		expect(inside(md, "h1")?.textContent).toBe("Q4 memo");
		const chart = inside(md, 't-chart[data-block="revenue"]') as HTMLElement;
		expect(chart).not.toBeNull();
		expect(JSON.parse(chart.getAttribute("spec") ?? "")).toEqual(JSON.parse(chartBody));
		expect(inside(md, "p:last-child")?.textContent).toBe("After the chart.");
		await ready(chart);
	});

	it("takes values and height of a t-chart body out of the spec", async () => {
		const body = {
			mark: "bar",
			x: { field: "day", sort: "data" },
			y: { field: "steps" },
			values: [
				{ day: "Mon", steps: 3328 },
				{ day: "Tue", steps: 2517 },
			],
			height: 200,
		};
		const md = await render(fence("t-chart #c", JSON.stringify(body)));
		const chart = inside(md, 't-chart[data-block="c"]') as HTMLElement;
		const { values, height, ...spec } = body;
		expect(JSON.parse(chart.getAttribute("spec") ?? "")).toEqual(spec);
		expect(JSON.parse(chart.getAttribute("values") ?? "")).toEqual(values);
		expect(chart.getAttribute("height")).toBe("200");
		await ready(chart);
		const frame = chart.shadowRoot?.querySelector('[part="frame"]') as HTMLElement;
		expect(frame.getBoundingClientRect().height).toBe(200);
	});

	it("draws a t-bars fence in a block box", async () => {
		const body = { title: "Steps", max: 10, legend: false, rows: [{ label: "Mon", value: 5 }] };
		const md = await render(fence("t-bars #steps", JSON.stringify(body)));
		const el = inside(md, 't-bars[data-block="steps"]') as HTMLElement;
		expect(el.getAttribute("legend")).toBe("false");
		await ready(el);
		expect(getComputedStyle(el).borderTopWidth).toBe("1px");
		expect(el.shadowRoot?.querySelector('[part="fill"]')).not.toBeNull();
	});

	it("turns the JSON body of other elements into attributes", async () => {
		const md = await render(
			fence(
				"t-kpi #seats",
				'{"data":"deals","value":"sum(seats)","label":"Seats","trend":"closed:month"}',
			) +
				"\n\n" +
				fence("t-query #q", '{"from":"deals","where":{"stage":"won"},"limit":5}') +
				"\n\n" +
				fence("t-button #go", '{"action":"refresh","data":"deals","text":"Refresh"}'),
		);
		const kpi = inside(md, 't-kpi[data-block="seats"]');
		expect(kpi?.getAttribute("value")).toBe("sum(seats)");
		expect(kpi?.getAttribute("label")).toBe("Seats");
		expect(inside(md, 't-query[data-block="q"]')?.getAttribute("where")).toBe('{"stage":"won"}');
		expect(inside(md, 't-button[data-block="go"]')?.textContent).toBe("Refresh");
	});

	it("shows an error for a bad body and keeps the rest of the page", async () => {
		const md = await render(
			`Before.\n\n${fence("t-chart #bad", "{not json")}\n\n${fence("t-nope #x", "{}")}\n\n${fence("t-kpi", '{"data":"d"}')}\n\nAfter.`,
		);
		const errors = [...(md.shadowRoot?.querySelectorAll('[part="block-error"]') ?? [])].map(
			(e) => e.textContent,
		);
		expect(errors[0]).toContain("The body of t-chart #bad is not valid JSON");
		expect(errors[1]).toContain("t-nope #x is not an element");
		expect(inside(md, "t-kpi")).not.toBeNull();
		expect(inside(md, "t-kpi")?.hasAttribute("data-block")).toBe(false);
		expect(md.shadowRoot?.textContent).toContain("After.");
	});

	it("puts a wide table in a box that scrolls, and keeps a narrow table at full width", async () => {
		mount("<style>body { width: 400px; }</style>");
		const wide = `| ${Array.from({ length: 12 }, (_, i) => `Column ${i}`).join(" | ")} |\n|${" --- |".repeat(12)}\n| ${"value ".repeat(12).trim().split(" ").join(" | ")} |`;
		const el = await render(`${wide}\n\n| A | B |\n| --- | --- |\n| 1 | 2 |`);
		const [wideBox, narrowBox, ...rest] =
			el.shadowRoot?.querySelectorAll<HTMLElement>('[part="table"]') ?? [];
		if (!wideBox || !narrowBox) throw new Error("no table box");
		expect(rest).toHaveLength(0);
		expect(wideBox.querySelector("table")).not.toBeNull();
		expect(wideBox.scrollWidth).toBeGreaterThan(wideBox.clientWidth);
		const narrow = narrowBox.querySelector("table") as HTMLTableElement;
		expect(narrow.getBoundingClientRect().width).toBe(narrowBox.getBoundingClientRect().width);
	});

	it("groups adjacent t-kpi blocks in one row", async () => {
		const kpi = (n: number) => fence(`t-kpi #k${n}`, `{"label":"K${n}","text":"${n}"}`);
		const md = await render(`${kpi(1)}\n\n${kpi(2)}\n${kpi(3)}\n\nBetween.\n\n${kpi(4)}\n\nAfter.`);
		const rows = md.shadowRoot?.querySelectorAll("[part=kpi-row]") ?? [];
		expect(rows.length).toBe(1);
		const row = rows[0] as HTMLElement;
		expect([...row.children].map((c) => c.getAttribute("data-block"))).toEqual(["k1", "k2", "k3"]);
		expect(getComputedStyle(row).display).toBe("grid");
		const alone = inside(md, 't-kpi[data-block="k4"]') as HTMLElement;
		expect(alone.parentElement?.closest("[part=kpi-row]")).toBeNull();
		await md.settled(2000);
		expect(inside(md, 't-kpi[data-block="k2"]')?.getAttribute("data-state")).toBe("ready");
	});

	it("draws a t-card fence", async () => {
		const md = await render(
			fence(
				"t-card #c1",
				'{"heading":"Volvo XC60","tone":"good","facts":["Diesel"],"text":"A **clean** car."}',
			),
		);
		const card = inside(md, 't-card[data-block="c1"]') as HTMLElement;
		expect(card).not.toBeNull();
		expect(card.getAttribute("facts")).toBe('["Diesel"]');
		await ready(card);
		expect(card.shadowRoot?.querySelector("[part=body] strong")?.textContent).toBe("clean");
		expect(card.shadowRoot?.querySelector("[part=heading]")?.textContent).toBe("Volvo XC60");
	});

	it("keeps a code fence of another language and an indented block as code", async () => {
		const md = await render(`${fence("js", "const a = 1;")}\n\n    t-chart #x`);
		expect(md.shadowRoot?.querySelectorAll("pre code").length).toBe(2);
		expect(inside(md, "t-chart")).toBeNull();
	});

	it("strips script from Markdown", async () => {
		const w = window as unknown as { __x?: number };
		w.__x = undefined;
		const md = await render(
			[
				"Hello **world**.",
				"<script>window.__x = 1</script>",
				'<img src="x" onerror="window.__x = 2">',
				'<iframe src="https://example.com"></iframe>',
				'<b onclick="window.__x = 3">bold</b>',
				"[bad](javascript:window.__x=4)",
				"[spaced](  JaVa\tScRiPt:window.__x=5)",
				"[good](https://example.com/a)",
				"![svg](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)",
				"![png](data:image/png;base64,iVBORw0KGgo=)",
			].join("\n\n"),
		);
		const root = md.shadowRoot as ShadowRoot;
		expect(root.querySelector("script, iframe")).toBeNull();
		expect(root.querySelector("[onerror], [onclick]")).toBeNull();
		for (const a of root.querySelectorAll("a")) {
			expect(a.getAttribute("href") ?? "").not.toMatch(/javascript/i);
		}
		const good = root.querySelector('a[href="https://example.com/a"]');
		expect(good?.getAttribute("rel")).toBe("noopener noreferrer");
		expect(root.querySelector("strong")?.textContent).toBe("world");
		expect(root.querySelector("b")?.textContent).toBe("bold");
		const srcs = [...root.querySelectorAll("img")].map((i) => i.getAttribute("src"));
		expect(srcs).toEqual(["x", null, "data:image/png;base64,iVBORw0KGgo="]);
		await new Promise((r) => setTimeout(r, 50));
		expect(w.__x).toBeUndefined();
	});

	it("reads the text from src", async () => {
		const url = URL.createObjectURL(new Blob(["# From a file"], { type: "text/markdown" }));
		const el = mount(`<t-markdown src="${url}"></t-markdown>`).querySelector(
			"t-markdown",
		) as TMarkdown;
		await ready(el);
		expect(inside(el, "h1")?.textContent).toBe("From a file");
	});

	it("reads the text from a child script", async () => {
		const el = mount(
			`<t-markdown><script type="text/markdown">## Inline</script></t-markdown>`,
		).querySelector("t-markdown") as TMarkdown;
		await ready(el);
		expect(inside(el, "h2")?.textContent).toBe("Inline");
	});

	it("shows the text of a failed read", async () => {
		const src = `${origin}/a/none/missing.md`;
		const el = mount(`<t-markdown src="${src}"></t-markdown>`).querySelector(
			"t-markdown",
		) as TMarkdown;
		await ready(el, "error");
		expect(el.shadowRoot?.textContent).toContain(`Could not read ${src} (404)`);
	});
});

describe("t-markdown comments", () => {
	const text = "Renewals carry most of the **growth** since October.\n\nNew business is flat.";

	async function withComments(markdown: string, list: CommentRecord[]) {
		const host = new FakeHost(["comments"], (f) =>
			f.capability === "comments" && f.method === "list"
				? { result: { comments: list } }
				: { result: {} },
		);
		host.install();
		const md = await render(markdown);
		return { host, md };
	}

	it("highlights an anchor quote", async () => {
		const { md } = await withComments(text, [
			comment("c1", { quote: "most of the growth", prefix: "Renewals carry " }),
		]);
		await until(() => inside(md, "mark[data-comment]"));
		const marks = [...(md.shadowRoot?.querySelectorAll("mark[data-comment=c1]") ?? [])];
		expect(marks.map((m) => m.textContent).join("")).toBe("most of the growth");
		expect(inside(md, "p")?.textContent).toBe("Renewals carry most of the growth since October.");
	});

	it("picks the quote that matches the prefix and the suffix", async () => {
		const { md } = await withComments("beta one.\n\nalpha beta two. gamma beta three.", [
			comment("c2", { quote: "beta", prefix: "gamma ", suffix: " three" }),
		]);
		await until(() => inside(md, "mark[data-comment]"));
		const mark = inside(md, "mark[data-comment=c2]") as HTMLElement;
		expect(mark.previousSibling?.textContent).toBe("alpha beta two. gamma ");
		expect(mark.nextSibling?.textContent).toBe(" three.");
	});

	it("outlines the block of a block comment and skips resolved and orphaned ones", async () => {
		DataRegistry.install(document, rowsReader(columns, [{ stage: "won", amount: 5 }]));
		const { md } = await withComments(`${text}\n\n${fence("t-chart #revenue", chartBody)}`, [
			comment("c3", { block: "revenue" }),
			comment("c4", { quote: "New business" }, { state: "resolved" }),
			comment("c5", { quote: "flat" }, { orphaned: true }),
		]);
		await until(() => inside(md, "[data-commented]"));
		expect(inside(md, "t-chart")?.getAttribute("data-commented")).toBe("c3");
		expect(inside(md, "mark")).toBeNull();
	});

	it("shows nothing when the page has no comments capability", async () => {
		new FakeHost(["db"]).install();
		const md = await render(text);
		await new Promise((r) => setTimeout(r, 50));
		expect(inside(md, "mark")).toBeNull();
	});

	it("posts comment.focus for a click on a highlight and on a block", async () => {
		DataRegistry.install(document, rowsReader(columns, [{ stage: "won", amount: 5 }]));
		const { host, md } = await withComments(`${text}\n\n${fence("t-chart #revenue", chartBody)}`, [
			comment("c1", { quote: "growth" }),
		]);
		const mark = (await until(() => inside(md, "mark[data-comment]"))) as HTMLElement;
		mark.click();
		(inside(md, "t-chart") as HTMLElement).click();
		await until(() => host.sent("event", "comment.focus").length === 2);
		expect(host.sent("event", "comment.focus").map((f) => f.data)).toEqual([
			{ comment: "c1" },
			{ block: "revenue" },
		]);
	});

	it("reads the comments again after comments.changed", async () => {
		let list: CommentRecord[] = [];
		const host = new FakeHost(["comments"], () => ({ result: { comments: list } }));
		host.install();
		const md = await render(text);
		await until(() => host.sent("request").length === 1);
		list = [comment("c9", { quote: "flat" })];
		host.send("comments.changed");
		await until(() => inside(md, "mark[data-comment=c9]"));
		expect(inside(md, "mark")?.textContent).toBe("flat");
	});
});
