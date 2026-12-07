import { define } from "./elements/define";
import { TAsk } from "./elements/t-ask";
import { TBars } from "./elements/t-bars";
import { TButton } from "./elements/t-button";
import { TCard } from "./elements/t-card";
import { TChart } from "./elements/t-chart";
import { TDataset } from "./elements/t-dataset";
import { TForm } from "./elements/t-form";
import { TKpi } from "./elements/t-kpi";
import { TMarkdown } from "./elements/t-markdown";
import { TParam } from "./elements/t-param";
import { TQuery } from "./elements/t-query";
import { TTable } from "./elements/t-table";

export * from "./runtime/trebi";
export {
	TAsk,
	TBars,
	TButton,
	TCard,
	TChart,
	TDataset,
	TForm,
	TKpi,
	TMarkdown,
	TParam,
	TQuery,
	TTable,
};

// Each t-* element registers here. A name that is taken stays with its first owner.
// The sources come first, so that an element finds the store of a name when it starts.
if (typeof customElements !== "undefined") {
	define("t-dataset", TDataset);
	define("t-query", TQuery);
	define("t-param", TParam);
	define("t-chart", TChart);
	define("t-table", TTable);
	define("t-kpi", TKpi);
	define("t-card", TCard);
	define("t-bars", TBars);
	define("t-form", TForm);
	define("t-button", TButton);
	define("t-markdown", TMarkdown);
	define("t-ask", TAsk);
}
