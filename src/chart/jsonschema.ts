// A small JSON Schema checker for trebi-chart-1.schema.json. It supports only
// the keywords that the schema uses, so that the page bundle stays small.
// A test compares it with Ajv.

export type SchemaError = { path: string; message: string };

type Schema = {
	$ref?: string;
	type?: string | string[];
	enum?: unknown[];
	const?: unknown;
	properties?: Record<string, Schema>;
	required?: string[];
	additionalProperties?: boolean | Schema;
	items?: Schema;
	oneOf?: Schema[];
	anyOf?: Schema[];
	minimum?: number;
	maximum?: number;
	minLength?: number;
	$defs?: Record<string, Schema>;
};

function typeOf(v: unknown): string {
	if (v === null) return "null";
	if (Array.isArray(v)) return "array";
	return typeof v;
}

function isType(v: unknown, t: string): boolean {
	if (t === "integer") return Number.isInteger(v);
	return typeOf(v) === t;
}

const quote = (v: unknown) => JSON.stringify(v);

export class SchemaValidator {
	constructor(private readonly root: Schema) {}

	validate(value: unknown): SchemaError[] {
		const errors: SchemaError[] = [];
		this.#check(this.root, value, "", errors);
		return errors;
	}

	#resolve(s: Schema): Schema {
		if (!s.$ref) return s;
		let node: unknown = this.root;
		for (const part of s.$ref.replace(/^#\//, "").split("/")) {
			node = (node as Record<string, unknown>)[part];
		}
		return node as Schema;
	}

	#check(schema: Schema, v: unknown, path: string, out: SchemaError[]): void {
		const s = this.#resolve(schema);
		const add = (message: string) => out.push({ path, message });
		const types = s.type === undefined ? null : ([] as string[]).concat(s.type);
		if (types && !types.some((t) => isType(v, t))) {
			add(`must be ${types.join(" or ")}, not ${typeOf(v)}`);
			return;
		}
		if (s.const !== undefined && v !== s.const) add(`must be ${quote(s.const)}`);
		if (s.enum && !s.enum.includes(v)) {
			add(`must be one of ${s.enum.map(quote).join(", ")}; got ${quote(v)}`);
		}
		if (typeof v === "number") {
			if (s.minimum !== undefined && v < s.minimum) add(`must be at least ${s.minimum}`);
			if (s.maximum !== undefined && v > s.maximum) add(`must be at most ${s.maximum}`);
		}
		if (typeof v === "string" && s.minLength !== undefined && v.length < s.minLength) {
			add("must not be empty");
		}
		if (Array.isArray(v) && s.items) {
			for (const [i, item] of v.entries()) this.#check(s.items, item, `${path}/${i}`, out);
		}
		if (v !== null && typeof v === "object" && !Array.isArray(v)) {
			this.#object(s, v as Record<string, unknown>, path, out);
		}
		if (s.oneOf) this.#branches(s.oneOf, v, path, out, true);
		if (s.anyOf) this.#branches(s.anyOf, v, path, out, false);
	}

	#object(s: Schema, v: Record<string, unknown>, path: string, out: SchemaError[]): void {
		for (const key of s.required ?? []) {
			if (!(key in v)) out.push({ path: `${path}/${key}`, message: "is required" });
		}
		for (const [key, val] of Object.entries(v)) {
			const sub = s.properties?.[key];
			if (sub) this.#check(sub, val, `${path}/${key}`, out);
			else if (s.additionalProperties === false) {
				out.push({ path: `${path}/${key}`, message: "is not a known property" });
			} else if (typeof s.additionalProperties === "object") {
				this.#check(s.additionalProperties, val, `${path}/${key}`, out);
			}
		}
	}

	// With no passing branch, report the errors of the branch that fits the type of the value.
	#branches(list: Schema[], v: unknown, path: string, out: SchemaError[], exactlyOne: boolean) {
		const results = list.map((b) => {
			const errs: SchemaError[] = [];
			this.#check(b, v, path, errs);
			return errs;
		});
		const passed = results.filter((r) => r.length === 0).length;
		if (passed === 1 || (passed > 1 && !exactlyOne)) return;
		if (passed > 1) {
			out.push({ path, message: "matches more than one form" });
			return;
		}
		const needs = list.map((b) => b.required?.[0]);
		if (list.every((b) => b.required?.length === 1 && Object.keys(b).length === 1)) {
			out.push({ path, message: `must have ${needs.join(" or ")}` });
			return;
		}
		const fit = list.findIndex((b) => this.#fits(this.#resolve(b), v));
		const picked = fit >= 0 ? results[fit] : undefined;
		if (picked?.length) out.push(...picked);
		else out.push({ path, message: "does not match any allowed form" });
	}

	#fits(b: Schema, v: unknown): boolean {
		if (b.type === undefined)
			return b.const !== undefined || b.enum !== undefined || b.required !== undefined;
		return ([] as string[]).concat(b.type).some((t) => isType(v, t));
	}
}
