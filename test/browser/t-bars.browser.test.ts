import { afterEach, beforeEach, describe, expect, it } from "vitest";
import sleep from "../../examples/bars/sleep.json";
import stages from "../../examples/bars/stages.json";
import steps from "../../examples/bars/steps.json";
import { installDefaults } from "../../src/runtime/theme";
import "../../src/index";
import { cleanup, mount, ready, textOf } from "../helpers/page";

beforeEach(() => installDefaults());
afterEach(cleanup);

/** A t-bars element with the keys of a block as attributes, as a doc fence makes them. */
async function bars(block: Record<string, unknown>, state = "ready"): Promise<HTMLElement> {
	const el = document.createElement("t-bars");
	for (const [k, v] of Object.entries(block)) {
		el.setAttribute(k, typeof v === "string" ? v : v === true ? "" : JSON.stringify(v));
	}
	mount("").append(el);
	await ready(el, state);
	return el;
}

const all = (el: Element, part: string) => [
	...(el.shadowRoot?.querySelectorAll<HTMLElement>(`[part="${part}"]`) ?? []),
];
const pct = (s: string) => Number.parseFloat(s);

function tokenColor(token: string): string {
	const probe = mount(`<span style="color: var(${token})"></span>`).querySelector(
		"span",
	) as HTMLElement;
	return getComputedStyle(probe).color;
}

describe("t-bars", () => {
	it("draws one row for each night and no data for Sun", async () => {
		const el = await bars(sleep);
		const rows = all(el, "row");
		expect(rows).toHaveLength(7);
		const texts = all(el, "text").map((t) => t.textContent);
		expect(texts).toEqual(["5.9 h", "6.6 h", "7.0 h", "7.2 h", "7.8 h", "6.4 h", "no data"]);
		expect(rows[6]?.querySelector('[part="fill"]')).toBeNull();
		expect(textOf(el)).toContain("Hours asleep by night");
		expect(textOf(el)).toContain("7–9 h");
	});

	it("places the band and the fill on the track in percent", async () => {
		const el = await bars(sleep);
		const band = all(el, "band")[0] as HTMLElement;
		expect(pct(band.style.left)).toBeCloseTo((7 / 9.5) * 100, 3);
		expect(pct(band.style.width)).toBeCloseTo((2 / 9.5) * 100, 3);
		const fill = all(el, "fill")[0] as HTMLElement;
		expect(pct(fill.style.width)).toBeCloseTo((5.92 / 9.5) * 100, 3);
		const track = all(el, "track")[0] as HTMLElement;
		expect(fill.getBoundingClientRect().width).toBeCloseTo(
			(track.getBoundingClientRect().width * 5.92) / 9.5,
			0,
		);
	});

	it("draws the ref line and colors a row by its tone", async () => {
		const el = await bars(steps);
		const ref = all(el, "ref")[0] as HTMLElement;
		expect(pct(ref.style.left)).toBeCloseTo(44.3, 3);
		expect(textOf(el)).toContain("last week avg");
		const fills = all(el, "fill");
		// Mon 3328 is between the tones: the bar color. Tue 2517 is warn. Wed has tone bad. Thu 4847 is good.
		expect(getComputedStyle(fills[0] as HTMLElement).backgroundColor).toBe(
			tokenColor("--t-chart-2"),
		);
		expect(getComputedStyle(fills[1] as HTMLElement).backgroundColor).toBe(tokenColor("--t-wait"));
		expect(getComputedStyle(fills[2] as HTMLElement).backgroundColor).toBe(tokenColor("--t-fail"));
		expect(getComputedStyle(fills[3] as HTMLElement).backgroundColor).toBe(tokenColor("--t-ok"));
		expect(all(el, "text")[1]?.getAttribute("data-tone")).toBe("warn");
	});

	it("fills a stacked row with the shares of its series and shows the legend", async () => {
		const el = await bars(stages);
		const first = all(el, "row")[0] as HTMLElement;
		const segs = [...first.querySelectorAll<HTMLElement>('[part="segment"]')];
		expect(segs).toHaveLength(4);
		expect(segs.reduce((s, seg) => s + pct(seg.style.width), 0)).toBeCloseTo(100, 6);
		expect(pct(segs[0]?.style.width ?? "")).toBeCloseTo((51 / 362) * 100, 3);
		expect(getComputedStyle(segs[0] as HTMLElement).backgroundColor).toBe("rgb(44, 62, 158)");
		expect(all(el, "note")[0]?.textContent).toBe("00:12 → 06:14");
		expect(all(el, "text")[0]?.textContent).toBe("5.9 h");
		expect(all(el, "legend-item").map((i) => i.textContent)).toEqual([
			"Deep",
			"REM",
			"Light",
			"Awake",
		]);
	});

	it("hides the legend with legend false", async () => {
		const el = await bars({ ...stages, legend: false });
		expect(all(el, "legend")).toHaveLength(0);
	});

	it("shows the error state for bad rows", async () => {
		const el = await bars({ rows: 3 }, "error");
		expect(textOf(el)).toContain("The rows attribute must be a JSON list of rows");
		const bad = document.createElement("t-bars");
		bad.setAttribute("rows", "[");
		mount("").append(bad);
		await ready(bad, "error");
		expect(textOf(bad)).toContain("The rows attribute is not valid JSON");
	});
});
