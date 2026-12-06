import { toRgb } from "../theme/color";

export type ChartTheme = {
	scheme: "dark" | "light";
	palette: string[];
	text: string;
	muted: string;
	grid: string;
	axis: string;
	tooltipBg: string;
	fontSans: string;
	fontMono: string;
};

// Used only when a token is missing. They equal the dark defaults.
const FALLBACK = {
	text: "oklch(0.944 0.01 252.8)",
	muted: "oklch(0.668 0.026 254)",
	grid: "oklch(0.237 0.015 256.8)",
	axis: "oklch(0.282 0.019 254.8)",
	panel: "oklch(0.19 0.009 255.6)",
	palette: [
		"oklch(0.7 0.17 270)",
		"oklch(0.8 0.15 160)",
		"oklch(0.72 0.15 235)",
		"oklch(0.82 0.14 75)",
		"oklch(0.68 0.19 22)",
		"oklch(0.8 0.1 210)",
		"oklch(0.7 0.17 320)",
		"oklch(0.82 0.12 120)",
	],
	fontSans: "ui-sans-serif, system-ui, sans-serif",
	fontMono: "ui-monospace, Menlo, monospace",
};

const PALETTE_SIZE = 8;

/** Reads the --t-* tokens at an element. ECharts cannot parse oklch(), so each color becomes rgb(). */
export function readChartTheme(el: Element): ChartTheme {
	const style = getComputedStyle(el);
	const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
	const color = (name: string, fallback: string) => toRgb(token(name, fallback));
	const palette = Array.from({ length: PALETTE_SIZE }, (_, i) =>
		color(`--t-chart-${i + 1}`, FALLBACK.palette[i] as string),
	);
	return {
		scheme: schemeOf(el, style),
		palette,
		text: color("--t-foreground", FALLBACK.text),
		muted: color("--t-muted-foreground", FALLBACK.muted),
		grid: color("--t-border", FALLBACK.grid),
		axis: color("--t-border-strong", FALLBACK.axis),
		tooltipBg: color("--t-panel", FALLBACK.panel),
		fontSans: token("--t-font-sans", FALLBACK.fontSans),
		fontMono: token("--t-font-mono", FALLBACK.fontMono),
	};
}

function schemeOf(el: Element, style: CSSStyleDeclaration): "dark" | "light" {
	const mode = el.closest("[data-theme]")?.getAttribute("data-theme");
	if (mode === "dark" || mode === "light") return mode;
	return style.colorScheme.includes("light") && !style.colorScheme.includes("dark")
		? "light"
		: "dark";
}
