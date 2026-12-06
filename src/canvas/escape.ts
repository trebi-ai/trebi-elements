// Literals, not the PROTOCOL value: a value import adds a shared chunk to board.js.

/** Posts an event of trebi-artifact/1 to the parent window. A top window posts nothing. */
export function postEvent(win: Window, name: string, data?: unknown): void {
	if (win.parent === win) return;
	const frame: Record<string, unknown> = { v: "trebi-artifact/1", type: "event", name };
	if (data !== undefined) frame.data = data;
	win.parent.postMessage(frame, "*");
}

const editable = (t: EventTarget | null): boolean =>
	!!(t as Element | null)?.closest?.(
		"input, textarea, select, [contenteditable]:not([contenteditable=false])",
	);

/**
 * Posts canvas.close on an Escape, and canvas.step on a left or right arrow, when the page does
 * not handle the key. An arrow in a text field or with a modifier does not count. The check
 * waits one task, so that all handlers of the page run first. Returns a function that stops it.
 */
export function forwardKeys(win: Window): () => void {
	const onKey = (e: KeyboardEvent) => {
		// keyCode 229: Safari sends it for a key that ends an IME composition.
		if (e.isComposing || e.keyCode === 229) return;
		let name = "canvas.close";
		let data: { by: 1 | -1 } | undefined;
		if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
			if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || editable(e.target)) return;
			name = "canvas.step";
			data = { by: e.key === "ArrowRight" ? 1 : -1 };
		} else if (e.key !== "Escape") return;
		win.setTimeout(() => {
			if (!e.defaultPrevented) postEvent(win, name, data);
		}, 0);
	};
	win.addEventListener("keydown", onKey);
	return () => win.removeEventListener("keydown", onKey);
}

/**
 * Posts canvas.link {href} on a plain click on a link to an .html file of the same origin, and
 * stops the navigation. The parent (the canvas viewer) shows the file. Returns a function that
 * stops it.
 */
export function forwardLinks(win: Window): () => void {
	const onClick = (e: MouseEvent) => {
		if (e.defaultPrevented || e.button !== 0 || win.parent === win) return;
		if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		const a = (e.target as Element | null)?.closest?.("a[href]");
		const target = a?.getAttribute("target");
		if (!a || a.hasAttribute("download") || (target && target !== "_self")) return;
		let url: URL;
		try {
			url = new URL(a.getAttribute("href") ?? "", win.document.baseURI);
		} catch {
			return;
		}
		const here = new URL(win.location.href);
		if (url.origin !== here.origin || !/\.html?$/i.test(url.pathname)) return;
		if (url.hash && url.pathname === here.pathname && url.search === here.search) return;
		e.preventDefault();
		postEvent(win, "canvas.link", { href: url.href });
	};
	win.addEventListener("click", onClick);
	return () => win.removeEventListener("click", onClick);
}
