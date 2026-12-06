import runtime from "react/jsx-runtime";

// A compiled page imports jsx and jsxs. jsxDEV is for a build that kept the dev runtime.
export const { Fragment, jsx, jsxs } = runtime;
export const jsxDEV = (type: unknown, props: unknown, key?: string) =>
	runtime.jsx(type as never, props as never, key);
