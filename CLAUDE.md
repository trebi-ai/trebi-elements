# CLAUDE.md

Instructions for humans and coding agents who work in `trebi-elements`.

## What this repository is

`trebi-elements` is the page library of Trebi artifacts. It is public and has the MIT license. It has two parts:

- The page runtime `trebi.js`. It sets `window.trebi` and speaks the bridge `trebi-artifact/1` with the host of the page.
- The web components (`t-*` elements) in `index.js`. They read datasets, call connectors, and draw charts.

A page runs in a sandboxed frame with an opaque origin. The page never reaches `/v1`. It posts frames to the host, and the host calls the daemon.

Trebi embeds a release of this repository and serves it at `/_t/<lib>@<major>/…`. For example, `/_t/elements@1/index.js`. A page pins the major in its manifest (`"elements": "1"`).

This repository may name Trebi. `trebi` owns the contract. This repository follows it.

## Layout

| Folder | What it is |
|---|---|
| `contract/` | The fixtures and `CONTRACT.md` of `trebi-artifact/1`. They are vendored byte-identical from `trebi/internal/artifacts/testdata/contract/`. Do not edit them here. |
| `src/runtime/` | The bridge (`bridge.ts`), the frame types and the codec (`protocol.ts`), the capabilities (`capabilities.ts`), the theme (`theme.ts`), and the entry `trebi.ts`. |
| `src/theme/` | `defaults.css` has the dark and light `--t-*` tokens for a page with no host. `color.ts` turns `oklch()` into `rgb()` for ECharts. |
| `src/chart/` | The chart spec `trebi-chart/1` (`spec.ts`, `jsonschema.ts`), the shaping of rows (`shape.ts`, `time.ts`), the ECharts adapter (`echarts.ts`), the theme and formats (`theme.ts`, `format.ts`), and the lazy loading of ECharts (`modules.ts`, `forms/`). Only `forms/` and `modules.ts` import `echarts`, so that the bundle `index.js` stays small. |
| `src/elements/` | One file for each `t-*` element. `define.ts` registers an element once. |
| `src/data/` | The shapes of the dataset reader (`types.ts`). The readers come later. |
| `kits/react/` | The pack `react@1`: React pages. `src/` has one entry file for each library (`react.ts`, `recharts.ts`, ...), `src/ui/` the shadcn/ui components, `src/lib/utils.ts` the `cn` helper. `boot.ts` mounts the page. `importmap.json` maps each bare name to a file in the pack or to a pinned CDN URL. `entries.ts` lists the build entries. `theme.css` and `tailwind-config.js` map the shadcn variables to the `--t-*` tokens. `vendor/` has the Tailwind v3 browser build, as it comes from `cdn.tailwindcss.com`. |
| `schema/` | `trebi-chart-1.schema.json`, the JSON Schema of the chart spec. The build copies it to `dist/`. |
| `examples/` | `pipeline.html` is the App page. `charts/*.json` has one spec for each mark. `data/deals.json` is the sample dataset. The tests use them. |
| `test/unit/` | Node tests. `contract.test.ts` checks the codec against `contract/`. |
| `test/browser/` | Browser tests for chromium and WebKit. |
| `scripts/` | `check-contract.sh` compares `contract/` with `trebi`. `size.mjs` is the size gate. `pack.mjs` writes the embed trees `elements@1/` and `react@1/` with their `manifest.json`, the tarball, and `SHA256SUMS`. |
| `dist/`, `dist-react/`, `pack/` | The build outputs of the elements, of `react@1`, and of `pack.mjs`. They are not in git. |

The data readers and the other elements are added by later changes.

## Rules

- Do not edit `contract/`. A change starts in `trebi`: edit the fixtures there, release `trebi`, then copy them here with the command that `scripts/check-contract.sh` prints. This repository adds no field to the protocol.
- Do not edit `schema/` without a new spec version. `test/unit/spec.test.ts` checks the small validator in `src/chart/jsonschema.ts` against Ajv.
- Do not import `echarts` outside `src/chart/forms/` and `src/chart/modules.ts`. A static import puts ECharts in `index.js`, and `pnpm size` fails.
- The snapshots in `test/unit/snapshots/` hold the ECharts option of each example. When an adapter change is on purpose, run `pnpm test -u` and review the diff.
- `react@1` is one build with one copy of React. Do not mark `react` as external for the libraries. The page, `boot.js`, and each library must share the same chunk. Each new library or shadcn/ui component needs a line in `importmap.json` (`test/unit/importmap.test.ts` checks it).
- `boot.js` loads `@trebi/runtime` and `@trebi/elements` by bare name. The import map sends them to `elements@1`. `trebi` builds the shell page of a React page: the import map, `theme.css`, `tailwind.js`, `<div id="root">`, and a module that calls `mount` of `boot.js`.
- Large libraries (`three`, `plotly`, `@tensorflow/tfjs`, `tone`, `mammoth`) resolve to jsDelivr with a pinned version. The host must be in `cdnHosts` of the content CSP in `trebi`.
- A change to the Tailwind version replaces the file in `kits/react/vendor/`. Do not edit that file.
- An attribute change that breaks an existing page is a new major. Never change the meaning of an attribute in place.
- `trebi.js` stays small. `scripts/size.mjs` holds the limits. A chunk that only a dynamic `import()` loads (chart, DuckDB) does not count.
- The page has an opaque origin. `new Worker(url)` throws there, so a worker starts from a `blob:` URL. WASM needs `'wasm-unsafe-eval'` in the CSP.
- ECharts cannot do color math on `oklch()`. Convert each token with `toRgb`.
- Trebi.app uses WKWebView. Browser tests run on chromium and on WebKit.
- A failure shows the text of the daemon error, as it is. Do not make up a new message for an error code.
- Write all prose in ASD-STE100 Simplified Technical English. Write one paragraph per line, with no hard wraps. Keep comments short.
- Do not put secrets in this repository. It is public.

## Commands

Use pnpm.

```bash
pnpm install
pnpm lint            # biome
pnpm typecheck       # tsc
pnpm test            # unit tests in node
pnpm test:browser    # chromium and WebKit; TREBI_BROWSERS=chromium to run one
pnpm build           # dist/ (elements) and dist-react/ (react@1)
pnpm pack:embed      # pack/elements@1, pack/react@1, tarball; run it after pnpm build
pnpm size            # the size gate; run it after a build
scripts/check-contract.sh [<trebi checkout> | <git ref>]
```

`scripts/check-contract.sh` with no argument compares `contract/` with the newest `trebi` release. With a folder, it compares with that `trebi` checkout. With a git ref, it reads that ref from the repository in `TREBI_REPO` (default `../trebi`). It prints `drift:` or `extra:` for each file that differs, and a re-vendor command.

## CI

`.github/workflows/check.yml` runs on the self-hosted runners.

- `check` runs lint, types, unit tests, build, and size on Linux.
- `browser` runs the browser tests on macOS. The chart tests save screenshots in `test/browser/__screenshots__/`, which is not in git. The Linux runner is Ubuntu 20.04, which Playwright no longer supports.
- `contract` compares `contract/` with the newest `trebi` release. It passes only when a `trebi` release holds the fixtures.

A runner registers to one repository. See "CI runners" in the `CLAUDE.md` at the root of the workspace.
