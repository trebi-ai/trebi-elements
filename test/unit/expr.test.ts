import { describe, expect, it } from "vitest";
import { ExprError } from "../../src/data/errors";
import { aggName, parseAggregate, splitList } from "../../src/data/expr";

describe("parseAggregate", () => {
	it("parses sum(amount) and count(); rejects sum( with the position", () => {
		expect(parseAggregate("sum(amount)")).toEqual({ fn: "sum", column: "amount" });
		expect(parseAggregate("count()")).toEqual({ fn: "count" });
		let err: unknown;
		try {
			parseAggregate("sum(");
		} catch (e) {
			err = e;
		}
		expect(err).toBeInstanceOf(ExprError);
		expect((err as ExprError).at).toBe(4);
	});

	it("reads a name, mean as avg, and a quoted column", () => {
		expect(parseAggregate(" mean( days_open ) as typical ")).toEqual({
			fn: "avg",
			column: "days_open",
			as: "typical",
		});
		expect(parseAggregate('max("close date")')).toEqual({ fn: "max", column: "close date" });
		expect(aggName(parseAggregate("sum(amount)"))).toBe("sum_amount");
		expect(aggName(parseAggregate("count()"))).toBe("count");
	});

	it("rejects a bad text at the first bad character", () => {
		const at = (s: string) => {
			try {
				parseAggregate(s);
			} catch (e) {
				return (e as ExprError).at;
			}
			return -1;
		};
		expect(at("median(x)")).toBe(0);
		expect(at("sum()")).toBe(3);
		expect(at("sum amount")).toBe(4);
		expect(at("sum(a) b")).toBe(7);
		expect(at("sum(a) as")).toBe(9);
		expect(at("sum(a) as x y")).toBe(12);
	});
});

describe("splitList", () => {
	it("splits at the commas outside of brackets", () => {
		expect(splitList("sum(a), count() as n, avg(b)")).toEqual(["sum(a)", "count() as n", "avg(b)"]);
		expect(splitList(" ")).toEqual([]);
	});
});
