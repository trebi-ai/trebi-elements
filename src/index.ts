import { define } from "./elements/define";
import { TChart } from "./elements/t-chart";

export * from "./runtime/trebi";
export { TChart };

// Each t-* element registers here. A name that is taken stays with its first owner.
if (typeof customElements !== "undefined") {
	define("t-chart", TChart);
}
