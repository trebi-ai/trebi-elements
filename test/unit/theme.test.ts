import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Bridge } from "../../src/runtime/bridge";
import { PROTOCOL } from "../../src/runtime/protocol";
import { applyTheme } from "../../src/runtime/theme";
import { TrebiRuntime } from "../../src/runtime/trebi";
import { toRgb } from "../../src/theme/color";

const css = readFileSync(path.resolve(import.meta.dirname, "../../src/theme/defaults.css"), "utf8");

describe("toRgb", () => {
	it("converts the oklch tokens to rgb", () => {
		expect(toRgb("oklch(1 0 0)")).toBe("rgb(255, 255, 255)");
		expect(toRgb("oklch(0 0 0)")).toBe("rgb(0, 0, 0)");
		expect(toRgb("oklch(0.628 0.2577 29.23)")).toBe("rgb(255, 0, 0)");
		expect(toRgb("oklch(0.45201 0.31321 264.052)")).toBe("rgb(0, 0, 255)");
		expect(toRgb("oklch(0.5 0 0)")).toBe("rgb(99, 99, 99)");
	});

	it("keeps the alpha", () => {
		expect(toRgb("oklch(1 0 0 / 0.5)")).toBe("rgba(255, 255, 255, 0.5)");
		expect(toRgb("oklch(0 0 0 / 50%)")).toBe("rgba(0, 0, 0, 0.5)");
		expect(toRgb("oklch(1 0 0 / 1)")).toBe("rgb(255, 255, 255)");
	});

	it("takes percent values, deg and none", () => {
		expect(toRgb("oklch(100% 0% 0deg)")).toBe("rgb(255, 255, 255)");
		expect(toRgb("oklch(50% none none)")).toBe("rgb(99, 99, 99)");
	});

	it("pulls an out-of-gamut color into sRGB", () => {
		const out = toRgb("oklch(0.7 0.4 150)");
		expect(out).toMatch(/^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/);
		for (const n of out.match(/\d+/g) ?? []) expect(Number(n)).toBeLessThanOrEqual(255);
	});

	it("returns any other value unchanged", () => {
		for (const v of ["#fff", "rgb(1, 2, 3)", "red", "var(--x)", "oklch(bad)"]) {
			expect(toRgb(v)).toBe(v);
		}
	});

	it("converts every token in defaults.css", () => {
		const tokens = css.match(/oklch\([^)]*\)/g) ?? [];
		expect(tokens.length).toBeGreaterThan(40);
		for (const t of tokens) expect(toRgb(t), t).toMatch(/^rgba?\(/);
	});
});

describe("defaults.css", () => {
	it("keeps the two light blocks identical", () => {
		const block = (re: RegExp) => {
			const m = re.exec(css);
			if (!m) throw new Error(`no match for ${re}`);
			return m[1]?.replace(/\s+/g, " ").trim();
		};
		const direct = block(/:root\[data-theme="light"\] \{([^}]*)\}/);
		const media = block(/:root:not\(\[data-theme="dark"\]\) \{([^}]*)\}/);
		expect(direct).toBe(media);
	});

	it("defines the same names in dark and light", () => {
		const names = (re: RegExp) =>
			[...(re.exec(css)?.[1] ?? "").matchAll(/--t-[a-z0-9-]+(?=:)/g)].map((m) => m[0]).sort();
		const dark = names(/:root,\s*:root\[data-theme="dark"\] \{([^}]*)\}/);
		const light = names(/:root\[data-theme="light"\] \{([^}]*)\}/);
		expect(dark.length).toBeGreaterThan(20);
		expect(light).toEqual(dark);
	});
});

describe("applyTheme", () => {
	it("sets data-theme and color-scheme", () => {
		const root = { dataset: {}, style: {} } as unknown as Parameters<typeof applyTheme>[1];
		applyTheme({ mode: "light" }, root);
		expect(root?.dataset.theme).toBe("light");
		expect(root?.style.colorScheme).toBe("light");
	});

	it("follows the theme events of the host", () => {
		let listener: ((e: MessageEvent) => void) | undefined;
		const parent = { postMessage() {} };
		const win = {
			parent,
			addEventListener: (_t: string, fn: (e: MessageEvent) => void) => {
				listener = fn;
			},
			removeEventListener() {},
		};
		const root = { dataset: {}, style: {} } as unknown as Parameters<typeof applyTheme>[1];
		new TrebiRuntime(new Bridge(win), { root });
		listener?.({
			source: parent,
			data: { v: PROTOCOL, type: "event", name: "theme", data: { mode: "dark" } },
		} as unknown as MessageEvent);
		expect(root?.dataset.theme).toBe("dark");
	});
});
