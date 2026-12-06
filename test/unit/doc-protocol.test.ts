import { describe, expect, it } from "vitest";
import { CAPABILITY_NAMES, encode, encodeEvent, PROTOCOL } from "../../src/runtime/protocol";

// Shapes that trebi has no fixture for yet.
describe("doc frames", () => {
	it("names the three capabilities of the doc type", () => {
		expect(CAPABILITY_NAMES).toEqual(expect.arrayContaining(["assets", "comments", "user"]));
	});

	it("encodes the requests of comments and user", () => {
		expect(encode({ capability: "comments", method: "list", args: { version: 3 } }, "r1")).toEqual({
			v: PROTOCOL,
			type: "request",
			id: "r1",
			capability: "comments",
			method: "list",
			args: { version: 3 },
		});
		expect(encode({ capability: "user", method: "get" }, "r2")).not.toHaveProperty("args");
	});

	it("encodes comment.focus and snapshot.result", () => {
		expect(encodeEvent("comment.focus", { block: "revenue" })).toEqual({
			v: PROTOCOL,
			type: "event",
			name: "comment.focus",
			data: { block: "revenue" },
		});
		expect(encodeEvent("snapshot.result", { request: "s1", images: {} }).name).toBe(
			"snapshot.result",
		);
	});
});
