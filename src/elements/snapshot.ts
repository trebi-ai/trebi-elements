import type { BlockImage } from "../runtime/protocol";

/** An element that can draw itself as an image for an export. */
export interface Snapshottable {
	snapshot(): Promise<BlockImage | null>;
}

export const isSnapshottable = (el: Element): el is Element & Snapshottable =>
	typeof (el as Partial<Snapshottable>).snapshot === "function";

const SETTLED = new Set(["ready", "empty", "error", "offline"]);

/** Waits until an element leaves the loading state. It returns the state. */
export function settled(el: Element, ms = 10_000): Promise<string> {
	const state = () => el.getAttribute("data-state");
	return new Promise((resolve) => {
		const done = () => {
			obs.disconnect();
			clearTimeout(timer);
			resolve(state() ?? "loading");
		};
		const check = () => {
			if (SETTLED.has(state() ?? "")) done();
		};
		const obs = new MutationObserver(check);
		const timer = setTimeout(done, ms);
		obs.observe(el, { attributes: true, attributeFilter: ["data-state"] });
		check();
	});
}
