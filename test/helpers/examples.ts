/// <reference types="vite/client" />
import deals from "../../examples/data/deals.json";
import type { Row } from "../../src/data/types";

export const dealRows = deals as Row[];

const specs = import.meta.glob("../../examples/charts/*.json", {
	eager: true,
	import: "default",
}) as Record<string, unknown>;

/** The example specs by file name, without the extension. */
export const exampleSpecs: Record<string, unknown> = Object.fromEntries(
	Object.entries(specs).map(([file, spec]) => [file.replace(/^.*\/|\.json$/g, ""), spec]),
);
