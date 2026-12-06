import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	boardOfUrl,
	boardOrder,
	boundsOf,
	type CanvasDoc,
	fitCamera,
	hiddenLabels,
	labelRect,
	MAX_ZOOM,
	MIN_ZOOM,
	noteRect,
	pan,
	playScale,
	toScreen,
	visibleBoards,
	WHEEL_ZOOM_MAX,
	wheelAction,
	zoomAt,
} from "../../src/canvas/camera";

// The plan sample is a copy of trebi/internal/artifacts/testdata/canvas/plan.json.
const plan: CanvasDoc = JSON.parse(
	readFileSync(new URL("../../examples/canvas/plan.json", import.meta.url), "utf8"),
);

describe("canvas camera", () => {
	it("fit centres the bounds with padding", () => {
		const bounds = { x: 100, y: 50, w: 1000, h: 500 };
		const view = { w: 800, h: 600 };
		const c = fitCamera(bounds, view, 50);
		expect(c.zoom).toBeCloseTo(0.7);
		const s = toScreen(c, bounds);
		expect(s.x).toBeCloseTo(50);
		expect(s.x + s.w).toBeCloseTo(750);
		expect(s.y + s.h / 2).toBeCloseTo(300);
		expect(s.y).toBeGreaterThanOrEqual(50);
	});

	it("fit shows every board and note of the plan sample", () => {
		const view = { w: 1280, h: 800 };
		const c = fitCamera(boundsOf(plan), view, 48);
		expect(visibleBoards(plan, c, view)).toHaveLength(12);
		const b = boundsOf(plan);
		expect(b.y).toBe(-300);
		expect(b.x + b.w).toBe(4480);
	});

	it("zoomAt keeps the point under the cursor", () => {
		const c = { x: 30, y: -20, zoom: 0.5 };
		const at = { x: 400, y: 250 };
		const world = { x: (at.x - c.x) / c.zoom, y: (at.y - c.y) / c.zoom };
		const z = zoomAt(c, 1.8, at);
		expect(z.zoom).toBeCloseTo(0.9);
		expect(world.x * z.zoom + z.x).toBeCloseTo(at.x);
		expect(world.y * z.zoom + z.y).toBeCloseTo(at.y);
	});

	it("zoom clamps from 0.05 to 4", () => {
		const c = { x: 0, y: 0, zoom: 1 };
		expect(zoomAt(c, 100, { x: 0, y: 0 }).zoom).toBe(MAX_ZOOM);
		expect(zoomAt(c, 0.0001, { x: 0, y: 0 }).zoom).toBe(MIN_ZOOM);
		expect(fitCamera({ x: 0, y: 0, w: 1e7, h: 1e7 }, { w: 100, h: 100 }, 0).zoom).toBe(MIN_ZOOM);
		expect(pan(c, 5, -3)).toEqual({ x: 5, y: -3, zoom: 1 });
	});

	it("visibleBoards returns only boards in the view", () => {
		const c = { x: 0, y: 0, zoom: 0.5 };
		expect(visibleBoards(plan, c, { w: 800, h: 600 })).toEqual([
			"Main.dc.html",
			"Architecture.dc.html",
		]);
		expect(visibleBoards(plan, pan(c, -10_000, 0), { w: 800, h: 600 })).toEqual([]);
	});

	it("orders the boards by order, then by path", () => {
		const doc: CanvasDoc = {
			boards: {
				"c.html": { x: 0, y: 0, w: 10, h: 10 },
				"a.html": { x: 0, y: 0, w: 10, h: 10 },
				"b.html": { x: 0, y: 0, w: 10, h: 10 },
				"bad.html": { x: 0, y: 0, w: 0, h: 10 },
			},
			order: ["b.html", "gone.html"],
		};
		expect(boardOrder(doc)).toEqual(["b.html", "a.html", "c.html"]);
		expect(boundsOf({ boards: {} })).toEqual({ x: 0, y: 0, w: 0, h: 0 });
	});

	it("labelRect sits above the board and grows as the zoom drops", () => {
		const b = { x: 10, y: 0, w: 300, h: 200 };
		const r = labelRect(b, 1);
		expect(r.x).toBe(10);
		expect(r.w).toBe(300);
		expect(r.h).toBeCloseTo(22.8);
		expect(r.y).toBeCloseTo(-22.8);
		expect(labelRect(b, 0.1).h).toBeCloseTo(228);
	});

	it("hides the label of a board that meets a row title at low zoom", () => {
		// Each row title of the sample is as wide as its row, so each label meets one.
		const low = hiddenLabels(plan, 0.09);
		expect(low).toContain("Main.dc.html");
		expect(low).toContain("Bundle.dc.html");
		expect(low.size).toBe(12);
		expect(hiddenLabels(plan, 0.5).size).toBe(0);
	});

	it("hides a label that meets the board of the row above", () => {
		const hidden = hiddenLabels(plan, MIN_ZOOM, []);
		expect(hidden).toContain("Bundle.dc.html");
		expect(hidden).not.toContain("Main.dc.html");
		expect(hidden).not.toContain("Architecture.dc.html");
	});

	it("uses the measured note areas", () => {
		const title = { x: 0, y: -300, w: 540, h: 138 };
		expect(hiddenLabels(plan, 0.09, [title])).not.toContain("Architecture.dc.html");
		expect(hiddenLabels(plan, 0.09, [title])).toContain("Main.dc.html");
		const wide = noteRect(plan.notes?.row1 as NonNullable<CanvasDoc["notes"]>[string]);
		expect(wide.w).toBe(3120);
		expect(hiddenLabels(plan, 0.09, [wide])).toContain("Architecture.dc.html");
	});
});

const wheel = (o: Partial<Parameters<typeof wheelAction>[0]>) => ({
	deltaX: 0,
	deltaY: 0,
	deltaMode: 0,
	ctrlKey: false,
	metaKey: false,
	shiftKey: false,
	...o,
});

describe("wheelAction", () => {
	it("pans x and y with a plain wheel", () => {
		expect(wheelAction(wheel({ deltaX: 30, deltaY: 40 }), 700)).toEqual({ dx: -30, dy: -40 });
	});

	it("pans x with Shift and only deltaY", () => {
		expect(wheelAction(wheel({ deltaY: 40, shiftKey: true }), 700)).toEqual({ dx: -40, dy: 0 });
		expect(wheelAction(wheel({ deltaX: 5, deltaY: 40, shiftKey: true }), 700)).toEqual({
			dx: -5,
			dy: -40,
		});
	});

	it("zooms with ctrlKey and metaKey", () => {
		const a = wheelAction(wheel({ deltaY: -10, ctrlKey: true }), 700);
		expect(a).toEqual({ zoom: Math.exp(0.1) });
		const b = wheelAction(wheel({ deltaY: 10, metaKey: true }), 700);
		expect(b).toEqual({ zoom: Math.exp(-0.1) });
	});

	it("caps the zoom step", () => {
		expect(WHEEL_ZOOM_MAX).toBe(25);
		const a = wheelAction(wheel({ deltaY: -500, ctrlKey: true }), 700) as { zoom: number };
		expect(a.zoom).toBeCloseTo(Math.exp(0.25));
		const b = wheelAction(wheel({ deltaY: 500, ctrlKey: true }), 700) as { zoom: number };
		expect(b.zoom).toBeCloseTo(Math.exp(-0.25));
	});

	it("scales the unit by deltaMode", () => {
		expect(wheelAction(wheel({ deltaY: 2, deltaMode: 1 }), 700)).toEqual({ dx: 0, dy: -32 });
		expect(wheelAction(wheel({ deltaY: 1, deltaMode: 2 }), 700)).toEqual({ dx: 0, dy: -700 });
	});
});

describe("playScale", () => {
	it("keeps a small board at 1 and fits a big board inside the pad", () => {
		expect(playScale({ w: 390, h: 844 }, { w: 1600, h: 1000 }, 24)).toBe(1);
		const s = playScale({ w: 1440, h: 900 }, { w: 800, h: 600 }, 24);
		expect(s).toBeCloseTo((800 - 48) / 1440);
		expect(1440 * s).toBeLessThanOrEqual(800 - 48);
		expect(900 * s).toBeLessThanOrEqual(600 - 48);
		expect(playScale({ w: 100, h: 100 }, { w: 0, h: 0 }, 24)).toBeGreaterThan(0);
	});
});

describe("boardOfUrl", () => {
	const doc: CanvasDoc = {
		boards: {
			"boards/sign in.html": { x: 0, y: 0, w: 10, h: 10 },
			"Main.html": { x: 0, y: 0, w: 10, h: 10 },
		},
	};
	const base = new URL("https://content.example/a/k3/");

	it("maps a path with encoded segments to a board", () => {
		expect(boardOfUrl(doc, "https://content.example/a/k3/boards/sign%20in.html", base)).toBe(
			"boards/sign in.html",
		);
		expect(boardOfUrl(doc, "Main.html", base)).toBe("Main.html");
	});

	it("drops the query and the hash", () => {
		expect(boardOfUrl(doc, "https://content.example/a/k3/Main.html?x=1#top", base)).toBe(
			"Main.html",
		);
	});

	it("gives null outside the base, for a file that is not a board, and for a bad URL", () => {
		expect(boardOfUrl(doc, "https://content.example/a/other/Main.html", base)).toBeNull();
		expect(boardOfUrl(doc, "https://other.example/a/k3/Main.html", base)).toBeNull();
		expect(boardOfUrl(doc, "https://content.example/a/k3/notes.html", base)).toBeNull();
		expect(boardOfUrl(doc, "https://content.example/a/k3/%E0%A4%A.html", base)).toBeNull();
		expect(boardOfUrl(doc, "http://[bad", base)).toBeNull();
	});
});
