import { expect, it, vi } from "vitest";
import * as modules from "../../src/chart/modules";
import type { TChart } from "../../src/elements/t-chart";
import "../../src/index";
import { until } from "../helpers/page";

vi.mock("../../src/chart/modules", { spy: true });

it("starts the chart modules before the rows arrive", async () => {
	const el = document.createElement("t-chart") as TChart;
	el.setAttribute(
		"spec",
		JSON.stringify({
			data: "deals",
			mark: "bar",
			x: { field: "owner" },
			y: { field: "seats", aggregate: "sum" },
		}),
	);
	// The reader holds the rows: they never arrive.
	el.reader = { index: () => new Promise(() => {}), rows: () => new Promise(() => {}) };
	document.body.append(el);
	try {
		await until(() => vi.mocked(modules.loadChartModules).mock.calls.length > 0);
		expect(vi.mocked(modules.loadChartModules).mock.calls[0]).toEqual(["bar"]);
		expect(el.getAttribute("data-state")).toBe("loading");
	} finally {
		el.remove();
	}
});
