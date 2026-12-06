export * from "lodash-es";
// The package has a default export, which is the callable lodash. The types do not list it.
// @ts-expect-error TS2724
export { default } from "lodash-es";
