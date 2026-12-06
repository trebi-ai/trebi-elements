// The camera of the canvas viewer. It has no DOM, so the unit tests run it in node.
// A world point p is at the screen point p * zoom + (x, y).

/** The shape of canvas.json. Trebi checks it on save. Other keys stay unused. */
export interface CanvasDoc {
	v?: number;
	title?: string;
	boards: Record<string, BoardSpec>;
	order?: string[];
	notes?: Record<string, NoteSpec>;
}

export interface BoardSpec {
	x: number;
	y: number;
	w: number;
	h: number;
	title?: string;
}

/** A note of kind title1 is the title of a row of boards. */
export interface NoteSpec {
	x: number;
	y: number;
	text: string;
	kind?: "title1" | "note";
	maxW?: number;
}

export interface Point {
	x: number;
	y: number;
}
export interface Size {
	w: number;
	h: number;
}
export interface Rect extends Point, Size {}

export interface Camera {
	x: number;
	y: number;
	zoom: number;
}

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 4;

/** The font sizes of the notes, in world pixels. */
export const TITLE_PX = 120;
export const NOTE_PX = 40;

export const clampZoom = (z: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

const finite = (...n: number[]) => n.every(Number.isFinite);

/** The boards that the viewer can draw: finite numbers and a size above 0. */
export function boardPaths(doc: CanvasDoc): string[] {
	return Object.keys(doc.boards ?? {}).filter((p) => {
		const b = doc.boards[p];
		return !!b && finite(b.x, b.y, b.w, b.h) && b.w > 0 && b.h > 0;
	});
}

/** The boards in the order of the keyboard: `order` first, then the others in path order. */
export function boardOrder(doc: CanvasDoc): string[] {
	const paths = new Set(boardPaths(doc));
	const out: string[] = [];
	for (const p of doc.order ?? []) {
		if (paths.delete(p)) out.push(p);
	}
	return out.concat([...paths].sort());
}

/** The area of a note. A note with no maxW gets a width for about 20 letters. */
export function noteRect(n: NoteSpec): Rect {
	const px = n.kind === "title1" ? TITLE_PX : NOTE_PX;
	const w = n.maxW && n.maxW > 0 ? n.maxW : px * 12;
	return { x: n.x, y: n.y, w, h: px * 1.4 };
}

export function boundsOf(doc: CanvasDoc): Rect {
	const rects: Rect[] = boardPaths(doc).map((p) => doc.boards[p] as BoardSpec);
	for (const n of Object.values(doc.notes ?? {})) {
		if (finite(n.x, n.y)) rects.push(noteRect(n));
	}
	if (rects.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
	const x = Math.min(...rects.map((r) => r.x));
	const y = Math.min(...rects.map((r) => r.y));
	const right = Math.max(...rects.map((r) => r.x + r.w));
	const bottom = Math.max(...rects.map((r) => r.y + r.h));
	return { x, y, w: right - x, h: bottom - y };
}

/** The camera that shows all of bounds in the middle of the view, with pad pixels around it. */
export function fitCamera(bounds: Rect, view: Size, pad: number): Camera {
	const room = { w: Math.max(1, view.w - 2 * pad), h: Math.max(1, view.h - 2 * pad) };
	const zoom =
		bounds.w > 0 && bounds.h > 0 ? clampZoom(Math.min(room.w / bounds.w, room.h / bounds.h)) : 1;
	return {
		x: (view.w - bounds.w * zoom) / 2 - bounds.x * zoom,
		y: (view.h - bounds.h * zoom) / 2 - bounds.y * zoom,
		zoom,
	};
}

/** Zooms by factor. The world point under `at` stays under `at`. */
export function zoomAt(c: Camera, factor: number, at: Point): Camera {
	const zoom = clampZoom(c.zoom * factor);
	const wx = (at.x - c.x) / c.zoom;
	const wy = (at.y - c.y) / c.zoom;
	return { x: at.x - wx * zoom, y: at.y - wy * zoom, zoom };
}

export function pan(c: Camera, dx: number, dy: number): Camera {
	return { x: c.x + dx, y: c.y + dy, zoom: c.zoom };
}

/** The screen area of a world area. */
export function toScreen(c: Camera, r: Rect): Rect {
	return { x: r.x * c.zoom + c.x, y: r.y * c.zoom + c.y, w: r.w * c.zoom, h: r.h * c.zoom };
}

/** The boards that are in the view, or partly in it, in the order of the keyboard. */
export function visibleBoards(doc: CanvasDoc, c: Camera, view: Size): string[] {
	return boardOrder(doc).filter((p) => {
		const r = toScreen(c, doc.boards[p] as BoardSpec);
		return r.x < view.w && r.y < view.h && r.x + r.w > 0 && r.y + r.h > 0;
	});
}

/** The camera that puts the middle of r in the middle of the view, at the same zoom. */
export function centerOn(c: Camera, r: Rect, view: Size): Camera {
	return {
		x: view.w / 2 - (r.x + r.w / 2) * c.zoom,
		y: view.h / 2 - (r.y + r.h / 2) * c.zoom,
		zoom: c.zoom,
	};
}
