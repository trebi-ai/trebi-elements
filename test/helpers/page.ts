import { inject } from "vitest";
import { HyparquetReader } from "../../src/data/hyparquet";
import { applyQuery } from "../../src/data/query";
import { DataRegistry } from "../../src/data/registry";
import { Schema } from "../../src/data/schema";
import type { Column, DatasetIndex, Reader, Row, RowSet, RowsQuery } from "../../src/data/types";
import type { DataRequest } from "./packServer";

export const origin = inject("packServer");

/** Each test file uses its own page id. The log of the stand-in daemon is per id. */
export const pageId = `d${Math.random().toString(36).slice(2, 10)}`;
export const dataBase = new URL(`${origin}/a/${pageId}/data/`);

/** The index that the stand-in daemon serves. It is the fixture of trebi. */
export async function fetchIndex(): Promise<DatasetIndex> {
	return (await fetch(`${dataBase}deals/_dataset.json`)).json();
}

/** The requests that the stand-in daemon got for data files, since the last reset. */
export async function dataLog(): Promise<DataRequest[]> {
	return (await fetch(`${origin}/__log?id=${pageId}`)).json();
}

export async function resetLog(): Promise<void> {
	await fetch(`${origin}/__log/reset?id=${pageId}`);
}

/** A reader over the fixture on the stand-in daemon. It counts the reads. */
export class CountingReader implements Reader {
	readonly inner: HyparquetReader;
	reads: RowsQuery[] = [];

	constructor(footerBytes = 8192) {
		this.inner = new HyparquetReader(dataBase, { footerBytes });
	}

	index(ds: string) {
		return this.inner.index(ds);
	}

	read(ds: string, q?: RowsQuery) {
		this.reads.push(q ?? {});
		return this.inner.read(ds, q);
	}

	forget(ds: string) {
		this.inner.forget(ds);
	}
}

/** A reader over rows in memory, for tests that need exact numbers. */
export function rowsReader(columns: Column[], rows: Row[]): Reader & { reads: RowsQuery[] } {
	const schema = new Schema(columns);
	const reads: RowsQuery[] = [];
	return {
		reads,
		index: () => Promise.reject(new Error("not used")),
		async read(_ds, q = {}): Promise<RowSet> {
			reads.push(q);
			const out = applyQuery(rows, q, schema);
			return { columns, rows: out.rows, total: out.total, version: 1, asOf: "" };
		},
	};
}

const hosts: HTMLElement[] = [];

/** Puts the HTML into the page. Elements start in tree order. */
export function mount(html: string): HTMLElement {
	const host = document.createElement("div");
	host.style.cssText = "width: 640px; padding: 16px;";
	hosts.push(host);
	document.body.append(host);
	host.innerHTML = html;
	return host;
}

export function cleanup(): void {
	for (const h of hosts.splice(0)) h.remove();
	DataRegistry.install(document);
	delete (window as { trebi?: unknown }).trebi;
}

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits for a named event on an element. */
export function once(el: EventTarget, name: string): Promise<void> {
	return new Promise((resolve) => el.addEventListener(name, () => resolve(), { once: true }));
}

/** Polls until the check returns a value that is not false, null or undefined. */
export async function until<T>(check: () => T | false | null | undefined, ms = 5000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = check();
		if (v) return v;
		if (Date.now() > end) throw new Error("until: timeout");
		await wait(20);
	}
}

/** A stand-in for the runtime of the page. `caps` holds the capabilities that `use` returns. */
export function fakeTrebi(
	caps: Record<string, unknown>,
	extra: Record<string, unknown> = {},
): void {
	(window as unknown as { trebi: unknown }).trebi = {
		use: async (name: string) => {
			if (!(name in caps)) throw new Error(`No capability ${name}`);
			return caps[name];
		},
		onTheme: () => () => {},
		on: () => () => {},
		emit: () => {},
		...extra,
	};
}

/** The count of `draw` events of an element. */
export function countDraws(el: Element): { readonly n: number } {
	const c = { n: 0 };
	el.addEventListener("draw", () => c.n++);
	return c;
}

/** Waits for the state of an element. */
export const ready = (el: Element, state = "ready") =>
	until(() => el.getAttribute("data-state") === state || false);

/** The text of the parts of an element in its shadow root, without the style rules. */
export const textOf = (el: Element): string =>
	[...(el.shadowRoot?.querySelectorAll("[part=state],[part=content]") ?? [])]
		.map((x) => x.textContent)
		.join(" ");
