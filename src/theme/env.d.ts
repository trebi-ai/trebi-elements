declare module "*.css?inline" {
	const css: string;
	export default css;
}

declare module "*.css?raw" {
	const css: string;
	export default css;
}

declare module "virtual:duckdb-files" {
	export const wasmUrl: string;
	export const workerUrl: string;
	export const extensionsUrl: string;
}
