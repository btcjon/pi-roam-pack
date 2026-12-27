# Ruddir GenUI

Agents answer with live UI that looks native to Pi Roam: tables, figures, choices, forms, charts, diffs. A surface is
kept on the server, so everyone in the session sees the same one and the agent can change it in place.

## Tools (`ruddir__genui__tools`)

- `render_ui`: takes A2UI v1.0 JSON or OpenUI Lang, checks it, stores it and draws it. Answers its reference.
- `update_ui`: `set`, `append` and `remove` at `@path`s, all or none.
- `guide`: how to write a UI and every component, from the same catalog the checks use.

## Fences

A code block of an answer in one of these is drawn where it stands:

- `a2ui`: A2UI v1.0 JSON
- `openui`: OpenUI Lang
- `dsh-ui`: the older format, so earlier messages keep working

A block that can't be read stays the code it was, with the reason. Pictures, films and sounds from elsewhere are links:
nothing is fetched until a person opens it.

## Layout

Components follow the width of their container, not of the window. A table in less than 560px is a list of cards.

## Why no OpenUI package

`core/openui.ts` is a parser of our own. `@openuidev/a2ui` 0.5.0 is an experimental profile and brings its own React
runtime and zod; its catalog would stand beside ours. Here one catalog (`core/catalog.ts`) serves the parser, the checks
and the guide, and the plugin installs nothing at run time.

## Beside `superdao.genui`

Both can run: blocks that plugin already marks are left to it. Their tools and prompts overlap, though, so an agent
would have two ways to do one thing. Turn `superdao.genui` off once this one is installed. What this one does not have:
its gallery, its panel (a `"panel": true` block is drawn in place) and `svg` fences.

## Development

```sh
npm install
npm test             # formats, patches, table rows, the worker with a real server
npm run test:page    # in a browser: set CHROMIUM_BIN to a Chromium
npm run check        # types, lint, pi-roam plugin check
```

`GENUI_SNAPSHOTS=<folder> npm run test:page` also writes what was drawn, as pages. The tests run in a temporary copy
(`scripts/test.mjs`), because Pi Roam does not build a plugin that has Pi Roam in its own `node_modules`.
