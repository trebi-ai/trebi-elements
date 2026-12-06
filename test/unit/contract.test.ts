import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
	type CallRequest,
	decode,
	ERROR_CODES,
	encode,
	encodeCancel,
	encodeEvent,
	encodeHello,
	PROTOCOL,
} from "../../src/runtime/protocol";

const dir = path.resolve(import.meta.dirname, "../../contract");

function fixture(name: string): Record<string, unknown> {
	return JSON.parse(readFileSync(path.join(dir, `${name}.json`), "utf8"));
}

function names(prefix: string): string[] {
	return readdirSync(dir)
		.filter((f) => f.startsWith(prefix) && f.endsWith(".json"))
		.map((f) => f.slice(0, -".json".length))
		.sort();
}

describe("trebi-artifact/1 fixtures", () => {
	it("encodes each request fixture to the same JSON", () => {
		const requests = names("request.");
		expect(requests.length).toBeGreaterThan(0);
		for (const name of requests) {
			const f = fixture(name) as { id: string; capability: string; method: string; args?: unknown };
			const req = { capability: f.capability, method: f.method, args: f.args } as CallRequest;
			if (f.args === undefined) delete (req as { args?: unknown }).args;
			expect(JSON.parse(JSON.stringify(encode(req, f.id))), name).toEqual(f);
		}
	});

	it("encodes hello, cancel and the page events to the same JSON", () => {
		expect(encodeHello("trebi.js/1")).toEqual(fixture("hello"));
		expect(encodeCancel("c7")).toEqual(fixture("cancel"));
		for (const name of [
			"page.error",
			"page.ready",
			"canvas.open",
			"canvas.close",
			"canvas.link",
			"canvas.step",
		] as const) {
			const f = fixture(`event.${name}`) as { data: never };
			expect(encodeEvent(name, f.data), name).toEqual(fixture(`event.${name}`));
		}
	});

	it("decodes each response fixture", () => {
		const frames = [...names("response."), ...names("error."), ...names("event."), "ready"];
		for (const name of frames) {
			const f = fixture(name) as { type: string };
			const got = decode(f);
			expect(got, name).not.toBeNull();
			expect(got?.type, name).toBe(f.type);
			expect(got, name).toEqual(f);
		}
	});

	it("decodes ready with the declared capabilities", () => {
		const ready = decode(fixture("ready"));
		expect(ready?.type === "ready" && ready.capabilities).toEqual([
			"data",
			"connectors",
			"db",
			"ask",
			"downloads",
		]);
	});

	it("returns null for a foreign protocol, an unknown type and a bad frame", () => {
		expect(decode({ ...fixture("ready"), v: "trebi-artifact/2" })).toBeNull();
		expect(decode({ type: "ready" })).toBeNull();
		expect(decode({ v: PROTOCOL, type: "hello", runtime: "x" })).toBeNull();
		expect(decode({ v: PROTOCOL, type: "response" })).toBeNull();
		expect(decode({ v: PROTOCOL, type: "error", id: "a", error: { code: 1 } })).toBeNull();
		expect(decode("ready")).toBeNull();
		expect(decode(null)).toBeNull();
	});

	it("has one error fixture for each error code", () => {
		const codes = names("error.").map((n) => n.slice("error.".length));
		expect(codes).toEqual([...ERROR_CODES].sort());
		for (const code of codes) {
			expect((fixture(`error.${code}`).error as { code: string }).code).toBe(code);
		}
	});

	it("uses the protocol version of the fixtures", () => {
		for (const name of [...names("request."), ...names("response."), "hello", "ready"]) {
			expect(fixture(name).v, name).toBe(PROTOCOL);
		}
	});
});
