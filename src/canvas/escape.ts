// The literal, not the PROTOCOL value: a value import adds a shared chunk to board.js.
const CLOSE = { v: "trebi-artifact/1", type: "event", name: "canvas.close" } as const;

/**
 * Posts canvas.close to the parent window when the page does not handle Escape. The check waits
 * one task, so that all handlers of the page run first. Returns a function that stops it.
 */
export function forwardEscape(win: Window): () => void {
	const onKey = (e: KeyboardEvent) => {
		// keyCode 229: Safari sends it for a key that ends an IME composition.
		if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
		win.setTimeout(() => {
			if (!e.defaultPrevented && win.parent !== win) win.parent.postMessage(CLOSE, "*");
		}, 0);
	};
	win.addEventListener("keydown", onKey);
	return () => win.removeEventListener("keydown", onKey);
}
