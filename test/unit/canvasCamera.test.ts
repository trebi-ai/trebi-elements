import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	boardOrder,
	boundsOf,
	type CanvasDoc,
	fitCamera,
	MAX_ZOOM,
	MIN_ZOOM,
	pan,
	toScreen,
	visibleBoards,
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
});
