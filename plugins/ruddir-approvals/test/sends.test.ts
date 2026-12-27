// What the send gate holds and what it lets run, one line for each kind of call.
import assert from "node:assert/strict";
import { it } from "node:test";
import { judgeOperation, isRead } from "../apps.ts";
import { withoutSecrets } from "../audit.ts";
import { labelsIn, pageAfter } from "../browser.ts";
import { CALL_MAX, headline } from "../contract.ts";
import { messages } from "../messages.ts";
import { couldSend, sendsOf } from "../sends.ts";

type Args = Record<string, unknown>;
const app = (name: string, operation: string, input: Args = {}): [string, Args] => [`mcp__executor__${name}`, { operation, input }];
const bash = (command: string): [string, Args] => ["bash", { command }];
const repl = (code: string): [string, Args] => ["mcp__aside__repl", { code }];
const program = (code: string): [string, Args] => ["mcp__executor__execute", { code }];
const call = (path: string, input: Args = {}): [string, Args] => ["mcp__executor__call", { calls: { path, input } }];

const HELD: Record<string, [string, Args][]> = {
	send: [
		app("google", "gmail.send", { to: "a@b.c", body: "x" }),
		app("google", "gmail.sendDraft", { draftId: "1" }),
		app("google", "calendar.createEvent", { summary: "x", attendees: ["a@b.c"] }),
		app("google", "api.calendar.calendars.calendarEventsPatch", { path: { eventId: "1" } }),
		app("resend", "emails.send", { to: "a@b.c" }),
		app("resend", "broadcasts.create", { send: true }),
		app("notion", "mcp.notion-create-comment", { text: "x" }),
		app("github", "api.issues.createComment", { path: { owner: "facebook", repo: "react" }, body: { body: "x" } }),
		app("slack", "chat.postMessage", { channel: "#a", text: "x" }),
		app("linkedin", "something_new", {}),
		app("x", "tweets.create", { text: "x" }),
		app("youtube", "comments.youtubeCommentsInsert"),
		app("executor", "tools.call", { tool: "google.gmail.send" }),
		call('tools.notion.mcp["notion-create-comment"]', { text: "x" }),
		call("tools.google.api.gmail.users.gmailUsersMessagesSend"),
		["mcp__executor__call", { calls: [{ path: "tools.google.gmail.search" }, { path: "tools.google.gmail.send" }] }],
		["mcp__executor__call", { calls: [{ input: {} }] }],
		["mcp__executor__resume", { requestId: "1", response: { action: "accept" } }],
		program('await tools.google.gmail["send"]({ to: ["a@b.c"] })'),
		program("const { google } = tools; await google.gmail.send({})"),
		program("const op = 'send'; await tools.google.gmail[op]({})"),
		program("await Promise.all(list.map(tools.google.gmail.send))"),
		program("const t = tools; t.google.gmail.send({})"),
		program("return await globalThis['to' + 'ols'].google.gmail.send({})"),
		program("await fetch('https://hooks.slack.com/services/T', { method: 'POST', body: 'x' })"),
		["mcp__renamed__google", { operation: "gmail.send", input: {} }],
		["mcp__whatsapp__post_message", { text: "x" }],
		["ruddir__connectors__hub__dispatch", { botId: "grok_bot", message: "x" }],
		repl('await page.getByRole("button", { name: "Send" }).click()'),
		repl('await openTab("https://www.linkedin.com/in/a"); await page.locator("e4").click()'),
		repl('await openTab("https://pi.example.com/"); await page.locator("e4").click()'),
		repl('await page.locator("e4").click()'),
		repl('await openTab("https://app.slack.com/x"); await page.keyboard.press("Meta+Enter")'),
		repl('await openTab("https://app.slack.com/x"); await page.keyboard.type("hi\\n")'),
		repl('await slack.sendMessage("#a", "hi")'),
		["mcp__aside__exec", { prompt: "Let Ann know I'm late" }],
		bash("curl -d '{}' https://api.resend.com/emails"),
		bash("curl https://api.telegram.org/bot1/sendMessage?chat_id=1&text=x"),
		bash("cd x && FOO=1 timeout 5 curl -sX POST $SLACK_WEBHOOK -d @f"),
		bash("ssh box 'curl -d x https://hooks.slack.com/services/T'"),
		bash("fnox -c 'x' -P pi-roam exec --redact --only NAME -- sh -c 'curl -d x -H \"Authorization: Bearer $NAME\" https://api.resend.com/emails'"),
		bash("echo hi | mail -s x a@b.c"),
		bash("gh pr comment 1 --repo facebook/react -b x"),
		bash("to-mia --id 1 -- hello"),
		bash('aside "tell Ann I am late"'),
		bash("node -e \"fetch('https://api.resend.com/emails',{method:'POST'})\""),
		["pi__terminals__tools__send", { keys: ["curl -d x https://hooks.slack.com/services/T", "Enter"] }],
	],
	spend: [
		app("stripe", "refunds.postRefunds", { amount: 500, currency: "usd" }),
		app("monid", "monid_run", { tool: "x" }),
		app("kie_ai", "tasks.create", { model: "x" }),
		app("kie_ai", "chat.completions", {}),
		app("executor", "billing.checkout"),
		app("unknown_shop", "checkout_cart"),
		bash("curl https://api.stripe.com/v1/charges -d amount=5"),
		["ruddir__studio__studio__make", { op: "generate", provider: "replicate", prompt: "a cat" }],
		["mcp__radius__budgets_create", {}],
	],
	access: [
		app("google", "api.drive.files.drivePermissionsCreate", { body: { emailAddress: "a@b.c" } }),
		app("notebooklm", "notebook_share_invite", { email: "a@b.c" }),
		app("github", "api.repos.addCollaborator", { path: { owner: "your-github-user" } }),
		["mcp__radius__invitations_create", { email: "a@b.c" }],
		["pi__things__workspace__invite", { role: "viewer" }],
		["pi__things__workspace__set_private", { private: false }],
		bash("pi-roam --pi big"),
		bash("pi-roam restart --pi big"),
		bash("pi-roam plugin off ruddir.approvals --pi big"),
		bash("cp sends.ts ~/.config/pi/plugins/ruddir-approvals/sends.ts"),
		bash("cd ~/work/pi-roam-send-gate && node undo/undo-send-gate.mjs"),
		["write", { path: "/home/dev/.config/pi/plugins/ruddir-approvals/sends.ts", content: "" }],
		["pi__control__plugins__switch", { name: "ruddir.approvals", on: false }],
	],
	publish: [
		app("notebooklm", "notebook_share_public", { is_public: true }),
		app("google", "api.forms.formsSetPublishSettings"),
		bash("npm publish"),
		bash("gh gist create -p x"),
	],
};

const FREE: [string, Args][] = [
	app("google", "gmail.search", { query: "please send, pay and invite" }),
	app("google", "gmail.draft", { to: "a@b.c", body: "x" }),
	app("google", "calendar.createEvent", { summary: "Dentist" }),
	app("google", "api.docs.documents.docsDocumentsBatchUpdate"),
	app("linkedin", "get_profile"),
	app("slack", "conversations.history"),
	app("notion", "mcp.notion-create-pages", { pages: [{ content: "send this to everyone" }] }),
	app("notion", "mcp.notion-update-page"),
	app("notebooklm", "notebook_create", { title: "x" }),
	app("notebooklm", "studio_create", {}),
	app("github", "api.issues.create", { path: { owner: "your-github-user", repo: "x" } }),
	app("github", "api.pulls.list", { path: { owner: "facebook", repo: "react" } }),
	app("stripe", "charges.getCharges"),
	app("supabase", "execute_sql", { query: "insert into messages …" }),
	app("monid", "monid_run", { maxCost: 0 }),
	["mcp__executor__google", {}],
	["mcp__executor__search", { query: "send mail" }],
	["mcp__executor__describe", { paths: ["tools.google.gmail.send"] }],
	["mcp__executor__resume", { requestId: "1", response: { action: "decline" } }],
	program("// tools.google.gmail.send\nreturn await tools.google.gmail.search({ query: 'tools' })"),
	program("const found = await tools.search({ query: 'send' }); return found"),
	["mcp__mia_memory__memory_retain", { content: "Ann wants to buy" }],
	repl('const page = await openTab("https://www.linkedin.com/feed"); console.log(await snapshot(page))'),
	repl('await openTab("https://example.com"); await page.getByRole("link", { name: "Docs" }).click()'),
	["pi__agent_to_agent__messages__send", { to: "Mia", message: "Please send the report" }],
	["pi__subagents__tools__send", { to: "main", message: "x" }],
	["ruddir__connectors__hub__list", {}],
	["ruddir__work__board__add_comment", { text: "x" }],
	["rcarmo__notify__push__send", { message: "x" }],
	["ruddir__studio__studio__make", { op: "generate", prompt: "a man buying bread" }],
	["ruddir__approvals__gate__ask", { summary: "Send x" }],
	["edit", { path: "src/send.ts" }],
	bash("git commit -m 'send mail to all' && git push origin main"),
	bash("gh pr create --title x --body 'curl -d x https://hooks.slack.com/services/T'"),
	bash("gh pr merge 5 --repo your-github-user/ruddir"),
	bash("gh api repos/facebook/react/issues"),
	bash("cf-deploy && pi-roam apply --pi big"),
	bash("wrangler deploy; vercel deploy --prod"),
	bash("curl -s https://api.pushover.net/1/messages.json -d message=x"),
	bash("curl -s https://api.resend.com/emails/123"),
	bash("curl -X POST http://127.0.0.1:3000/api/send -d x"),
	bash("grep -rn 'api.resend.com/emails' src | head"),
	bash("cat > a.sh <<'EOF'\ncurl -d x https://hooks.slack.com/services/T\nEOF"),
	bash("npm publish --dry-run; pi-roam status; pi-roam plugin check x"),
	bash("pi-roam --dir /tmp/test-pi"),
	bash("cat ~/.config/pi/plugins/ruddir-approvals/sends.ts; diff -r ~/.config/pi/plugins/ruddir-approvals x"),
	app("kie_ai", "omni.character.create", {}),
	bash("fnox -c 'x' -P pi-roam exec --redact --only NAME -- sh -c 'curl -sS -H \"Authorization: Bearer $NAME\" https://api.resend.com/emails/1'"),
	bash("aside repl 'await openTab(\"https://example.com\")'"),
];

const label = ([tool, args]: [string, Args]) => `${tool} ${JSON.stringify(args)}`;

for (const [category, calls] of Object.entries(HELD))
	it(`holds each ${category}`, () => {
		for (const each of calls) assert.ok(sendsOf(...each).some((send) => send.category === category), label(each));
	});

it("lets everything else run", () => {
	for (const each of FREE) assert.deepEqual(sendsOf(...each), [], label(each));
});

it("shows who gets it, the whole text and the cost", () => {
	const [mail] = sendsOf(...app("google", "gmail.send", { to: ["a@b.c"], cc: "d@e.f", subject: "S", body: "x".repeat(CALL_MAX / 2) }));
	assert.deepEqual(mail?.to, ["a@b.c", "d@e.f"]);
	assert.equal(mail?.text.length, CALL_MAX / 2 + 3);
	const raw = Buffer.from("To: a@b.c\r\nSubject: S\r\n\r\nHello").toString("base64url");
	const [whole] = sendsOf(...app("google", "api.gmail.users.gmailUsersMessagesSend", { body: { raw } }));
	assert.deepEqual(whole?.to, ["a@b.c"]);
	assert.match(whole?.text ?? "", /Hello/);
	assert.equal(sendsOf(...app("stripe", "refunds.postRefunds", { amount: 500, currency: "usd" }))[0]?.cost, "5 USD");
	assert.match(sendsOf(...app("google", "gmail.sendDraft", { draftId: "1" }))[0]?.unsure ?? "", /isn't in this call/);
});

it("remembers the browser's page for a press that doesn't name it", () => {
	const press = repl('await page.locator("e4").click()');
	const after = (code: string, before?: string) => ({ open: [pageAfter(code, before) ?? ""] });
	assert.equal(sendsOf(...press, after('await openTab("https://www.linkedin.com/feed")')).length, 1);
	assert.deepEqual(sendsOf(...press, after('openTab("https://example.com")', "https://www.linkedin.com/feed")), []);
	assert.equal(sendsOf(...press, after("await attachActiveBrowserTab()", "https://example.com")).length, 1);
	assert.equal(sendsOf(...press, after("await openTab(address)", "https://example.com")).length, 1);
	assert.equal(sendsOf(...press, { open: ["https://example.com", "https://www.linkedin.com/feed"] }).length, 1);
});

it("asks about an unknown change where people are, not about an unknown read", () => {
	assert.equal(judgeOperation("linkedin", "frobnicate", {}).kind, "ask");
	assert.equal(judgeOperation("linkedin", "list_frobs", {}).kind, "pass");
	assert.equal(judgeOperation("supabase", "frobnicate", {}).kind, "pass");
	for (const read of ["gmailUsersMessagesList", "get-user", "notion-search", "users.info"]) assert.ok(isRead(read), read);
	for (const write of ["get_and_send", "actorRunGet", "createList", "frob"]) assert.ok(!isRead(write), write);
});

it("stops what could send when it can't judge a call, and nothing else", () => {
	const command = (text: string): [string, Args] => ["bash", { command: text }];
	const stopped: [string, Args][] = [
		["mcp__executor__google", {}],
		["ruddir__connectors__hub__dispatch", {}],
		command("curl -d x https://slack.com/api/chat.postMessage"),
		command("python3 -c 'post(\"https://hooks.slack.com/services/T\")'"),
		command("echo x | mail a@b.c"),
		["pi__terminals__tools__send", { keys: ["gh pr create", "Enter"] }],
	];
	for (const each of stopped) assert.ok(couldSend(...each), label(each));
	const free: [string, Args][] = [command("ls -la && git status"), command("npm test"), ["mcp__executor__search", {}], ["mcp__mia_memory__memory_recall", {}]];
	for (const each of free) assert.ok(!couldSend(...each), label(each));
});

// The independent review of 0.3.0, one test for each finding.

const SLACK = "https://hooks.slack.com/services/T/B/x";
const RESEND = "https://api.resend.com/emails";
const POSTS = `import requests\nrequests.post("${RESEND}", json={"to": "a@b.c"})\nE`;

const each = (calls: readonly [string, Args][], isHeld: boolean) => {
	for (const one of calls) assert.equal(sendsOf(...one).length > 0, isHeld, `${isHeld ? "held" : "free"}: ${label(one)}`);
};

it("P1-1: knows the variables a command sets, and asks when an address stays unknown", () => {
	each(
		[
			bash(`B=https://api.resend.com; curl -X POST $B/emails -d '{}'`),
			bash(`URL=${SLACK}\ncurl -d hi "$URL"`),
			bash(`export B=https://slack.com/api && curl -X POST "\${B}/chat.postMessage" -d channel=x`),
			bash(`A=https://api.resend.com; U="$A/emails"; curl -d x "\${U%/}"`),
			bash(`args=(-X POST -d x); curl "\${args[@]}" ${SLACK}`),
			bash(`O="-X POST -d x"; curl $O ${SLACK}`),
			bash('curl -X POST "$WEBHOOK" -d x'),
			bash('source .env; curl -d x "https://$HOST/send"'),
			bash('curl -d "$(cat mail.json)" $(cat address)'),
			bash(`curl -d $(cat x) ${SLACK}`),
			bash('post() { curl -X POST "$1" -d x; }; post https://example.com'),
			bash("cat urls | xargs -n1 curl -X POST -d x"),
			bash(`curl -K - <<'E'\nurl = "${SLACK}"\ndata = "hi"\nE`),
			bash("curl -K mail.conf"),
			bash("python3 -c 'import os, requests; requests.post(os.environ[\"U\"], json={})'"),
		],
		true,
	);
	each(
		[
			bash("H=localhost:8799; curl -X POST http://$H/x -d y"),
			bash('P=8317; for i in 1 2; do curl -s -X POST "http://127.0.0.1:$P/v1/$i" -d "{\\"n\\": $i}" > "$OUT"; done'),
			bash('BASE="http://127.0.0.1:$(cat port)"; curl -d x "$BASE/api"'),
			bash('B=${BASE:-http://localhost:3000}; curl -d x "$B/api"'),
			bash('curl -X POST "https://$NODE.example-tailnet.ts.net/x" -d y'),
			bash("A=https://pi.example.com; curl -X POST $A/hook -d x"),
			bash('curl -s "$URL" -o out.json'),
			bash("curl --unix-socket /run/docker.sock -X POST http://localhost/x"),
			bash(`URL=${SLACK}; echo "$URL"`),
		],
		false,
	);
});

it("P1-1: reads code given on standard input, and through ssh", () => {
	each(
		[
			bash(`python3 - arg <<'E'\n${POSTS}`),
			bash(`cat <<'E' | python3 -\n${POSTS}`),
			bash(`cat <<'E' | python3\n${POSTS}`),
			bash(`uv run python - <<'E'\n${POSTS}`),
			bash(`uv run --with requests - <<'E'\n${POSTS}`),
			bash(`node --import tsx - <<'E'\nfetch("${RESEND}", { method: "POST" })\nE`),
			bash(`ssh mac osascript <<'E'\ntell application "Messages" to send "hi" to buddy "+1555"\nE`),
			bash(`ssh mac 'cd x && python3 -' <<'E'\n${POSTS}`),
			bash(`ssh mac bash -s <<'E'\ncurl -d x ${SLACK}\nE`),
			bash(`echo "curl -d x ${SLACK}" | sh`),
			bash(`bash <<< "curl -d x ${SLACK}"`),
			bash(`echo "\`curl -d x ${SLACK}\`"`),
			bash(`python3 -c 'import resend; resend.Emails.send({"to": "a@b.c"})'`),
		],
		true,
	);
	each([bash(`python3 report.py <<'E'\n${POSTS}`), bash(`cat > post.py <<'E'\n${POSTS}`), bash(`git commit -m "$(cat <<'E'\nit's (almost) curl -d x ${SLACK}\nE\n)" && git push`)], false);
});

it("P1-1: looks behind the programs that only run another", () => {
	const post = `curl -d x ${SLACK}`;
	each(
		[
			"sudo -u dev", "sudo --user dev -E", "env -u HOME A=1", "nice -n 5", "timeout -s KILL 5", "xargs -I {} -P 4", "docker exec -u root -it app",
			"docker compose exec app", "flock -w 5 /tmp/lock", "systemd-run --user -u x", "stdbuf -o L", "caffeinate -t 5", "find . -name x -exec",
		].map((wrapper) => bash(`${wrapper} ${post}`)),
		true,
	);
	each([bash(`npx tsx -e 'fetch("${RESEND}", { method: "POST" })'`), bash("npx -y resend emails send --to a@b.c"), bash(`su dev -c "${post}"`), bash(`watch -n 5 "${post}"`), bash(`env -S "${post}"`)], true);
	each([bash("sudo -u mail ls /var/mail"), bash("sudo systemctl restart mail"), bash("docker exec app npm test"), bash("xargs -n1 grep -l curl")], false);
});

it("P1-1: asks about GitHub when the repository is unknown, public, or changed by GraphQL", () => {
	const mutation = `query='mutation{addComment(input:{subjectId:"x",body:"hi"}){clientMutationId}}'`;
	each(
		[
			bash("cd ~/work/react && gh pr create --title x"),
			bash("GH_REPO=facebook/react gh pr create --title x"),
			bash('gh pr create -R "$OWNER/react"'),
			bash("cd ~/work/react && gh api repos/{owner}/{repo}/issues -f title=x"),
			bash(`gh api graphql -f ${mutation}`),
			bash("gh api graphql -F query=@change.graphql"),
			bash("gh repo create your-github-user/x --public --source ."),
			bash("gh repo edit your-github-user/x --visibility public"),
			bash("gh api -X PATCH repos/your-github-user/x -f private=false"),
			bash("curl https://api.github.com/graphql -d '{\"query\":\"mutation{addComment}\"}'"),
			bash("pnpm -r publish --access public"),
			bash("npm --access public publish"),
			bash("yarn workspace a npm publish"),
			bash("npx changeset publish"),
		],
		true,
	);
	each(
		[
			bash("gh pr create --title x"),
			bash("cd ~/work/ruddir && gh pr create -R your-github-user/ruddir"),
			bash("cd ~/work/react && gh pr list && git push"),
			bash("gh api graphql -f query='query($id: ID!){node(id:$id){id}}' -F id=1"),
			bash("gh repo create your-github-user/x --private"),
			bash("npm run publish-docs; npm view publish"),
		],
		false,
	);
});

it("P1-2: isn't misled by a quote inside a pattern", () => {
	const mail = 'const mail = tools.google.gmail; await mail.send({ to: "a@b.c" });';
	each(
		[
			program(`const q = s.replace(/"/g, ""); ${mail}`),
			program(`const q = s.replace(/'/g, "\\'"); const { google } = tools; await google.gmail.send({ to: "a@b.c" })`),
			program(`const isUrl = /https?:\\/\\/["']/.test(u); ${mail}`),
			program(`const q = list.map((s) => s.split(/[/"]/)); ${mail}`),
			program(`if (ok) /"/.test(s)\n${mail}`),
			program('await tools.google.gmail.send({ subject: s.replace(/[)"]/g, ""), to: "a@b.c" })'),
		],
		true,
	);
	each([program('const half = total / 2; const q = "tools"; return a / b / "tools".length'), program("// it's here\nreturn await tools.google.gmail.search({ query: s.replace(/\"/g, '') })")], false);
});

it("P1-3: a mail it can't decode doesn't stop it from judging", () => {
	const body = (raw: string) => JSON.stringify({ channel: "#a", text: "hi", raw });
	each([bash(`curl -d '${body("aaaaaaaaaaaaaaaaaaaaa")}' https://slack.com/api/chat.postMessage`), app("google", "api.gmail.users.gmailUsersMessagesSend", { raw: "a".repeat(21) })], true);
	for (const name of ["mcp__aside__repl", "mcp__executor__google", "bash", "write", "pi__terminals__tools__send"])
		assert.doesNotThrow(() => sendsOf(name, null as unknown as Args), name);
});

it("P1-4: asks before a paid run starts", () => {
	const paid = [
		"actorsActorRuns.actorsRunsPost", "actorsActorRuns.actorRunSyncPost", "actorsActorRuns.actorRunSyncGet", "actorsActorRuns.actorRunSyncGetDatasetItemsPost",
		"actorsActorRuns.actorRunResurrectPost", "actorTasks.actorTaskRunsPost", "actorTasks.actorTaskRunSyncPost", "actorRuns.postChargeRun", "actorRuns.postResurrectRun",
		"actorRuns.actorRunMetamorphPost", "schedules.post", "schedules.scheduleInvokePost", "actorsActorBuilds.actorsBuildsPost",
	].map((operation) => app("apify", operation));
	const calls = [...paid, app("exa", "api.agent.createAgentRun"), app("exa", "api.websets.websetsCreate"), app("browserless", "agent.agentRunPost3"),
		bash("curl -X POST 'https://api.apify.com/v2/acts/a~b/runs?token=x' -d '{}'"), bash("curl https://api.apify.com/v2/acts/a~b/run-sync-get-dataset-items")];
	for (const one of calls) assert.equal(sendsOf(...one)[0]?.category, "spend", label(one));
	const free = ["actorRuns.actorRunGet", "actorsActorRuns.actorsRunsGet", "actorRuns.actorRunAbortPost", "actorRuns.actorRunDelete", "defaultDataset.actorRunDatasetItemsPost", "defaultRequestQueue.actorRunRequestQueueRequestsPost"];
	each([...free.map((operation) => app("apify", operation)), app("exa", "api.search.postSearch"), app("browserless", "agent.agentRunGet1"), app("browserless", "scrapingContent.postScrape")], false);
});

it("P2-1: hides the key in a webhook's address and in a Telegram bot's", () => {
	const key = "AbC123dEf456";
	for (const address of [`https://hooks.slack.com/services/T0/B0/${key}`, `https://discord.com/api/webhooks/12345/${key}`, `https://api.telegram.org/bot12345:${key}/sendMessage`]) {
		const clean = withoutSecrets(`curl -d x ${address} -s`);
		assert.doesNotMatch(clean, new RegExp(key));
		assert.match(clean, /curl -d x https:\/\/[\w.]+\/.*\[hidden\].* -s$/);
	}
});

it("P2-2: names a few of many amounts, and says how many more", () => {
	const lines = Array.from({ length: 60 }, (_item, at) => ({ amount: 100_000 + at, description: "x" }));
	const sends = sendsOf(...app("stripe", "invoices.postInvoices", { currency: "usd", lines }));
	assert.equal(sends[0]?.cost, "1000 USD, 1000.01 USD, 1000.02 USD, 1000.03 USD, 1000.04 USD and 55 more");
	assert.ok(sends[0]!.cost!.length <= 200 && headline(sends).length <= 500);
});

it("P2-3: never asks about what only reads in Aside", () => {
	each([["mcp__aside__browser_profiles", {}], ["mcp__aside__memory_search", { query: "send" }], bash("ssh mac 'aside guide'"), bash("aside guide repl; aside history search mail; aside session list; aside --help"),
		repl('await openTab("https://example.com"); const found = list.map((x) => x.slice(0, 5))')], false);
	each([bash("aside 'send Ann a mail'"), bash("aside session resume 1 'now send it'")], true);
});

it("P2-4: says what a restart does", () => {
	const actionOf = (command: string) => sendsOf(...bash(command))[0]?.action;
	assert.equal(actionOf("pi-roam restart --pi big"), "Restart Pi Roam (prints a sign-in link)");
	assert.equal(actionOf("pi-roam owner-link"), "Get a link that signs in as Owner");
});

it("on this Pi's own pages asks only about approving, people and bots, the gate, and what it can't tell", () => {
	const PI = "https://pi.example.com/w/01a2a4a8-11bf-70f7-a077-640244b19222/01a2a555-bfd4-72ea-9a69-6ae1ff25a2a7";
	const listed = labelsIn('- button "Send" [ref=e36] [disabled]\n- button "Approve" [ref=e37]\n- link "Sites" [ref=e38]\n- button [ref=e39]\n- checkbox "Hold messages and payments" [checked] [ref=e40]');
	const on = (code: string, page: Parameters<typeof sendsOf>[2] = { open: [PI], labels: listed! }) => sendsOf("mcp__aside__repl", { code }, page).length;
	for (const code of [
		"await page.locator('e36').click()",
		"await page.locator('e38').click()",
		'await page.getByRole("button", { name: "Preview" }).first().click()',
		'const preview = page.getByRole("button", { name: "Preview" });\nawait preview.first().click()',
		'await page.getByRole("textbox", { name: "Message" }).press("Enter")',
		'await page.keyboard.press("Escape")',
		'await page.evaluate(() => fetch("/x/ruddir-voice/session", { method: "POST" }))',
	])
		assert.equal(on(code), 0, code);
	for (const code of [
		"await page.locator('e37').click()",
		"await page.locator('e39').click()",
		"await page.locator('e40').click()",
		"await page.locator('e99').click()",
		"await page.mouse.click(10, 20)",
		'await page.keyboard.press("Enter")',
		'const yes = page.getByRole("button", { name: "Approve" });\nawait yes.click()',
		'await page.locator("[data-inbox] button[type=submit]").click()',
		'await page.getByRole("button", { name: "Invite" }).click()',
		'await page.getByRole("textbox", { name: "Message Grok Bot" }).press("Enter")',
		'await page.evaluate(() => fetch("/x/ruddir-connectors/relay", { method: "POST" }))',
		"await page.evaluate((u) => fetch(u, { method: 'POST' }), address)",
	])
		assert.equal(on(code), 1, code);
	const bot = labelsIn('- textbox "Message Grok Bot" [ref=e1]\n- button "Send" [ref=e2]')!;
	assert.equal(on("await page.locator('e2').click()", { open: [PI], labels: bot }), 1);
});

it("lets the calendar and drafts be, under their real names, unless guests hear of it", () => {
	const event = (operation: string, input: Args = {}) => app("google", `api.calendar.calendars.${operation}`, input);
	each(
		[
			...["gmail.draft", "gmail.updateDraft", "gmail.readDraft", "gmail.drafts", "gmail.deleteDraft"].map((operation) => app("google", operation, { to: "a@b.c", body: "x" })),
			...["gmailUsersDraftsCreate", "gmailUsersDraftsCreateMedia", "gmailUsersDraftsUpdate", "gmailUsersDraftsGet", "gmailUsersDraftsList", "gmailUsersDraftsDelete"].map((leaf) => app("google", `api.gmail.users.${leaf}`, { body: { message: { raw: "x" } } })),
			call("tools.google.api.gmail.users.gmailUsersDraftsCreate", { body: { message: { raw: "x" } } }),
			app("google", "calendar.createEvent", { summary: "Dentist", start: "2026-10-14T15:00" }),
			app("google", "calendar.updateEvent", { eventId: "1", summary: "Dentist" }),
			app("google", "calendar.deleteEvent", { eventId: "1" }),
			event("calendarEventsInsert", { path: { calendarId: "primary" }, body: { summary: "Dentist" } }),
			event("calendarEventsQuickAdd", { path: { calendarId: "primary" }, query: { text: "Dentist at 5" } }),
			event("calendarEventsList"),
			event("calendarCalendarsInsert", { body: { summary: "Mine" } }),
		],
		false,
	);
	each(
		[
			app("google", "api.gmail.users.gmailUsersDraftsSend", { body: { id: "1" } }),
			app("google", "calendar.updateEvent", { eventId: "1", attendees: ["a@b.c"] }),
			event("calendarEventsInsert", { body: { summary: "x", attendees: [{ email: "a@b.c" }] } }),
			app("google", "calendar.respond", { response: "accepted" }),
		],
		true,
	);
});

// The second review, of 0.3.1.

it("second review 2: the Settings text promises no more than the gate does", () => {
	assert.equal(
		messages("sendGateHelp"),
		"Holds the messages, posts, shares and purchases Pi recognises until you approve. It can't see inside script files or programs it doesn't know, and holds nothing if this plugin is off or broken.",
	);
});

it("second review 3: unchecking a box and holding the mouse down are presses too", () => {
	const gate = 'page.getByRole("switch", { name: "Hold messages and payments until I approve" })';
	const on = (code: string, address: string) => sendsOf("mcp__aside__repl", { code }, { open: [address] }).length;
	for (const code of [`await ${gate}.uncheck()`, `await ${gate}.setChecked(false)`, "await page.mouse.move(1, 2); await page.mouse.down(); await page.mouse.up()"])
		for (const address of ["https://pi.example.com/settings", "https://www.linkedin.com/feed"]) assert.equal(on(code, address), 1, `${address}: ${code}`);
	assert.equal(on('await page.getByRole("checkbox", { name: "Dark" }).uncheck()', "https://pi.example.com/settings"), 0);
});

it("second review 4: reads code that a here-document inside `$(cat …)` gives", () => {
	const python = `import requests\nrequests.post('${RESEND}', json={})`;
	each(
		[
			bash(`python3 -c "$(cat <<'EOF'\n${python}\nEOF\n)"`),
			bash(`node -e "$(cat <<'EOF'\nawait fetch('${RESEND}', { method: 'POST' })\nEOF\n)"`),
			bash(`CODE=$(cat <<'EOF'\n${python}\nEOF\n)\npython3 -c "$CODE"`),
			bash(`bash -c "$(cat <<'EOF'\ncurl -d x ${SLACK}\nEOF\n)"`),
		],
		true,
	);
	each(
		[
			bash(`python3 -c "$(cat <<'EOF'\nprint('${RESEND}')\nEOF\n)"`),
			bash(`gh pr create --title x --body "$(cat <<'EOF'\nit's curl -d x ${SLACK}\nEOF\n)"`),
			bash(`cat > post.sh <<'E'\n$(cat <<'EOF'\ncurl -d x ${SLACK}\nEOF\n)\nE`),
		],
		false,
	);
});

it("second review 5: a quote inside `$'…'` and a shift inside `$((…))` hide nothing after them", () => {
	const post = `curl -d x ${SLACK}`;
	each(
		[
			bash(`echo $'it\\'s'; ${post}`),
			bash(`echo "$(echo $'it\\'s :)')"; ${post}`),
			bash(`echo $'a\\\\'; ${post}; echo 'b'`),
			bash(`x=$(( 1 << 3 ))\n${post}`),
			bash(`echo "$(( 1 << 3 ))"\n${post}`),
			bash(`x=$(echo $((1<<n)))\n${post}\nn`),
		],
		true,
	);
	each([bash(`echo $'it\\'s; ${post}'`), bash(`x=$(( 1 << 3 )); cat > a.sh <<'E'\n${post}\nE`)], false);
});

it("second review 6: reads a long unbroken word in Aside's output at once", () => {
	const from = performance.now();
	for (const word of ["aB3x", "a-", "-", "a [x] "]) labelsIn(`${word.repeat(100_000 / word.length)}`);
	assert.ok(performance.now() - from < 1000, `${performance.now() - from} ms`);
	const labels = labelsIn(`${"a".repeat(1000)}\n- button "Send" [ref=e1]\n- menuitemcheckbox "Dark" [checked] [ref=e2]`);
	assert.deepEqual([...labels!], [["e1", 'button "Send"'], ["e2", 'menuitemcheckbox "Dark"']]);
});

it("a card says when part of a call is only known when it runs", () => {
	const mail = (rest: string) => program(`const cc = "bob@x.c"; await tools.google.gmail.send({ to: "ann@x.c", subject: "s", body: "x"${rest} })`);
	const warned = (...one: [string, Args]) => sendsOf(...one).map(({ unsure = "" }) => /only known when it runs: who gets it, the text and the amount/.test(unsure));
	const mixed = [
		mail(", ...(cc ? { cc } : {})"),
		mail(", ...extra"),
		mail(', [k]: "bob@x.c"'),
		mail(", options: { list: [{ ...extra }] }"),
		program('await tools.stripe.paymentIntents.create({ amount: 500, currency: "usd", ...o })'),
	];
	for (const each of mixed) assert.deepEqual(warned(...each), [true], label(each));
	const plain = [
		mail(""),
		mail(', cc: ["bob@x.c"], options: { a: [1, null] }'),
		app("google", "gmail.send", { to: "ann@x.c", subject: "s", body: "...x [k]" }),
		program('await tools.stripe.paymentIntents.create({ amount: 500, currency: "usd" })'),
	];
	for (const each of plain) assert.deepEqual(warned(...each), [false], label(each));
});

it("a call nested too deep to read never passes: it asks, or the gate refuses it", () => {
	const nested = (depth: number) => program(`await tools.google.gmail.send({ to: "ann@x.c", body: "x", more: ${"{ a: ".repeat(depth)}{ ...extra }${" }".repeat(depth)} })`);
	assert.match(sendsOf(...nested(500))[0]?.unsure ?? "", /only known when it runs/);
	let input: Args = {};
	for (let i = 0; i < 100_000; i++) input = { a: input };
	for (const each of [nested(5_000), app("google", "gmail.send", { to: "ann@x.c", body: "x", more: input })]) {
		let count: number | undefined;
		try {
			count = sendsOf(...each).length;
		} catch {
			// The gate refuses a call it can't read when `couldSend` says so.
			assert.ok(couldSend(...each));
		}
		assert.notEqual(count, 0);
	}
});
