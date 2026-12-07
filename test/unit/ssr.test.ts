import { afterEach, describe, expect, it, vi } from "vitest";
import { dealRows, exampleSpecs } from "../helpers/examples";

type Render = (spec: string, rows: string, theme: string, width: number, height: number) => string;

async function load(): Promise<Render> {
	await import("../../src/chart/ssr");
	return (globalThis as unknown as { renderChartSVG: Render }).renderChartSVG;
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

const rows = JSON.stringify(dealRows);

describe("renderChartSVG", { timeout: 60_000 }, () => {
	it("draws each example spec as an SVG", async () => {
		const render = await load();
		for (const [name, spec] of Object.entries(exampleSpecs)) {
			const svg = render(JSON.stringify(spec), rows, "", 552, 220);
			expect(svg.startsWith("<svg"), name).toBe(true);
			expect(svg, name).toContain('width="552"');
			expect(svg, name).not.toContain("NaN");
		}
	});

	it("throws for a bad spec, bad rows, and a bad size", async () => {
		const render = await load();
		expect(() => render('{"mark":"nope"}', "[]", "", 552, 220)).toThrow(/^spec \/mark/);
		expect(() => render("{not json", "[]", "", 552, 220)).toThrow(/spec is not valid JSON/);
		expect(() => render('{"mark":"bar"}', "[1]", "", 552, 220)).toThrow(
			"rows must be a list of objects",
		);
		expect(() => render('{"mark":"bar"}', "[]", "", 552, 5000)).toThrow(
			"width and height must be 50 to 4000",
		);
	});

	it("applies the filter of the spec and the colors of the theme", async () => {
		const render = await load();
		const spec = JSON.stringify({
			mark: "bar",
			filter: { stage: "won" },
			x: { field: "stage" },
			y: { field: "amount", aggregate: "sum" },
		});
		const svg = render(spec, rows, JSON.stringify({ palette: ["#123456"] }), 400, 200);
		expect(svg).toContain(">won<");
		expect(svg).not.toContain(">lost<");
		expect(svg).toContain('fill="#123456"');
		expect(svg).toContain('fill="#ffffff"');
	});

	it("formats with no Intl and no structuredClone", async () => {
		vi.stubGlobal("Intl", undefined);
		vi.stubGlobal("structuredClone", undefined);
		const render = await load();
		expect(globalThis.Intl).toBeDefined();
		const svg = render(JSON.stringify(exampleSpecs.line), rows, "", 552, 220);
		expect(svg).toMatch(/>\$\d+(\.\d)?k</);
		expect(svg).toContain(">Oct<");
		const { formatValue } = await import("../../src/chart/format");
		expect(formatValue(1234.5, "number", "pt-BR")).toBe("1.234,5");
		expect(formatValue(1234.5, "number", "en-US")).toBe("1,234.5");
		const pt = render(JSON.stringify(exampleSpecs.line), rows, '{"locale":"pt-BR"}', 552, 220);
		expect(pt).toContain(">out.<");
	});
});
