import { afterEach, describe, expect, it } from "vitest";
import { applyTheme, installDefaults } from "../../src/runtime/theme";
import { toRgb } from "../../src/theme/color";
import defaults from "../../src/theme/defaults.css?raw";

// The browser turns oklch() into sRGB on a canvas. toRgb must agree.
function browserRgb(color: string): [number, number, number, number] {
	const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
	if (!ctx) throw new Error("no canvas");
	ctx.canvas.width = ctx.canvas.height = 1;
	ctx.fillStyle = "#000";
	ctx.fillStyle = color;
	ctx.fillRect(0, 0, 1, 1);
	return [...ctx.getImageData(0, 0, 1, 1).data] as [number, number, number, number];
}

function parse(rgb: string): number[] {
	return (rgb.match(/[\d.]+/g) ?? []).map(Number);
}

afterEach(() => {
	document.documentElement.removeAttribute("data-theme");
	document.getElementById("trebi-defaults")?.remove();
});

describe("toRgb in a browser", () => {
	// A color outside sRGB can differ a little, because each browser maps the gamut in its own way.
	it("matches the browser for each opaque oklch token", () => {
		const tokens = [...new Set(defaults.match(/oklch\([^)/]*\)/g) ?? [])];
		expect(tokens.length).toBeGreaterThan(40);
		for (const t of tokens) {
			const [r, g, b] = parse(toRgb(t)) as [number, number, number];
			const want = browserRgb(t);
			for (const [i, got] of [r, g, b].entries()) {
				expect(Math.abs(got - (want[i] as number)), `${t} channel ${i}`).toBeLessThanOrEqual(4);
			}
		}
	});

	it("matches the alpha of the browser", () => {
		const [, , , a] = parse(toRgb("oklch(0.5 0.1 200 / 0.5)")) as number[];
		expect(a).toBe(0.5);
		expect(Math.abs(browserRgb("oklch(0.5 0.1 200 / 0.5)")[3] - 128)).toBeLessThanOrEqual(1);
	});
});

describe("default tokens", () => {
	const token = (name: string) =>
		getComputedStyle(document.documentElement).getPropertyValue(name).trim();

	it("define dark for data-theme=dark and light for data-theme=light", () => {
		installDefaults();
		applyTheme({ mode: "dark" });
		const dark = token("--t-background");
		expect(dark).toContain("oklch");
		applyTheme({ mode: "light" });
		const light = token("--t-background");
		expect(light).toContain("oklch");
		expect(light).not.toBe(dark);
		expect(getComputedStyle(document.documentElement).colorScheme).toBe("light");
		applyTheme({ mode: "dark" });
		expect(token("--t-background")).toBe(dark);
	});

	it("installs once", () => {
		installDefaults();
		installDefaults();
		expect(document.querySelectorAll("#trebi-defaults").length).toBe(1);
	});
});
