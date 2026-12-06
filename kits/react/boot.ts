import type { ComponentType } from "react";
import { Component, createElement, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
// The runtime sets window.trebi before the page module runs.
import "@trebi/runtime";

const PROTOCOL = "trebi-artifact/1";

// The elements load later. A page that uses a t-* element upgrades when they arrive.
import("@trebi/elements").catch(() => {});

/** Tells the host about a failure, as the event page.error of trebi-artifact/1. */
function reportError(error: Error): void {
	if (window.parent === window) return;
	const data = { message: error.message, stack: error.stack };
	window.parent.postMessage({ v: PROTOCOL, type: "event", name: "page.error", data }, "*");
}

function ErrorPanel({ error }: { error: Error }) {
	return createElement(
		"pre",
		{
			role: "alert",
			style: {
				margin: 16,
				padding: 12,
				overflow: "auto",
				whiteSpace: "pre-wrap",
				border: "1px solid var(--t-fail)",
				borderRadius: "var(--t-radius)",
				background: "var(--t-panel)",
				color: "var(--t-fail)",
				font: "12px/1.5 var(--t-font-mono)",
			},
		},
		`${error.message}\n\n${error.stack ?? ""}`.trim(),
	);
}

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
	state: { error: Error | null } = { error: null };

	static getDerivedStateFromError(error: Error) {
		return { error };
	}

	componentDidCatch(error: Error, _info: ErrorInfo) {
		reportError(error);
	}

	render() {
		return this.state.error
			? createElement(ErrorPanel, { error: this.state.error })
			: this.props.children;
	}
}

/** Renders the default export of the page in root, inside an error boundary. */
export function mount(mod: { default: ComponentType }, root: HTMLElement): void {
	const page = mod.default;
	if (typeof page !== "function" && typeof page !== "object") {
		const error = new Error(
			"The page has no default export. Export the component with `export default`.",
		);
		reportError(error);
		createRoot(root).render(createElement(ErrorPanel, { error }));
		return;
	}
	createRoot(root).render(createElement(Boundary, null, createElement(page)));
}
