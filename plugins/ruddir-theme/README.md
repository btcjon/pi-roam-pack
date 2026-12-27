# Ruddir Theme

The Ruddir look for all of Pi Roam. No data, no settings. Light and dark follow the person's own Theme setting.

**Direction, "Obsidian & one cyan":** a calm, precise workstation. Three planes (sunken chrome, the page's canvas, raised
popups) say what is where, so borders can be quiet. Neutrals carry the graphite hue of `ruddir-tokens.css`; light is a warm
off-white. Ruddir cyan, desaturated, marks only focus, selection and information. The main button is ink, not blue.

- `tokens.css`: Elanor's `--semantic-*` tokens. The dark values stand twice (the person's choice, the device's scheme):
  a colour is changed in both, and in light. The test compares them.
- `components.css`: what tokens can't say (button hierarchy, pills, popups, scrollbars). Every rule is `:where()`, so it
  beats Elanor's layered CSS and loses to any plugin's own class. No sizes, no outlines: layout and focus rings stay Elanor's.
  Elanor's class names are matched by their unhashed start (`button-module_root`), so an update that renames a component
  loses its refinement and nothing else. One exception: the working mark's beacon is `!important`, as the comet it
  replaces is the transcript plugin's own class.

- `quiet.ts`, `quiet.css`: background tasks' reports (`[offload]`), scratchpad notes (`[scratchpad]`) and routine starts
  (`[Routine: …]`) are one quiet line in the chat, whole after a press; red when the task failed. Only messages by an agent of the session or a
  plugin that begin with those words; a person's, the agent's answers and cards never match.
- `keep-scroll.ts`: preserves each `[data-transcript-scroller]`'s reading row (or bottom pin) across Pi Roam pane
  splits/unsplits (DOM reparenting) and `display: none` hiding (desktop zoom, same-group tab switches, mobile strip tab
  switches), yielding to `data-restoring` and never interfering with normal scrolling.

A palette of `rcarmo.themes` is set inline on the root and wins over these colours.

`node --test ~/.config/pi/tests/ruddir-theme.test.mjs` checks the token sets, WCAG contrast in both schemes and the `:where()` rule.
