import type { Column, Row } from "../../src/data/types";

export const dealColumns: Column[] = [
	{ name: "id", type: "string" },
	{ name: "stage", type: "string" },
	{ name: "owner", type: "string" },
	{ name: "amount", type: "float64" },
	{ name: "closed", type: "date" },
];

const stages = ["open", "won", "lost"];
const owners = ["ana", "bo", "cy"];

/** Rows with a known sum for each stage and month. */
export function dealRows(count = 6): Row[] {
	return Array.from({ length: count }, (_v, i) => ({
		id: `d-${String(i + 1).padStart(4, "0")}`,
		stage: stages[i % 3] as string,
		owner: owners[i % 3] as string,
		amount: (i + 1) * 10,
		closed: `2026-${String(9 + (i % 3)).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`,
	}));
}
