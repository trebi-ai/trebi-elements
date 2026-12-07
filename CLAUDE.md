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
| `contract/` | The fixtures and `CONTRACT.md` of `trebi-artifact/1`, and the dataset fixture in `contract/dataset/` (one `_dataset.json` and two Parquet files). They are vendored byte-identical from `trebi/internal/artifacts/testdata/contract/`. Do not edit them here. |
| `src/runtime/` | The bridge (`bridge.ts`), the frame types and the codec (`protocol.ts`), the capabilities (`capabilities.ts`), the theme (`theme.ts`), and the entry `trebi.ts`. |
| `src/theme/` | `defaults.css` has the dark and light `--t-*` tokens for a page with no host. `color.ts` turns `oklch()` into `rgb()` for ECharts. |
| `src/chart/` | The chart spec `trebi-chart/1` (`spec.ts`, `jsonschema.ts`), the shaping of rows (`shape.ts`, `time.ts`), the ECharts adapter (`echarts.ts`), the theme and formats (`theme.ts`, `format.ts`), and the lazy loading of ECharts (`modules.ts`, `forms/`). Only `forms/`, `modules.ts`, and `ssr.ts` import `echarts`, so that the bundle `index.js` stays small. `ssr.ts` is the entry of the pack `ssr@1` (see "Chart images for mail"). `intl.ts` is the small `Intl` that `ssr.ts` installs where the runtime has none. |
| `src/elements/` | One file for each `t-*` element. `define.ts` registers an element once. `base.ts` has `TElement` (the shadow root, the four states, one run of `load` for each change) and `resolveSource`. The data elements are `t-dataset`, `t-query`, `t-param`, `t-table`, `t-kpi`, `t-form`, and `t-button`. `t-chart` reads the same sources. `t-kpi` also shows a literal value with no dataset. `t-card` shows one list item with no dataset. `t-bars` shows rows of bars with no dataset; `bars.ts` holds its rules with no DOM. `tone.ts` has the five tones and their tokens. `t-markdown` shows Markdown with live blocks. `t-ask` is a prompt box for the `ask` capability. `snapshot.ts` has the `Snapshottable` interface: `t-chart` and `t-kpi` draw themselves as a PNG for an export. |
| `src/markdown/` | `markdown.ts` (marked, the fence rules) and `sanitize.ts` load lazily, as the chunk `markdown-*.js`. `anchor.ts` (static) finds a comment quote in the rendered text and wraps it in `mark`. |
| `src/doc/` | `doc.html` is the viewer page of a doc. `doc.ts` is its module `doc.js`: it answers the host event `snapshot` with `snapshot.result`. |
| `src/canvas/` | `canvas.html` is the viewer page of a canvas. `canvas.ts` is its module `canvas.js` (`CanvasViewer`). `camera.ts` holds the camera math with no DOM, so the unit tests run it in node. |
| `src/data/` | The data layer. `types.ts` has the shapes. `hyparquet.ts` is the default reader: range reads, pruning by `min`/`max` and by month, filters, and aggregates. `duckdb.ts` runs SQL for `t-query`; it loads on the first query only. `store.ts` has `DatasetStore` and `QueryStore`: one result for each distinct query, and the filters of `t-param`. `registry.ts` has one `DataRegistry` for each document. `prune.ts`, `query.ts`, `aggregate.ts`, `expr.ts`, `schema.ts`, `csv.ts`, and `errors.ts` hold the pure parts. |
| `kits/react/` | The pack `react@1`: React pages. `src/` has one entry file for each library (`react.ts`, `recharts.ts`, ...), `src/ui/` the shadcn/ui components, `src/lib/utils.ts` the `cn` helper. `boot.ts` mounts the page. `importmap.json` maps each bare name to a file in the pack or to a pinned CDN URL. `entries.ts` lists the build entries. `theme.css` and `tailwind-config.js` map the shadcn variables to the `--t-*` tokens. `vendor/` has the Tailwind v3 browser build, as it comes from `cdn.tailwindcss.com`. |
| `schema/` | `trebi-chart-1.schema.json`, the JSON Schema of the chart spec, and `t-bars.schema.json`, the JSON Schema of the `t-bars` block. The build copies both to `dist/`. |
| `examples/` | `pipeline.html` is the App page. `charts/*.json` has one spec for each mark. `bars/*.json` has three `t-bars` blocks. `data/deals.json` is the sample dataset. The tests use them, and `trebi` uses `bars/` as a reference for its mail render. |
| `test/unit/` | Node tests. `contract.test.ts` checks the codec against `contract/`. |
| `test/browser/` | Browser tests for chromium and WebKit. |
| `scripts/` | `check-contract.sh` compares `contract/` with `trebi`. `size.mjs` is the size gate. `duckdb-files.ts` is the Vite plugin that emits the DuckDB WASM, its worker, and the Parquet extension as files. `preload-graph.ts` is the Vite plugin that emits `preload.json`: the static import closure of each entry and of each lazy part (`markdown`, `data`, `chart`, `chart:<mark>`, `duckdb`). The daemon reads it to write `modulepreload` tags. `pack.mjs` writes the embed trees `elements@1/`, `react@1/`, and `ssr@1/` with their `manifest.json`, the tarball, and `SHA256SUMS`. It checks that each path in `preload.json` is packed. `ssr-check.mjs` runs `dist-ssr/chart.js` in a bare `node:vm` context, as `trebi` runs it in goja. |
| `dist/`, `dist-react/`, `dist-ssr/`, `pack/` | The build outputs of the elements, of `react@1`, of `ssr@1`, and of `pack.mjs`. They are not in git. |

## Docs

A doc is `doc.md`: Markdown with fenced element blocks. The info string is the element and the block id: ```` ```t-chart #revenue ````. The body is JSON. For `t-chart` the body is the chart spec, plus two block keys: `values` (a list of row objects, the inline rows) and `height` (a number). The fence takes them out of the body before the spec check and sets them as attributes. A body with neither key is the `spec` text as it is. For any other element the body is its attributes (a value that is not text becomes JSON; `text` is the text of the element). The elements are `t-dataset`, `t-query`, `t-param`, `t-chart`, `t-table`, `t-kpi`, `t-card`, `t-bars`, `t-form`, `t-button`, and `t-ask`. A bad body shows an error box and the rest of the page stays. Only top-level fences make elements. HTML in Markdown passes the sanitizer in `sanitize.ts` (allow list, no script, no `javascript:` link, no SVG image).

- Two or more adjacent `t-kpi` blocks share one row, `[part="kpi-row"]`, a grid. Each block keeps its `data-block`.
- `t-kpi` with no `data` and with element text is in literal mode: the text is the value (a number that the server computed). `delta` is the change line. `tone` (`good`, `warn`, `bad`, `info`, `neutral`) sets its color. With no tone, a delta that starts with `+` is good, and one that starts with `-` or `−` is bad. An unknown tone is neutral. With `data`, `delta` and `tone` have no effect.
- The `delta` of `t-kpi` and the trend line of `trend` show as a pill in the tone color. The `info` tone of the pill is neutral. `unit` is smaller text after the value. `spark` is a JSON list of numbers for a trend line under a literal value; a null is a gap. `color` is the palette index (1 to 8) or the hex color of the trend line.
- `t-bars` is rows of horizontal bars with no dataset. `schema/t-bars.schema.json` owns the block, and `trebi` draws the same block in mail. Its keys are `title`, `min`, `max`, `unit`, `format`, `band`, `ref`, `color`, `tones`, `invert`, `series`, `legend`, and `rows`. `format` gives the count of fixed decimals ("0.0" is 1). A row with `values` is stacked: it fills the track with the share of each series. A row with no value shows "no data". A row `tone` wins over `tones`. In a fence, `legend: false` and `invert: false` stay as the text `false`, because a flag of `t-bars` can be false. Bad JSON or `rows` that is not a list shows the error state.
- `t-card` is one list item: a car, a deal, a repository. Its attributes are `heading`, `href`, `subtitle`, `badge`, `tag`, `tone`, `facts`, `image`, and `image-source`. The element text is a Markdown body. `href` makes the heading a link only for `http:` and `https:`. `facts` is a JSON array of text or `{label, value}`; a bad value shows the error state. `tone` colors the left border and the badge; an unknown tone is neutral. `image` is an `https:` URL or a relative path with no `..`; any other value shows no image. The viewer ignores `image-source`: the daemon keeps the original URL of a copied image there for mail. A `t-*` fence in the body makes no element and does not show.
- `doc.html` is served as the entry of a doc, next to `doc.md`, with `/_t/elements@1/` paths. `t-markdown` reads `doc.md` with `fetch`, so the daemon must answer that request from the `Origin: null` frame with CORS, as for data files.
- The daemon replaces the marker `<!--trebi:doc-->` in `doc.html` with its own render of the text: `<div data-prerender>`, with a `.t-skel` placeholder for each block. `t-markdown` shows that child in a slot in place of its skeleton until it draws the Markdown. `doc.html` holds the styles of the prerendered text, with `var(--t-*, <fallback>)`, because the tokens come later. With no daemon, the marker is a comment and nothing changes.
- `doc.html` has `data-trebi-ready="manual"`. `doc.js` posts `page.ready` after `TMarkdown.settled()`: the Markdown is drawn and each block left the loading state, or 10 seconds passed.
- Comments need the `comments` capability. `t-markdown` lists the comments, wraps the quote of an open comment in `mark[data-comment]`, and sets `data-commented` on a commented block. It reads the list again on the host event `comments.changed`. A click posts `comment.focus` with `{comment}` for a highlight and `{block}` for a block. Without the capability, nothing shows and nothing posts.
- A quote that has Markdown marks (`*`, `_`, `` ` ``, `~`) in the source matches the rendered text with those marks removed.
- The host asks for images with the host event `snapshot` `{request, blocks?}`. The page answers with the page event `snapshot.result` `{request, images: {<block id>: {png}}}`, where `png` is base64. A block with no image (a table) is not in the answer. The export uses its data.
- The shapes of `comments`, `assets`, `user`, `comment.focus`, `comments.changed`, `snapshot` and `snapshot.result` are in `src/runtime/protocol.ts`. `trebi` has no fixtures for them yet. Do not add them to `contract/`.

## Chart images for mail

The pack `ssr@1` has one file, `chart.js`: a classic script (IIFE, target es2017) that `trebi` runs in goja to draw a chart for a mail. No page loads it. It is not in `elements@1`, because a share uploads each file of `elements@1`.

- The script sets `globalThis.renderChartSVG(specJSON, rowsJSON, themeJSON, width, height)` and returns an SVG string. It throws an `Error` for a bad spec (`spec <path> <message>; …`), for rows that are not a list of objects, and for a width or height outside 50 to 4000.
- `specJSON` is a trebi-chart/1 spec. `rowsJSON` is a list of row objects; the `filter` of the spec applies to them. `themeJSON` is an object or an empty string: `scheme`, `palette` (a list of colors), `text`, `muted`, `grid`, `axis`, `tooltipBg` (also the background), `fontSans`, `fontMono`, `locale`, and `timeZone`. A missing key takes the light house value (`ssrTheme` in `ssr.ts`).
- It uses `toEChartsOption` with the ECharts SVG renderer in `ssr` mode and `animation: false`, so the image and the page chart have the same option.
- The script uses no DOM and no timer other than `setTimeout` and `clearTimeout`, which the caller stubs. It installs `structuredClone` and a small `Intl` (`intl.ts`) when the runtime has none. The small `Intl` knows English and Portuguese, and it formats dates in UTC only.
- A change that breaks this contract is `ssr@2`.

## Canvases

A canvas is `canvas.json` and one HTML file for each artboard. `trebi` checks the shape on save, and `contract/CONTRACT.md` "Canvases" owns it. The viewer draws the boards on one surface that the person pans and zooms.

- `canvas.html` is served at the root of the content link of a canvas, with `/_t/elements@1/` paths. It reads `canvas.json` with `fetch`. A board path resolves against the root of the link.
- Only the viewer page gets `frame-src <base>`. Each board loads in a frame with `sandbox="allow-scripts"`. A board frame shows only when the board is in view and at least 160 px wide, and at most 16 frames show at one time. Other boards show their title on a card.
- The viewer has Play. A layer over the canvas shows one board in a new frame, scaled to fit and never above 100%, with a bar: Back to the canvas (Escape), the board title, "n of N", previous, next, and Restart. The order is `boardOrder()`, with no wrap. The toolbar Play starts at the first board. A double-click, Enter on a board, and the Play button over a board label start at that board. Restart goes to the first board with a new frame.
- Each move makes a new frame and removes the old one. Never change `src` of a live frame: that adds an entry to the browser history, and the host keeps its own history of `?board=`.
- On each change of Play the viewer sends `canvas.open` `{board}`, and `canvas.close` when Play ends. It sends them also for a change that the host asked for. The host steers Play with `canvas.play` `{board?}` and `canvas.stop`. A `canvas.play` before the canvas loads waits for it. An unknown board from the host sends `canvas.close`. With no host, Play works and posts nothing.
- During Play no preview frame shows. A board in Play has no bridge.
- Wheel: a plain wheel pans in x and y. Ctrl (a trackpad pinch) or ⌘ zooms around the pointer, at most about ×1.28 for each step. Shift with only `deltaY` pans in x. The WebKit gesture events zoom by `scale`. `wheelAction()` in `camera.ts` holds the rule.
- Keys: `+` and `-` zoom, `Shift+1` fits, the arrows pan (Shift for more), Tab goes through the boards in `order`. A focused board out of view comes to the middle. In Play, Escape ends Play and the left and right arrows move.
- A board label hides when it meets a note or another board at the current zoom. The viewer reads the note areas from the layout. A viewer with no size (a hidden host) keeps its camera and fits again when it shows.
- `board.js` is the module of a board page. The daemon adds it to each HTML file of a canvas. It posts to its parent, which is the viewer in Play: `canvas.close` on an Escape that the page does not handle, `canvas.step` `{by}` on a left or right arrow that the page does not handle (not in a text field, no modifier), and `canvas.link` `{href}` on a plain click on a link to an `.html` file of the same origin, after it stops the navigation. A link to a board moves Play. A link to another file of the bundle shows that file in the Play stage. It also posts `page.ready` at `load`. It uses literals, not the `PROTOCOL` import, so that it stays under 1 KiB.
- `canvas.html` has `data-trebi-ready="manual"`. A board shows a spinner until its frame loads. `canvas.js` posts `page.ready` after `canvas.json` and the frames of the first sync load (`framesLoaded()`, at most 3 seconds).
- The viewer box uses `overflow: clip`. With `overflow: hidden`, a focus scrolls the box and the camera and the screen do not agree.

## Rules

- Do not edit `contract/`. A change starts in `trebi`: edit the fixtures there, release `trebi`, then copy them here with the command that `scripts/check-contract.sh` prints. This repository adds no field to the protocol.
- The build sets `process.env.NODE_ENV` (`define` in `vite.config.ts`). A page has no `process`, and ECharts fails without it.
- `kits/react/vendor/` is in `.gitignore` through `vendor/`, so a fresh checkout does not have the Tailwind file. Copy it from another checkout.
- Do not edit `schema/trebi-chart-1.schema.json` without a new spec version. `test/unit/spec.test.ts` checks the small validator in `src/chart/jsonschema.ts` against Ajv. A change to `schema/t-bars.schema.json` that breaks a block needs the same change in the mail render of `trebi`.
- Do not import `echarts` outside `src/chart/forms/`, `src/chart/modules.ts`, and `src/chart/ssr.ts`. A static import puts ECharts in `index.js`, and `pnpm size` fails. `ssr.ts` is a separate build that no page loads.
- The snapshots in `test/unit/snapshots/` hold the ECharts option of each example. When an adapter change is on purpose, run `pnpm test -u` and review the diff.
- `react@1` is one build with one copy of React. Do not mark `react` as external for the libraries. The page, `boot.js`, and each library must share the same chunk. Each new library or shadcn/ui component needs a line in `importmap.json` (`test/unit/importmap.test.ts` checks it).
- `boot.js` loads `@trebi/runtime` and `@trebi/elements` by bare name. The import map sends them to `elements@1`. `trebi` builds the shell page of a React page: the import map, `theme.css`, `tailwind.js`, `<div id="root">`, and a module that calls `mount` of `boot.js`.
- Large libraries (`three`, `plotly`, `@tensorflow/tfjs`, `tone`, `mammoth`) resolve to jsDelivr with a pinned version. The host must be in `cdnHosts` of the content CSP in `trebi`.
- A change to the Tailwind version replaces the file in `kits/react/vendor/`. Do not edit that file.
- An attribute change that breaks an existing page is a new major. Never change the meaning of an attribute in place.
- `trebi.js` posts `page.ready` once for each load, at the `load` event. A page whose `<html>` has `data-trebi-ready="manual"` calls `trebi.ready()` itself.
- `trebi.js` stays small. `scripts/size.mjs` holds the limits. A chunk that only a dynamic `import()` loads (chart, DuckDB) does not count for the entry. It has its own limit. The lazy lines are the chart chunks, `hyparquet`, `duckdb`, and the files in `assets/` (the WASM, the worker, and the Parquet extension).
- The page has an opaque origin. `new Worker(url)` throws there, so a worker starts from a `blob:` URL. WASM needs `'wasm-unsafe-eval'` in the CSP.
- hyparquet is the default reader. DuckDB loads only for `t-query` with `sql`, in lazy chunks. Do not import `src/data/duckdb.ts` statically.
- DuckDB loads Parquet as an extension and asks `extensions.duckdb.org` for it. The CSP blocks that host. So the build puts `parquet.duckdb_extension.wasm` in the pack (`assets/duckdb-ext/`), checks its pinned sha256, and `duckdb.ts` sets `custom_extension_repository` to that folder. A new DuckDB version needs a new path and a new digest in `scripts/duckdb-files.ts`.
- The `filesystem` options of `db.open` in `duckdb.ts` are on purpose. With the defaults, DuckDB reads each file in full instead of by range.
- The daemon must answer a data request from the `Origin: null` frame with CORS and `Accept-Ranges`. DuckDB sends `HEAD` with `Range: bytes=0-` and needs status 206 and a `Content-Length` of the range. The pack server in `test/helpers/packServer.ts` shows the headers.
- A `t-param` filter on a dataset does not reach the SQL of a `t-query`. It filters the result columns of the query.
- A filter of `t-param` and the data of `t-chart` use the same store, so one change reads each distinct query once.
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
pnpm build           # dist/ (elements), dist-react/ (react@1), and dist-ssr/ (ssr@1)
pnpm ssr:check       # dist-ssr/chart.js in a context with no Intl and no DOM; run it after pnpm build
pnpm pack:embed      # pack/elements@1, pack/react@1, pack/ssr@1, tarball; run it after pnpm build
pnpm size            # the size gate; run it after a build
scripts/check-contract.sh [<trebi checkout> | <git ref>]
```

The release has one manifest file for each build, `<lib>-<major>.manifest.json`. Trebi Cloud accepts a runtime build only when it matches that file.

`scripts/check-contract.sh` with no argument compares `contract/` with the newest `trebi` release. With a folder, it compares with that `trebi` checkout. With a git ref, it reads that ref from the repository in `TREBI_REPO` (default `../trebi`). It prints `drift:` or `extra:` for each file that differs, and a re-vendor command.

## CI

`.github/workflows/check.yml` runs on the self-hosted runners.

- `check` runs lint, types, unit tests, build, the SSR check, and size on Linux.
- `browser` runs the browser tests on macOS. The chart tests save screenshots in `test/browser/__screenshots__/`, which is not in git. The Linux runner is Ubuntu 20.04, which Playwright no longer supports.
- `contract` compares `contract/` with the newest `trebi` release. It passes only when a `trebi` release holds the fixtures.

A runner registers to one repository. See "CI runners" in the `CLAUDE.md` at the root of the workspace.
