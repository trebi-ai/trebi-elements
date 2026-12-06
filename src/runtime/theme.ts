import defaults from "../theme/defaults.css?inline";
import type { ThemeEvent } from "./protocol";

export type ThemeRoot = Pick<HTMLElement, "dataset" | "style">;

/** Sets the mode of the page. The --t-* variables of defaults.css follow data-theme. */
export function applyTheme(t: ThemeEvent, root: ThemeRoot = document.documentElement): void {
	root.dataset.theme = t.mode;
	root.style.colorScheme = t.mode;
}

const STYLE_ID = "trebi-defaults";

/** Adds the default --t-* tokens once. It goes first in head, so page styles win. */
export function installDefaults(doc: Document = document): void {
	if (doc.getElementById(STYLE_ID)) return;
	const style = doc.createElement("style");
	style.id = STYLE_ID;
	style.textContent = defaults;
	doc.head.prepend(style);
}
