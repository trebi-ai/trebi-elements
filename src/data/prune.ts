import { Schema, timeKey } from "./schema";
import type { Condition, DatasetIndex, IndexFile, Scalar, Where } from "./types";

const MONTH_FOLDER = /(?:^|\/)month=(\d{4})-(\d{2})\//;
const MONTH_RULE = /^month\(([^)]+)\)$/;

/** The files that can hold a row that meets where. Order is kept. */
export function pickFiles(idx: DatasetIndex, where?: Where): IndexFile[] {
	if (!where || Object.keys(where).length === 0) return idx.files;
	const schema = new Schema(idx.schema);
	const partition = (idx.partition ?? []).map((r) => MONTH_RULE.exec(r)?.[1]).find(Boolean);
	return idx.files.filter((f) =>
		Object.entries(where).every(
			([col, cond]) => !outside(f, col, cond, schema) && !(col === partition && month(f, cond)),
		),
	);
}

const list = (c: Condition): Scalar[] =>
	Array.isArray(c) ? c : c !== null && typeof c === "object" ? [] : [c];

/** True when the min and the max of the file show that no value meets the condition. */
function outside(f: IndexFile, col: string, cond: Condition, schema: Schema): boolean {
	const min = f.min?.[col];
	const max = f.max?.[col];
	if (min === undefined || max === undefined || min === null || max === null) return false;
	if (Array.isArray(cond) || cond === null || typeof cond !== "object") {
		const values = list(cond);
		if (values.some((v) => v === null)) return false;
		return values.every((v) => schema.compare(col, v, min) < 0 || schema.compare(col, v, max) > 0);
	}
	if (cond.gte != null && schema.compare(col, max, cond.gte) < 0) return true;
	if (cond.lt != null && schema.compare(col, min, cond.lt) >= 0) return true;
	return false;
}

/** True when the month folder of the file cannot hold a value that meets the condition. */
function month(f: IndexFile, cond: Condition): boolean {
	const m = MONTH_FOLDER.exec(f.path);
	if (!m) return f.path.includes("month=unknown/") ? !hasNull(cond) : false;
	const year = Number(m[1]);
	const mon = Number(m[2]);
	const start = Date.UTC(year, mon - 1, 1) * 1000;
	const end = Date.UTC(year, mon, 1) * 1000;
	const inside = (v: Scalar) => {
		const k = timeKey(v);
		return k === null ? true : k >= start && k < end;
	};
	if (Array.isArray(cond) || cond === null || typeof cond !== "object") {
		const values = list(cond).filter((v) => v !== null);
		return values.length > 0 && !values.some(inside);
	}
	const gte = cond.gte == null ? null : timeKey(cond.gte);
	const lt = cond.lt == null ? null : timeKey(cond.lt);
	return (gte !== null && end <= gte) || (lt !== null && start >= lt);
}

const hasNull = (c: Condition) => c === null || (Array.isArray(c) && c.includes(null));
