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

The page talks to its host over the bridge `trebi-artifact/1`. The frames are in `contract/CONTRACT.md`.

## Develop

```bash
pnpm install
pnpm check          # lint, types, unit tests, build, size
pnpm test:browser   # chromium and WebKit
```

`CLAUDE.md` has the layout, the rules, and the CI jobs.

## License

MIT. See `LICENSE`.
