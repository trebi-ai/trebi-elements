# trebi-elements

The page library of [Trebi](https://github.com/trebi-ai/trebi) artifacts. It has the page runtime `trebi.js` and the `t-*` web components.

A page loads the runtime from the daemon that serves it:

```html
<script type="module" src="/_t/elements@1/index.js"></script>
```

`trebi.js` sets `window.trebi`. A page asks for a capability with `trebi.use(name)`:

```js
const db = await trebi.use("db");
const note = await db?.get("notes", "deal-5521");
```

`use` returns `null` when the manifest of the page does not declare the capability. The capabilities are `data`, `connectors`, `db`, `ask`, `downloads`, `assets`, `comments`, and `user`.

The page talks to its host over the bridge `trebi-artifact/1`. The frames are in `contract/CONTRACT.md`. `trebi.js` tells the host with `page.ready` when the page is drawn: at the `load` event, or when the page calls `trebi.ready()` and its `<html>` has `data-trebi-ready="manual"`.

## Bars and chart images

`t-bars` draws rows of horizontal bars, plain or stacked, with no dataset. `schema/t-bars.schema.json` has the block, and `examples/bars/` has three blocks.

The pack `ssr@1` has `chart.js`, a classic script that draws a chart spec as an SVG string with no DOM: `renderChartSVG(specJSON, rowsJSON, themeJSON, width, height)`. Trebi uses it to put a chart image in a mail.

## Canvases

The canvas viewer `canvas.html` shows the boards of `canvas.json` on one surface. A wheel pans, and Ctrl or ⌘ with the wheel (or a pinch) zooms. Play shows one board at a time, in the order of the boards: use the Play button, a double-click, or Enter on a board. Escape ends Play, and the arrow keys move. The host keeps the board in its address and steers Play with the events `canvas.play` and `canvas.stop`. Each board page loads `board.js`, which sends Escape, the arrow keys and the links between boards to the viewer.

## Develop

```bash
pnpm install
pnpm check          # lint, types, unit tests, build, SSR check, size
pnpm test:browser   # chromium and WebKit
```

`CLAUDE.md` has the layout, the rules, and the CI jobs.

## License

MIT. See `LICENSE`.
