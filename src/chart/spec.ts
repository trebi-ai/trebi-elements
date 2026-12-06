import schema from "../../schema/trebi-chart-1.schema.json";
import type { Scalar } from "../data/types";
import { SchemaValidator } from "./jsonschema";

export type Mark = "line" | "area" | "bar" | "point" | "rect" | "arc" | "funnel";
export type TimeUnit = "year" | "quarter" | "month" | "week" | "day" | "hour";
export type AggregateName = "sum" | "mean" | "count" | "min" | "max" | "median" | "distinct";

export type Encoding = {
	field: string;
	type?: "quantitative" | "temporal" | "nominal" | "ordinal";
	aggregate?: AggregateName;
	timeUnit?: TimeUnit;
	bin?: boolean | { maxbins: number };
	format?: "money" | "pct" | "compact" | string;
	title?: string;
	sort?: string;
	scale?: { zero?: boolean; type?: "linear" | "log" };
};

export type Annotation = { x?: Scalar; y?: Scalar; text?: string };

export type ChartSpec = {
	$schema?: "trebi-chart/1";
	mark: Mark | { type: Mark; innerRadius?: number };
	data?: string;
	filter?: Record<string, Scalar | Scalar[]>;
	x?: Encoding;
	y?: Encoding;
	color?: Encoding;
	size?: Encoding;
	theta?: Encoding;
	stack?: boolean | "normalize";
	annotate?: Annotation[];
	title?: string;
	option?: Record<string, unknown>;
};

export type SpecError = { path: string; message: string };
export type SpecResult = { ok: true; spec: ChartSpec } | { ok: false; errors: SpecError[] };

export const CHANNELS = ["x", "y", "color", "size", "theta"] as const;
export type Channel = (typeof CHANNELS)[number];

export const DONUT_HOLE = 0.6;

const validator = new SchemaValidator(schema as never);

/** The mark type of a spec, with the object form resolved. */
export function markOf(spec: ChartSpec): Mark {
	return typeof spec.mark === "string" ? spec.mark : spec.mark.type;
}

/** Checks a value against the schema, then replaces the alias marks with the canonical ones. */
export function validateChartSpec(x: unknown): SpecResult {
	const errors = validator.validate(x);
	if (errors.length > 0) return { ok: false, errors };
	return { ok: true, spec: normalize(structuredClone(x) as ChartSpec) };
}

// scatter is point, heatmap is rect, donut is arc with a hole, histogram is bar with bins.
function normalize(spec: ChartSpec): ChartSpec {
	const mark = spec.mark;
	const name = (typeof mark === "string" ? mark : mark.type) as string;
	const inner = typeof mark === "string" ? undefined : mark.innerRadius;
	switch (name) {
		case "scatter":
			spec.mark = withRadius("point", inner);
			break;
		case "heatmap":
			spec.mark = withRadius("rect", inner);
			break;
		case "donut":
			spec.mark = { type: "arc", innerRadius: inner ?? DONUT_HOLE };
			break;
		case "histogram": {
			spec.mark = withRadius("bar", inner);
			if (spec.x) {
				spec.x.bin ??= true;
				spec.x.type ??= "quantitative";
				spec.y ??= { field: spec.x.field, aggregate: "count", title: "Count" };
			}
			break;
		}
		default:
			spec.mark = withRadius(name as Mark, inner);
	}
	return spec;
}

function withRadius(type: Mark, innerRadius: number | undefined): ChartSpec["mark"] {
	return innerRadius === undefined ? type : { type, innerRadius };
}
