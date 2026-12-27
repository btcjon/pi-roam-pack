# Rule 2 Approvals

- **Send gate**: an agent's call that messages people or outside bots, publishes, gives access or spends waits until Owner
  approves it in his Inbox.
- **Rule 2 cards**: agents ask Owner with a structured card before a delete, a taste choice or a restart.
- **Bash rules** and the **audit log** of Owner's decisions, in the Rule 2 Gate thing.

## How the send gate works

A hook on every tool call (`gate.ts`): the agents' own, their scripts' nested calls, their subagents' and background tasks'.

1. `sends.ts` judges the call by the operation it runs, never by words in its text. A call that sends nothing runs at once.
2. A send raises one request to the Pi's owner with service, recipient, text, cost and the whole call. The call sleeps.
3. On a yes the server (`desk.ts`) checks the request itself: approved, by the owner, within the hour, not used before.
   Then the call runs. A no, no answer within a day, an error or a closed request: nothing is sent.

One yes is for that call alone. The same call again, or a changed one, asks again. Once Owner was asked, his answer decides:
the call isn't judged again, and a no is final.

A press in Owner's browser (Aside) that doesn't open its page itself acts on the page left open before. The yes counts only
while the browser stayed there: after any agent of the session moved it, or the session's worker slept, the call is refused
and the agent asks again. A call that opens the page and presses in one go has no such limit.

A card from a private place says in lists and notices only that something waits; its words show after "Show" on the card.

Owner turns the gate off or on in Settings; no agent tool can. If the gate fails to read a call, it stops the call when it
could send: any MCP server or outside bot, or a command that names something that sends. If the server doesn't answer
within 30 seconds, the send isn't made. Stop ends a waiting call at once and takes its card back.

## Rules

- `apps.ts`: Executor's apps and other MCP servers. An unknown change asks where people are; an unknown read never does.
- `shell.ts`: commands, taken apart by `words.ts` (variables, pipes, here-documents, commands in commands). A request that
  writes to an address it can't work out asks. `program.ts`: reads the JavaScript of Executor's `execute` without running it.
- **Aside** (`browser.ts`): the page a press acts on decides, never an address typed into a field. `script.ts` reads the code,
  `target.ts` says which element a press means, `tabs.ts` remembers pages, tabs and variables between calls. A page adds to
  what may be open, it never takes away. After code that changes what buttons say, their names no longer count.
- **Job applications** (`jobs.ts`): every press that could be the last one asks, with company, role and page on the card. A form
  is known by its address (Greenhouse, Ashby, Lever, Workable and others, a careers page), by its fields, or by the button's
  name. Free is only what surely is a field, and a button whose whole name is known to go on: "Next", "Save and continue",
  "Upload file". A listing with a review heading or "Step 4 of 4" makes "Next" ask too. On these
  pages anything unnamed asks, so press by name, or list the page (`snapshot`) and press by number in the next call.
- On our own pages (this machine, `pi.example.com`, primary-host's tailnet names and address: `THIS_PI`) only what is known to be
  harmless runs: links, tabs, fields and the button names in `HARMLESS_HERE` ("New work item", "File", "Preview"). An id
  alone, "OK", a name not listed there, and every request but one to this Pi's own plugins (`/x/…`) asks. Another tailnet
  address may be another Pi, so both that and what holds for outside pages counts there.
- A request counts as sending unless its method surely reads, and so does `fetch` or a library under another name.
- `onepassword.ts`: Executor's app `1password-vault` and the `op` command. Agents use 1Password without asking: they find, make,
  change and archive items, and run commands with secrets (`op run -- cmd`, where `cmd` is judged like any other). Asked about:
  sharing an item, any operation of the app that isn't on its list, a change to the app's own code, and in the shell
  moving an item to another vault, what deletes for good (`--archive` doesn't), and what changes people, access or tokens.
- Showing a secret asks too: the app's `secrets.reveal`, `op read`, `op item get --reveal`, `--otp` or as JSON (which has every
  value), `op document get`, `op inject`, and `op run --no-masking`. With `-o` and a file `op read`, `op document get` and `op inject`
  don't ask. A secret taken into a variable or a pipe asks as well ("may show"): use `op run`.
- Paid runs at Apify, Exa and Browserless ask before they start.
- Without a question: reads, drafts, his Notion pages, events without guests, NotebookLM, his own GitHub (`your-github-user`), git,
  deploys, Pushover to his phone, messages between his own agents.

## Secrets on cards

A card names the item, the field and who gets it, never a value. When a name is only known as the call runs, the card says so
and shows the whole call. What `op item create` or `edit` sets, and what is set before an `op` command (`P=… op run`), shows as `[hidden]`, as does what an unknown operation of
`1password-vault` is given. A call that needs a card gets none, and is refused, when it also saves something the gate can't
cut out: a program that uses `items.create`, `items.update` or `files.attach`, or a command that saves from a template, a
pipe, a file, a document or a value like `$1`. The agent is told to save the secret in a call of its own first. A program that keeps the app in a variable and creates or
updates something is refused too, as Pi can't tell what it saves.

## What it can't see

- **Scripts in files and unknown programs.** `node send.js`, `make notify`, a server or cron job an agent wrote. It reads a
  command's text, not the files it runs.
- **Services it doesn't know.** A request with its address written out to a host on no list runs, unless it is a webhook.
- **A secret's way after that.** A file written with `op read -o` can be printed by the next command, and a command under
  `op run` can print a secret in another form, which `op` doesn't hide.
- **Two cards for one share.** The 1Password app pauses for a yes of its own, and the gate asks again when a paused Executor
  call is continued. So one share or reveal may ask twice (read in the code, not tried).
- **Browser presses it can't name** on pages it doesn't list as people-facing: a press there runs.
- **Job forms that look like none**: a form at an address that says nothing of jobs, whose fields nobody listed or filled in by
  their names, sent by a button that isn't called "Submit", "Apply" or the like. Also a last button called "Next" or "Continue"
  on a page whose listing doesn't say that it is the last step, or that nobody listed.
- **What a page does by itself**: its own scripts, a form that sends as a box is ticked or a file is chosen, a "Next" the page
  renames before it is pressed. And `value` set on an `<input type=submit>`, which gives that button another name.
- **The machine's user.** Agents' commands run as Owner's own user, who can reach Pi's data and sign-in link. The gate asks
  for the known commands (`pi-roam owner-link`, starting a Pi, changing this plugin's files), not for every way there.
- **Plugins' own code.** A plugin that sends from its server or page (the direct relay to a bot, Voice, webhooks) isn't a
  tool call. Any plugin an agent installs runs without this gate.
- **What a started job does later**: a deployed site, a workflow, a scheduled job.
- **This plugin missing.** If it is removed, off, or a file of it doesn't build or load, Pi starts all the same and nothing
  holds sends. A call that still waits then goes out without an answer. No code in here can prevent that. What helps is
  in the folder this version was built in: `undo/undo-send-gate.mjs` declines every waiting send before it takes the gate
  out (and refuses while the gate Pi runs is broken: put the good one back first), and `pre-apply/gate-check.mjs` refuses a roll-out whose gate doesn't hold a test mail. Neither sees a `pi-roam
  apply` or a removal done by hand. The switch in Settings has no such effect: a call that asked follows its answer.
- **Text kept elsewhere**: for a saved draft or a file the card says that the text isn't in the call.
- **Model use.** What agents' own models cost, and pictures from `pi__model_tools` or a subscription, isn't asked about.

## Tests

```sh
node --import @earendil-works/pi-roam/v1/testing/register --test --test-force-exit test/*.test.ts
```

`GATE_TEST_PLUGINS=<folder>:<folder>` adds the tests with Offload and the connectors. The mail server is a fake.
`test/known.test.ts` compares with the gate of 25 December: what that one held may only pass when it is on the list there,
with its reason. `fixtures/held-before.json` is that gate's judgement, frozen: add to it, never take a call out.
`test/card.test.tsx` draws the card in the Inbox: `--import @earendil-works/pi-roam/v1/testing/page`, with `ruddir-inbox` beside this folder.
