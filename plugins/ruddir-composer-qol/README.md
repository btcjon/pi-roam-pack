# Composer QoL

Two compact, single-conversation quality-of-life features for Pi Roam's composer footer:

1. **Live prompt-cache hit meter pill**
   - Reads the current conversation's already-held `AgentConversation` view (`docs["pi.usage"]` model ledger + newest assistant entry). Zero extra model calls, zero storage bloat.
   - Desktop: displays `uncached ⚡ cached | hit%` right in the composer footer and hides the duplicate built-in `CH %` figure purely via CSS.
   - Mobile / narrow widths (`<= 40rem`): stays visible as a compact `hit%` pill instead of disappearing.
   - Hover shows both session and last-turn exact counts; click/tap opens a popover with **Session** and **Last turn** tabs.

2. **Draft stash & restore (`Ctrl+S` / `Cmd+Shift+S` / tap pill)**
   - Stash an in-progress composer draft in one shortcut (`Ctrl+S` on Windows/Linux, `Cmd+Shift+S` on macOS — avoids hijacking macOS `Cmd+S`) or one tap on the subtle **Stash** pill (visible when a draft is present).
   - While a draft is stashed, a **Restore** pill (or **Swap** when you already started typing) appears with a short preview and a `×` discard button.
   - Pressing `Ctrl+S` / `Cmd+Shift+S` again on an empty composer restores the stashed draft immediately.

## Tests

```sh
node --test test/composer-qol.test.ts
```

## Check

```sh
pi-roam plugin check .
```
