import { readFileSync } from "node:fs";
import path from "node:path";
import type { DatasetIndex } from "../../src/data/types";

export const datasetDir = path.resolve(import.meta.dirname, "../../contract/dataset");

export const fixtureIndex = JSON.parse(
	readFileSync(path.join(datasetDir, "_dataset.json"), "utf8"),
) as DatasetIndex;

export type Hit = { path: string; range: string | null };

/** A fetch over the fixture folder. It answers range reads like the content link, and keeps a log. */
export function fixtureFetch(): { fetch: typeof fetch; hits: Hit[] } {
	const hits: Hit[] = [];
	const fn: typeof fetch = async (input, init) => {
		const url = new URL(
			typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
		);
		const name = decodeURIComponent(url.pathname).replace(/^.*\/data\/deals\//, "");
		const range = new Headers(init?.headers).get("Range");
		hits.push({ path: name, range });
		let body: Buffer;
		try {
			body = readFileSync(path.join(datasetDir, name));
		} catch {
			return new Response(
				JSON.stringify({ error: { code: "not_found", message: `No file ${name}` } }),
				{
					status: 404,
				},
			);
		}
		const m = /^bytes=(\d+)-(\d+)$/.exec(range ?? "");
		if (m) {
			const end = Math.min(Number(m[2]), body.length - 1);
			return new Response(new Uint8Array(body.subarray(Number(m[1]), end + 1)), { status: 206 });
		}
		return new Response(new Uint8Array(body), { status: 200 });
	};
	return { fetch: fn, hits };
}
