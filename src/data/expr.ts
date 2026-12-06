import { ExprError } from "./errors";
import type { Aggregate, AggregateFn } from "./types";

const FNS: Record<string, AggregateFn> = {
	sum: "sum",
	count: "count",
	avg: "avg",
	mean: "avg",
	min: "min",
	max: "max",
	distinct: "distinct",
};

const IDENT = /[A-Za-z_][A-Za-z0-9_.]*/y;

/**
 * Parses an aggregate such as "sum(amount)", "count()" or "avg(days) as typical".
 * It throws ExprError with the position of the first bad character.
 */
export function parseAggregate(text: string): Aggregate {
	let i = 0;
	const blank = () => {
		while (text[i] === " " || text[i] === "\t") i++;
	};
	const ident = (what: string): string => {
		blank();
		if (text[i] === '"') {
			const end = text.indexOf('"', i + 1);
			if (end < 0) throw new ExprError("The quote is not closed", i);
			const name = text.slice(i + 1, end);
			if (name === "") throw new ExprError(`Expected ${what}`, i);
			i = end + 1;
			return name;
		}
		IDENT.lastIndex = i;
		const m = IDENT.exec(text);
		if (!m) throw new ExprError(`Expected ${what}`, i);
		i += m[0].length;
		return m[0];
	};

	const word = ident("a function name");
	const fn = FNS[word.toLowerCase()];
	if (!fn) throw new ExprError(`Unknown function ${word}`, i - word.length);
	blank();
	if (text[i] !== "(") throw new ExprError("Expected (", i);
	i++;
	blank();
	const agg: Aggregate = { fn };
	if (text[i] !== ")") {
		agg.column = ident("a column or )");
		blank();
	}
	if (text[i] !== ")") throw new ExprError("Expected )", i);
	i++;
	if (!agg.column && fn !== "count") throw new ExprError(`${fn} needs a column`, i - 2);
	blank();
	if (i < text.length) {
		const kw = ident("as");
		if (kw.toLowerCase() !== "as") throw new ExprError("Expected as", i - kw.length);
		agg.as = ident("a name");
		blank();
		if (i < text.length) throw new ExprError("Unexpected text", i);
	}
	return agg;
}

/** Splits a list at the commas that are outside of brackets and quotes. */
export function splitList(text: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let quoted = false;
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (c === '"') quoted = !quoted;
		else if (!quoted && c === "(") depth++;
		else if (!quoted && c === ")") depth--;
		else if (!quoted && depth === 0 && c === ",") {
			out.push(text.slice(start, i));
			start = i + 1;
		}
	}
	out.push(text.slice(start));
	return out.map((s) => s.trim()).filter(Boolean);
}

/** The name of an aggregate in the rows. */
export function aggName(a: Aggregate): string {
	return a.as ?? (a.column ? `${a.fn}_${a.column}` : a.fn);
}
