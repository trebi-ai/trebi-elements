import type { Column, Row } from "./types";

const NEEDS_QUOTES = /[",\r\n]/;

function cell(v: Row[string]): string {
	if (v === null || v === undefined) return "";
	const t = String(v);
	return NEEDS_QUOTES.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/** The rows as CSV text with a header line. A column has no value for null. */
export function toCsv(rows: Row[], columns: Column[]): string {
	const names = columns.length ? columns.map((c) => c.name) : Object.keys(rows[0] ?? {});
	const lines = [names.map((n) => cell(n)).join(",")];
	for (const r of rows) lines.push(names.map((n) => cell(r[n] ?? null)).join(","));
	return `${lines.join("\r\n")}\r\n`;
}
