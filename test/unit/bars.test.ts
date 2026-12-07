import { describe, expect, it } from "vitest";
import { type BarsBlock, barColor, barText, barTone } from "../../src/elements/bars";

const block = (b: Partial<BarsBlock> = {}): BarsBlock => ({ rows: [], ...b });

describe("barText", () => {
	it("uses the decimals of format and the unit", () => {
		expect(barText({ label: "Mon", value: 5.92 }, block({ format: "0.0", unit: " h" }))).toBe(
			"5.9 h",
		);
		expect(barText({ label: "Mon", value: 3328.4 }, block({ format: "0" }))).toBe("3328");
		expect(barText({ label: "Mon", value: 5.92 }, block())).toBe("5.92");
	});

	it("lets text win", () => {
		expect(barText({ label: "Mon", value: 5.92, text: "5h 55m" }, block({ unit: " h" }))).toBe(
			"5h 55m",
		);
	});

	it("shows no data for a row with no value", () => {
		expect(barText({ label: "Sun" }, block({ unit: " h" }))).toBe("no data");
		expect(barText({ label: "Sun", value: null }, block())).toBe("no data");
		expect(barText({ label: "Sun", values: [null, null] }, block())).toBe("no data");
	});

	it("shows the sum of a stacked row", () => {
		expect(barText({ label: "Mon", values: [51, 86, null, 7] }, block({ unit: " min" }))).toBe(
			"144 min",
		);
	});
});

describe("barTone", () => {
	const tones = block({ tones: [3000, 4500] });

	it("places the value against tones", () => {
		expect(barTone({ label: "a", value: 2500 }, tones)).toBe("warn");
		expect(barTone({ label: "a", value: 5000 }, tones)).toBe("good");
		expect(barTone({ label: "a", value: 4500 }, tones)).toBe("good");
		expect(barTone({ label: "a", value: 4000 }, tones)).toBeNull();
		expect(barTone({ label: "a" }, tones)).toBeNull();
		expect(barTone({ label: "a", value: 2500 }, block())).toBeNull();
	});

	it("swaps warn and good with invert", () => {
		const inv = { ...tones, invert: true };
		expect(barTone({ label: "a", value: 2500 }, inv)).toBe("good");
		expect(barTone({ label: "a", value: 5000 }, inv)).toBe("warn");
	});

	it("lets the row tone win", () => {
		expect(barTone({ label: "a", value: 5000, tone: "bad" }, tones)).toBe("bad");
		expect(barTone({ label: "a", value: 5000, tone: "odd" }, tones)).toBe("neutral");
	});
});

describe("barColor", () => {
	it("maps a palette index and keeps a hex color", () => {
		expect(barColor(3)).toBe("var(--t-chart-3)");
		expect(barColor("3")).toBe("var(--t-chart-3)");
		expect(barColor("#2c3e9e")).toBe("#2c3e9e");
		expect(barColor("#abc")).toBe("#abc");
	});

	it("falls back to palette 1", () => {
		for (const c of ["red", 9, 0, 2.5, undefined, "#12345"])
			expect(barColor(c)).toBe("var(--t-chart-1)");
	});
});
