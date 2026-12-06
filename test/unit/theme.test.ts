import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatValue } from "../../src/chart";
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

describe("chart palette", () => {
	const blocks = {
		dark: /:root,\s*:root\[data-theme="dark"\] \{([^}]*)\}/,
		light: /:root\[data-theme="light"\] \{([^}]*)\}/,
	};
	const read = (mode: "dark" | "light", name: string): string => {
		const body = blocks[mode].exec(css)?.[1] ?? "";
		const m = new RegExp(`${name}:\\s*(oklch\\([^)]*\\))`).exec(body);
		if (!m) throw new Error(`no ${name} in ${mode}`);
		return m[1] as string;
	};
	const lightness = (token: string) => Number(/oklch\(\s*([\d.]+)/.exec(token)?.[1]);
	const palette = (mode: "dark" | "light") =>
		Array.from({ length: 8 }, (_, i) => read(mode, `--t-chart-${i + 1}`));

	// Relative luminance of sRGB, as in WCAG.
	const luminance = (rgb: string) => {
		const [r, g, b] = (rgb.match(/\d+/g) ?? []).map((n) => {
			const v = Number(n) / 255;
			return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
		}) as [number, number, number];
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const contrast = (a: string, b: string) => {
		const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
		return (hi + 0.05) / (lo + 0.05);
	};

	for (const mode of ["dark", "light"] as const) {
		it(`neighbour palette colors differ in lightness in ${mode}`, () => {
			const l = palette(mode).map(lightness);
			for (let i = 1; i < l.length; i++) {
				expect(
					Math.abs((l[i] as number) - (l[i - 1] as number)),
					`chart-${i} and chart-${i + 1}`,
				).toBeGreaterThanOrEqual(0.05);
			}
		});

		it(`each palette color has a 3:1 contrast on the panel in ${mode}`, () => {
			const panel = toRgb(read(mode, "--t-panel"));
			for (const [i, token] of palette(mode).entries()) {
				expect(contrast(toRgb(token), panel), `chart-${i + 1} ${token}`).toBeGreaterThanOrEqual(3);
			}
		});

		it(`each palette color has a 3:1 contrast on the background in ${mode}`, () => {
			const bg = toRgb(read(mode, "--t-background"));
			for (const [i, token] of palette(mode).entries()) {
				expect(contrast(toRgb(token), bg), `chart-${i + 1} ${token}`).toBeGreaterThanOrEqual(3);
			}
		});
	}
});

describe("formatValue", () => {
	const f = (v: unknown, kind: string) => formatValue(v, kind, "en-US", "UTC");

	it("formats money", () => {
		expect(f(1_240_000, "money")).toBe("$1.24M");
		expect(f(14_400, "money")).toBe("$14.4k");
		expect(f(42_000, "money")).toBe("$42k");
		expect(f(9800, "money")).toBe("$9,800");
		expect(f(12.5, "money")).toBe("$12.50");
		expect(f(-1_500_000, "money")).toBe("-$1.5M");
		expect(f(1_500_000, "money:EUR")).toBe("\u20ac1.5M");
	});

	it("formats pct as a fraction", () => {
		expect(f(0.31, "pct")).toBe("31%");
		expect(f(0.085, "pct")).toBe("8.5%");
		expect(f(1, "pct")).toBe("100%");
	});

	it("formats compact numbers", () => {
		expect(f(999, "compact")).toBe("999");
		expect(f(1200, "compact")).toBe("1.2k");
		expect(f(3_400_000, "compact")).toBe("3.4M");
		expect(f(0, "compact")).toBe("0");
	});

	it("formats plain numbers", () => {
		expect(f(1234567.891, "number")).toBe("1,234,567.89");
	});

	it("formats dates in the zone of the viewer", () => {
		expect(f("2026-11-05", "date")).toBe("Nov 5, 2026");
		expect(f("2026-11", "month")).toBe("Nov 2026");
		expect(f("2026-03-01T01:30:00Z", "date")).toBe("Mar 1, 2026");
		expect(formatValue("2026-03-01T01:30:00Z", "date", "en-US", "America/Sao_Paulo")).toBe(
			"Feb 28, 2026",
		);
		expect(f(Date.UTC(2026, 0, 2, 15, 4), "datetime")).toBe("Jan 2, 2026, 3:04 PM");
		expect(f("2026-01-01", "year")).toBe("2026");
	});

	it("keeps a date-only value on its day in any zone", () => {
		expect(formatValue("2026-11-05", "date", "en-US", "Pacific/Kiritimati")).toBe("Nov 5, 2026");
		expect(formatValue("2026-11-05", "date", "en-US", "America/Los_Angeles")).toBe("Nov 5, 2026");
	});

	it("returns the text of a value that has no format", () => {
		expect(f("abc", "money")).toBe("abc");
		expect(f(null, "money")).toBe("");
		expect(f(7, "other")).toBe("7");
		expect(f("not a date", "date")).toBe("not a date");
		expect(f(Number.NaN, "compact")).toBe("NaN");
	});
});
