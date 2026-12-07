import { readFileSync } from "node:fs";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import { type ChartSpec, markOf, validateChartSpec } from "../../src/chart";
import { exampleSpecs } from "../helpers/examples";

const schema = JSON.parse(
	readFileSync(path.resolve(import.meta.dirname, "../../schema/trebi-chart-1.schema.json"), "utf8"),
);

function ok(x: unknown): ChartSpec {
	const r = validateChartSpec(x);
	if (!r.ok) throw new Error(JSON.stringify(r.errors));
	return r.spec;
}

describe("validateChartSpec", () => {
	it("accepts each examples/charts/*.json", () => {
		expect(Object.keys(exampleSpecs).length).toBeGreaterThanOrEqual(9);
		for (const [name, spec] of Object.entries(exampleSpecs)) {
			const r = validateChartSpec(spec);
			expect(r.ok, `${name}: ${JSON.stringify(r.ok ? [] : r.errors)}`).toBe(true);
		}
	});

	it("rejects mark pie3d at /mark", () => {
		const r = validateChartSpec({ mark: "pie3d" });
		expect(r.ok).toBe(false);
		if (r.ok) return;
		expect(r.errors).toHaveLength(1);
		expect(r.errors[0]?.path).toBe("/mark");
		expect(r.errors[0]?.message).toContain('"pie3d"');
	});

	it("names the path of each error", () => {
		const r = validateChartSpec({
			mark: "bar",
			x: { field: "a", aggregate: "total" },
			y: { aggregate: "sum" },
			colour: { field: "k" },
			annotate: [{ text: "no place" }],
		});
		expect(r.ok).toBe(false);
		if (r.ok) return;
		const paths = r.errors.map((e) => e.path).sort();
		expect(paths).toEqual(["/annotate/0", "/colour", "/x/aggregate", "/y/field"].sort());
	});

	it("rejects a spec that is not an object", () => {
		for (const bad of [null, "bar", 3, []]) expect(validateChartSpec(bad).ok).toBe(false);
	});

	it("normalizes the aliases", () => {
		expect(ok({ mark: "scatter" }).mark).toBe("point");
		expect(ok({ mark: "heatmap" }).mark).toBe("rect");
		expect(ok({ mark: "donut" }).mark).toEqual({ type: "arc", innerRadius: 0.6 });
		expect(ok({ mark: { type: "donut", innerRadius: 0.4 } }).mark).toEqual({
			type: "arc",
			innerRadius: 0.4,
		});
		expect(ok({ mark: "line" }).mark).toBe("line");
		const hist = ok({ mark: "histogram", x: { field: "amount" } });
		expect(markOf(hist)).toBe("bar");
		expect(hist.x).toMatchObject({ bin: true, type: "quantitative" });
		expect(hist.y).toEqual({ field: "amount", aggregate: "count", title: "Count" });
	});

	it("does not change the input", () => {
		const input = { mark: "histogram", x: { field: "a" } };
		ok(input);
		expect(input).toEqual({ mark: "histogram", x: { field: "a" } });
	});
});

describe("the schema", () => {
	const ajv = new Ajv2020({ allErrors: true, strict: false });
	const check = ajv.compile(schema);

	const corpus: unknown[] = [
		...Object.values(exampleSpecs),
		{ mark: "pie3d" },
		{ mark: { type: "pie3d" } },
		{ mark: { type: "arc", innerRadius: 2 } },
		{ mark: "bar", stack: "yes" },
		{ mark: "bar", stack: "normalize" },
		{ mark: "bar", x: { field: "" } },
		{ mark: "bar", x: { field: "a", scale: { type: "sqrt" } } },
		{ mark: "bar", x: { field: "a", bin: { maxbins: 1 } } },
		{ mark: "bar", filter: { a: [1, "b", null], c: true } },
		{ mark: "bar", filter: { a: { gte: 1 } } },
		{ mark: "bar", annotate: [{ x: "2026-10" }, { y: 5, text: "t" }] },
		{ mark: "bar", annotate: [{}] },
		{ mark: "bar", option: { series: [] } },
		{ mark: "bar", option: [] },
		{ $schema: "trebi-chart/1", mark: "line" },
		{ $schema: "trebi-chart/2", mark: "line" },
		{ x: { field: "a" } },
		{ mark: "bar", title: 3 },
	];

	it("agrees with Ajv on valid and invalid specs", () => {
		for (const spec of corpus) {
			expect(validateChartSpec(spec).ok, JSON.stringify(spec)).toBe(check(spec));
		}
	});
});

describe("the t-bars schema", () => {
	const ajv = new Ajv2020({ allErrors: true, strict: false });
	const bars = JSON.parse(
		readFileSync(path.resolve(import.meta.dirname, "../../schema/t-bars.schema.json"), "utf8"),
	);
	const check = ajv.compile(bars);
	const examples = import.meta.glob("../../examples/bars/*.json", {
		eager: true,
		import: "default",
	}) as Record<string, unknown>;

	it("accepts each examples/bars/*.json", () => {
		expect(Object.keys(examples)).toHaveLength(3);
		for (const [file, block] of Object.entries(examples)) {
			expect(check(block), `${file}: ${JSON.stringify(check.errors)}`).toBe(true);
		}
	});

	it("rejects rows that are not a list and ignores unknown keys", () => {
		expect(check({ rows: 3 })).toBe(false);
		expect(check({ title: "x" })).toBe(false);
		expect(check({ rows: [], extra: { any: 1 } })).toBe(true);
	});
});
