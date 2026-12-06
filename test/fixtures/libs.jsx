import { Chart } from "chart.js/auto";
import * as d3 from "d3";
import _, { debounce } from "lodash";
import { evaluate } from "mathjs";
import Papa from "papaparse";
import { useEffect, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { cn } from "@/lib/utils";

export default function App() {
	const canvas = useRef(null);
	const [chart, setChart] = useState("none");
	useEffect(() => {
		const c = new Chart(canvas.current, {
			type: "bar",
			data: { labels: ["a"], datasets: [{ data: [1] }] },
			options: { animation: false },
		});
		setChart(c.config.type);
		return () => c.destroy();
	}, []);

	const rows = Papa.parse("a,b\n1,2", { header: true }).data;
	const sheet = XLSX.utils.aoa_to_sheet([[1, 2]]);
	return (
		<div data-ready>
			<canvas ref={canvas} width="100" height="50" />
			<p>lodash: {_.chunk([1, 2, 3], 2).length}</p>
			<p>debounce: {typeof debounce}</p>
			<p>d3: {d3.scaleLinear().domain([0, 10]).range([0, 100])(5)}</p>
			<p>mathjs: {evaluate("2 + 3 * 4")}</p>
			<p>papaparse: {rows[0].b}</p>
			<p>xlsx: {sheet["!ref"]}</p>
			<p>chartjs: {chart}</p>
			<p>cn: {cn("p-2", "p-4")}</p>
		</div>
	);
}
