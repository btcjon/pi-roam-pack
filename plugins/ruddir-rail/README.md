# Ruddir Rail

A 48px icon rail at the window's left edge, for the Pi's owner on windows of 48rem and wider; on a phone, a strip in the
sidebar drawer. Web only.

- **Top:** Mia, Inbox (with its waiting count), Work, Cockpit, Routines, Memory & World, and `···` (Rule 2 Gate, Studio).
  Mia is the session named "Mia" right below Root, the newest of several; without one her icon opens Root.
  Things are found at Root by kind; one that isn't there has no icon. Inbox opens `ruddir-inbox`'s feed, or the native
  Inbox without one.
- **Rings:** OpenAI Codex and Claude (the longest account-wide quota window outside, the shortest inside; one circle for a
  single window) and System (host RAM outside, disk inside). Amber from 75%, red from 90%, dashed with no quota window.
  A quota circle's tick stands at the share of its window's time gone by: green while no more than that is used, amber
  when more is. Every window's numbers are in the tooltip. Read only while the tab is visible: quotas every 60s, the host
  every 30s. Which providers have a ring: `QUOTAS` in `quota.ts` (Radius has none for now).
- **Bottom:** Plugins, Settings and, under a hairline, the server switcher: the Pi mark with a dot (green while the page is
  connected, amber while it reconnects). Its menu has this server (a link home), Copy server URL, Server settings, Plugins,
  Backup and Restart server (which asks first).

The desktop app draws its own server pill beside the window's buttons, outside the page: no stylesheet here can hide it,
and the app tells the page none of its other servers, so the menu lists this one alone.

Pressing a quota ring opens the Subscriptions pane in a session, else its section of your settings. Pressing System opens
the Cockpit, in the session's area where a session shows, else in the main area.

## On a phone

Below 48rem the rail gives way to a `CodingRailSections` section (`ruddir.rail.dock`) at the top of the coding drawer's
list, under New and Search: a row of the rail's top icons and a row of its rings with their numbers beside them (percent
left for the quotas, shortest window first; percent used for RAM and disk). A quota ring opens the Subscriptions section
of your settings there. Plugins and the server switcher are the desktop's alone; Settings is in the drawer's foot. On a
desktop the section draws nothing.

## What it reads

- `rcarmo.subscriptions`' `Subscriptions` remote, through the copy in `quota-contract.ts`. Chord binds it by a fingerprint
  of its schemas: after an update of that plugin which changes them, the rings go until the copy follows.
  `tests/ruddir-rail.test.mjs` compares the two. With the plugin off there are no quota rings.
- `ruddir.cockpit.hub`'s `hostStats`, through `../ruddir-cockpit/contract.ts`. Without a Cockpit there is no System ring.

## Layout

`rail.css` pads `#root` while the rail is in the page (`:has()`), hides it on whole-page views (`data-area="page"`), and
shifts `--titlebar-area-x` and `--titlebar-area-width` for the page's frame, so its bar still clears a desktop app's window buttons.
