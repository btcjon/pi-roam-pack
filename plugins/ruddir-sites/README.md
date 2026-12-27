# Sites

Small static sites kept on this Pi. An agent (`save-site`) or a person (**New site**) saves one self-contained HTML page;
it is public at once.

- **Files:** `~/.local/share/pi/ruddir-sites/<slug>/index.html`. A slug is `^[a-z0-9][a-z0-9-]{0,62}$`; `..`, hidden files
  and links out of the folder are never served.
- **Public:** every saved site opens for anyone who has or guesses its address, with no sign-in, at
  `https://pi.example.com/x/ruddir-sites/s/<slug>/` (what Copy URL copies). Search engines are asked not to list it.
  Never save private matters here. Deleting a site takes it offline at once.
- **Share to Ruddir Sites:** publishes an HTML widget (its newest version) or a Markdown document and copies its address:
  in a tab's right-click menu (`ruddir-tab-copy`), in the tabs' ⋯, and in ⌘K as **Share current artifact to Ruddir
  Sites**. Sharing the same one again updates its page at the same address; another with the same title gets `-2`.
  Refused for anything in a place whose name says `(Private)`. A widget's saved state is not published: its page starts
  empty, and `pi.send` doesn't work there. `pane-menu.tsx` replaces the layout plugin's whole ⋯ menu; compare it after a
  Pi Roam update.
- **Sandbox:** a site has an origin of its own and can't reach Pi. That also means it can't load its own folder's other
  files: inline CSS and JavaScript, or load them from https.
- **Leak guard:** a save is refused, and a file put into the folder by hand is not served, when it looks like it holds a private key, an API key, a token or a `.env` secret.
  It names the kind and line, never the text. It is a net for accidents, not a proof that a page is clean.

`node --test ~/.config/pi/tests/ruddir-sites.test.mjs` runs the rules; `test/server.test.ts` runs a real server
and `test/share.test.tsx` the page's parts (they need `@earendil-works/pi-roam`, and the page's `jsdom`, in a
`node_modules` above them).
