import { afterEach, beforeEach, describe, expect, inject, it } from "vitest";
import { DataRegistry } from "../../src/data/registry";
import { DocViewer } from "../../src/doc/doc";
import type { TMarkdown } from "../../src/elements/t-markdown";
import { PROTOCOL } from "../../src/runtime/protocol";
import { installDefaults } from "../../src/runtime/theme";
import "../../src/index";
import { FakeHost } from "../helpers/host";
import { cleanup, mount, ready, rowsReader, until } from "../helpers/page";

beforeEach(() => installDefaults());
afterEach(cleanup);

const PNG_BASE64 = "iVBORw0KGgo";

const doc = (chart: string) => `# Q4 memo

Renewals carry most of the growth.

\`\`\`t-chart #revenue
${chart}
\`\`\`

\`\`\`t-kpi #seats
{"data":"deals","value":"sum(seats)","label":"Seats"}
\`\`\`

\`\`\`t-table #rows
{"data":"deals","columns":"id,stage"}
\`\`\`
`;

const spec = JSON.stringify({
	mark: "bar",
	data: "deals",
	x: { field: "stage" },
	y: { field: "amount", aggregate: "sum" },
});

describe("snapshot of a doc", () => {
	const columns = [
		{ name: "id", type: "string" },
		{ name: "stage", type: "string" },
		{ name: "amount", type: "float64" },
		{ name: "seats", type: "int64" },
	];
	const rows = [
		{ id: "a", stage: "won", amount: 5, seats: 2 },
		{ id: "b", stage: "lost", amount: 3, seats: 1 },
	];

	async function render(): Promise<TMarkdown> {
		DataRegistry.install(document, rowsReader(columns, rows));
		const el = mount("<t-markdown></t-markdown>").querySelector("t-markdown") as TMarkdown;
		el.markdown = doc(spec);
		await ready(el);
		return el;
	}

	it("snapshot returns a PNG for each block id", async () => {
		const md = await render();
		const images = await md.snapshot();
		expect(Object.keys(images).sort()).toEqual(["revenue", "seats"]);
		for (const image of Object.values(images)) {
			expect(image.png?.startsWith(PNG_BASE64)).toBe(true);
		}
		expect(Object.keys(await md.snapshot(["seats"]))).toEqual(["seats"]);
	});

	it("answers the snapshot event of the host with snapshot.result", async () => {
		const host = new FakeHost(["comments"], () => ({ result: { comments: [] } }));
		host.install();
		const md = await render();
		const viewer = new DocViewer(md, host.runtime);
		viewer.start();
		host.send("snapshot", { request: "s1", blocks: ["revenue"] });
		await until(() => host.sent("event", "snapshot.result").length === 1);
		const [frame] = host.sent("event", "snapshot.result");
		const data = frame?.data as { request: string; images: Record<string, { png: string }> };
		expect(data.request).toBe("s1");
		expect(Object.keys(data.images)).toEqual(["revenue"]);
		expect(data.images.revenue?.png.startsWith(PNG_BASE64)).toBe(true);
		viewer.stop();
		host.send("snapshot", { request: "s2" });
		await new Promise((r) => setTimeout(r, 50));
		expect(host.sent("event", "snapshot.result").length).toBe(1);
	});
});

describe("prerendered text", () => {
	it("shows prerendered text in place of the skeleton and keeps it until ready", async () => {
		const real = window.fetch;
		let release: (r: Response) => void = () => {};
		window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
			String(input).endsWith("/held.md")
				? new Promise<Response>((r) => {
						release = r;
					})
				: real(input, init)) as typeof fetch;
		try {
			const host = mount(
				'<t-markdown src="held.md"><!--trebi:doc--><div data-prerender><h1>Server text</h1><div class="t-skel" style="height:120px"></div></div></t-markdown>',
			);
			const el = host.querySelector("t-markdown") as TMarkdown;
			const pre = el.querySelector("[data-prerender]") as HTMLElement;
			const slot = el.shadowRoot?.querySelector("slot") as HTMLSlotElement;
			const status = el.shadowRoot?.querySelector("[part=state]") as HTMLElement;
			await until(() => el.getAttribute("data-state") === "loading");
			expect(pre.getBoundingClientRect().height).toBeGreaterThan(100);
			expect(slot.hidden).toBe(false);
			expect(getComputedStyle(status).display).toBe("none");
			release(new Response("# Client text\n\nBody."));
			await ready(el);
			expect(slot.hidden).toBe(true);
			expect(pre.getClientRects()).toHaveLength(0);
			expect(el.shadowRoot?.querySelector("h1")?.textContent).toBe("Client text");
		} finally {
			window.fetch = real;
		}
	});

	it("shows the skeleton when there is no prerendered text", async () => {
		const el = mount("<t-markdown></t-markdown>").querySelector("t-markdown") as TMarkdown;
		el.markdown = "";
		const root = el.shadowRoot as ShadowRoot;
		expect((root.querySelector("[part=state]") as HTMLElement).hidden).toBe(false);
		expect((root.querySelector("slot") as HTMLSlotElement).hidden).toBe(true);
	});

	it("settled waits for the blocks", async () => {
		DataRegistry.install(
			document,
			rowsReader(
				[
					{ name: "stage", type: "string" },
					{ name: "amount", type: "float64" },
					{ name: "seats", type: "int64" },
					{ name: "id", type: "string" },
				],
				[{ id: "a", stage: "won", amount: 5, seats: 2 }],
			),
		);
		const el = mount("<t-markdown></t-markdown>").querySelector("t-markdown") as TMarkdown;
		el.markdown = doc(spec);
		await el.settled();
		expect(el.getAttribute("data-state")).toBe("ready");
		for (const b of el.shadowRoot?.querySelectorAll("[data-block]") ?? [])
			expect(b.getAttribute("data-state"), b.localName).not.toBe("loading");
	});
});

// The page doc.html, as the daemon serves it, in a sandboxed frame. The test window is the host.
describe("doc.html in a sandbox frame", () => {
	const origin = inject("packServer");
	const frames: HTMLIFrameElement[] = [];
	const stops: (() => void)[] = [];

	afterEach(() => {
		for (const f of frames.splice(0)) f.remove();
		for (const s of stops.splice(0)) s();
	});

	it("loads doc.md, asks for comments and answers a snapshot with PNG images", async () => {
		const shell = await (await fetch(`${origin}/_t/elements@1/doc.html`)).text();
		const id = `doc${Math.random().toString(36).slice(2, 8)}`;
		const res = await fetch(`${origin}/__pages/${id}`, {
			method: "POST",
			body: JSON.stringify({ html: shell, files: { "doc.md": doc(spec) } }),
		});
		expect(res.status, await res.clone().text()).toBe(200);

		const frame = document.createElement("iframe");
		frame.setAttribute("sandbox", "allow-scripts");
		frame.style.cssText = "width: 800px; height: 900px; border: 0";
		frames.push(frame);
		const seen: Record<string, unknown>[] = [];
		const reply = (data: unknown) => frame.contentWindow?.postMessage(data, "*");
		const onMessage = (e: MessageEvent) => {
			const m = e.data;
			if (e.source !== frame.contentWindow || m?.v !== PROTOCOL) return;
			seen.push(m);
			if (m.type === "hello") {
				reply({
					v: PROTOCOL,
					type: "ready",
					artifact: { id, version: 1, title: "Q4", type: "doc" },
					capabilities: ["comments"],
					viewer: { kind: "owner", id: "owner" },
				});
			}
			if (m.type === "request") {
				reply({ v: PROTOCOL, type: "response", id: m.id, result: { comments: [] } });
			}
		};
		window.addEventListener("message", onMessage);
		stops.push(() => window.removeEventListener("message", onMessage));
		frame.src = `${origin}/a/${id}/`;
		document.body.append(frame);

		await until(
			() => seen.some((m) => m.type === "request" && m.capability === "comments"),
			10_000,
		);
		reply({ v: PROTOCOL, type: "event", name: "snapshot", data: { request: "s1" } });
		const result = await until(
			() => seen.find((m) => m.type === "event" && m.name === "snapshot.result"),
			15_000,
		);
		const data = result.data as { request: string; images: Record<string, { png: string }> };
		expect(data.request).toBe("s1");
		expect(Object.keys(data.images).sort()).toEqual(["revenue", "seats"]);
		for (const image of Object.values(data.images)) {
			expect(image.png.startsWith(PNG_BASE64)).toBe(true);
		}
		expect(seen.some((m) => m.type === "event" && m.name === "page.error")).toBe(false);
		// The page posts page.ready once, after the blocks settle.
		await until(() => seen.some((m) => m.type === "event" && m.name === "page.ready"), 15_000);
		const order = seen.map((m) => (m.type === "event" ? m.name : m.type));
		expect(order.filter((n) => n === "page.ready")).toHaveLength(1);
		expect(order.indexOf("page.ready")).toBeGreaterThan(order.indexOf("request"));
	});
});
