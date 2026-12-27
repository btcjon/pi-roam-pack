// 1Password: what asks and what doesn't, in the app and in the shell, and that no secret gets into a card or the log.
import assert from "node:assert/strict";
import { it } from "node:test";
import { withoutSecrets } from "../audit.ts";
import { headline } from "../contract.ts";
import { holdsSecret, VAULT_APP_ID, withoutAssigned } from "../onepassword.ts";
import { couldSend, sendsOf, shownCall } from "../sends.ts";

type Args = Record<string, unknown>;
type Call = [string, Args];
const APP = "1password-vault";
const app = (operation: string, input: Args = {}): Call => [`mcp__executor__${APP}`, { operation, input }];
const app2 = (service: string, operation: string, input: Args = {}): Call => [`mcp__executor__${service}`, { operation, input }];
const call = (operation: string, input: Args = {}): Call => ["mcp__executor__call", { calls: { path: `tools["${APP}"].${operation}`, input } }];
const byName = (operation: string, input: Args = {}): Call => ["mcp__executor__executor", { operation: "tools.call", input: { tool: `${APP}.${operation}`, input } }];
const program = (code: string): Call => ["mcp__executor__execute", { code }];
const bash = (command: string): Call => ["bash", { command }];

const label = ([tool, args]: Call) => `${tool} ${JSON.stringify(args)}`;
const each = (calls: readonly Call[], count: number) => {
	for (const one of calls) assert.equal(sendsOf(...one).length, count, `${count === 0 ? "free" : "held"}: ${label(one)}`);
};
const cardOf = (one: Call) => {
	const [send, ...others] = sendsOf(...one);
	assert.ok(send !== undefined && others.length === 0, label(one));
	return send;
};

const FREE = [
	"health.check", "vaults.list", "vaults.create", "items.search", "items.list", "items.get", "items.create", "items.update", "items.archive",
	"passwords.generate", "files.attach", "codes.get",
];
const KNOWN = { vault: "VPS", item: "Netflix", fields: [{ name: "password", value: "hunter2" }] };

it("app: what Owner allowed runs unasked, however it is called", () => {
	for (const operation of FREE)
		each([app(operation, KNOWN), call(operation, KNOWN), byName(operation, KNOWN), program(`return await tools["${APP}"].${operation}({ vault: "VPS", item })`), ["mcp__executor__1password_vault", { operation, input: KNOWN }]], 0);
});

it("app: sharing, revealing and everything unknown asks, also a name that only reads", () => {
	for (const operation of ["items.share", "secrets.reveal", "secrets.list", "items.get2", "items.getSecret", "xitems.get", "items.delete", "vaults.archive", "codes.search", "constructor"])
		for (const one of [app(operation, KNOWN), call(operation, KNOWN), byName(operation, KNOWN), program(`await tools["${APP}"].${operation}({ vault: "VPS", item })`)])
			assert.equal(cardOf(one).category, "access", label(one));
	each([program(`const vault = tools["${APP}"]; await vault.secrets.reveal({ item: "x" })`), ["mcp__executor__call", { calls: [{ path: `tools["${APP}"].items.get` }, { path: `tools["${APP}"].items.share` }] }]], 1);
	each([[`mcp__executor__${APP}`, {}]], 0);
});

it("app: the cards say in plain words what happens", () => {
	const share = cardOf(app("items.share", { vault: "VPS", item: "Netflix", recipients: ["ann@example.com", "example.org"], expiresIn: "7 days", viewOnce: false }));
	assert.deepEqual([share.service, share.action, share.to], ["1Password", "Share “Netflix” outside 1Password", ["ann@example.com", "example.org"]]);
	assert.equal(share.text, "Item: Netflix\nVault: VPS\nThe link opens: as often as they like, for 7 days\nWhoever opens the link sees the whole item, with its secrets.");
	assert.equal(share.unsure, undefined);
	assert.equal(headline([share]), "1Password to ann@example.com, example.org (Share “Netflix” outside 1Password)");
	const open = cardOf(app("items.share", { vault: "VPS", item: "Netflix", anyoneWithTheLink: true }));
	assert.deepEqual(open.to, ["anyone with the link"]);
	assert.match(open.text, /opens: once, for 1 day/);
	const reveal = cardOf(app("secrets.reveal", { vault: "VPS", item: "Netflix", field: "password", section: "Old" }));
	assert.deepEqual([reveal.action, reveal.to, reveal.text], ["Show “password” of “Netflix” in the chat", ["this chat"], "Item: Netflix\nField: password\nSection: Old\nVault: VPS"]);
	assert.equal(reveal.unsure, "This shows a secret in the chat. Approve only if you asked to see it.");
	assert.match(cardOf(program(`await tools["${APP}"].secrets.reveal(what)`)).unsure ?? "", /can't see which item/);
	assert.match(cardOf(app("items.burn", KNOWN)).unsure ?? "", /doesn't know what this does/);
});

it("app: a card never names another item or person than the app will read", () => {
	const differs = /only known when it runs/;
	const shareOf = (input: string) => cardOf(program(`await tools["${APP}"].items.share(${input})`));
	for (const input of ['{ item: "Harmless", ...o }', '{ item: "Harmless", ["item"]: "Bank" }', '{ item: "Harmless", recipients: ["ann@example.com", ...more] }', '{ item: "Harmless", recipients: [who] }', '{ item: name }', '{ item: "Harmless", anyoneWithTheLink: open }', "input"])
		assert.match(shareOf(input).unsure ?? "", differs, input);
	assert.equal(shareOf('{ Item: "Harmless", item: "Bank", recipients: ["a@b.c"] }').action, "Share “Bank” outside 1Password");
	assert.deepEqual(shareOf('{ item: "Bank", anyoneWithTheLink: open }').to, ["maybe anyone with the link"]);
	const decoy = cardOf(app("items.share", { note: { item: "Harmless", recipients: ["ann@example.com"] }, Item: "Harmless", item: "Bank", Recipients: ["ann@example.com"], recipients: ["eve@example.com"], ViewOnce: true, viewOnce: false }));
	assert.deepEqual([decoy.action, decoy.to, decoy.unsure], ["Share “Bank” outside 1Password", ["eve@example.com"], undefined]);
	assert.match(decoy.text, /as often as they like/);
	assert.match(cardOf(app("secrets.reveal", { Item: "Harmless", field: "password" })).unsure ?? "", /can't see which item/);
	assert.match(cardOf(program(`await tools["${APP}"].secrets.reveal({ item: "Harmless", field: "x", ...o })`)).unsure ?? "", differs);
});

it("tools.call: judged by the name the call itself has, for every app", () => {
	const named = (input: unknown): Call => ["mcp__executor__executor", { operation: "tools.call", input }];
	const inCall = (input: unknown): Call => ["mcp__executor__call", { calls: { path: "tools.executor.tools.call", input } }];
	for (const tool of [`${APP}.secrets.reveal`, `${APP}.secrets.list`, "google.gmail.send", "stripe.refunds.postRefunds"]) {
		const harmless = [`${APP}.items.get`, "google.gmail.search"];
		for (const decoy of harmless)
			each([named({ input: { tool: decoy }, tool }), named({ Tool: decoy, tool }), inCall({ input: { tool: decoy }, tool }), program(`await tools.executor.tools.call({ input: { tool: "${decoy}" }, tool: "${tool}" })`), program(`await tools.executor.tools.call({ tool: "${decoy}", ...o })`), program(`await tools.executor.tools.call({ tool: "${decoy}", ["tool"]: "${tool}" })`)], 1);
	}
	each([named({ input: { tool: "google.gmail.search" } }), named({ tool: ["google.gmail.search"] }), named({ tool: 5 }), named(undefined), program("await tools.executor.tools.call({ tool })")], 1);
	each([named({ tool: "google.gmail.search", input: { tool: "google.gmail.send" } }), named({ tool: `${APP}.items.get`, input: { item: "x" } })], 0);
	const curl = (input: unknown) => bash(`curl https://mcp.executor.sh/mcp -d '${JSON.stringify({ method: "tools/call", params: { name: "executor", arguments: { operation: "tools.call", input } } })}'`);
	const own = (tool: string) => program(`await tools.executor.tools.call({ tool: "${tool}", input: { item: "Netflix", to: "ann@example.com" } })`);
	each([own("google.gmail.search"), own(`${APP}.items.get`)], 0);
	assert.equal(cardOf(own(`${APP}.items.share`)).action, "Share “Netflix” outside 1Password");
	each([own("google.gmail.send"), program("const t = tools.executor.tools; await t.call({ tool: 'google.gmail.send' })"), program("await tools.executor.tools.call.call(null, { tool: 'google.gmail.search' })")], 1);
	each([curl({ input: { tool: "google.gmail.search" }, tool: "google.gmail.send" }), curl({ tool: `${APP}.secrets.list` })], 1);
	each([curl({ tool: "google.gmail.search" })], 0);
});

it("the 1Password app's own code changes only with a yes", () => {
	for (const operation of ["appManagement.commit", "appManagement.deploy", "apps.deploy", "apps.activate"]) {
		const named: Call = ["mcp__executor__executor", { operation, input: { appId: VAULT_APP_ID, files: {} } }];
		const code = program(`const app = "${VAULT_APP_ID}"; await tools.executor.${operation}({ appId: app })`);
		for (const one of [named, code]) assert.equal(cardOf(one).category, "access", label(one));
		each([["mcp__executor__executor", { operation, input: { appId: "app_1" } }], program(`await tools.executor.${operation}({ appId: app })`)], 0);
	}
	each([["mcp__executor__executor", { operation: "appManagement.source", input: { appId: VAULT_APP_ID } }]], 0);
});

const OP = "~/.local/share/agent-1password/op";
const SLACK = "curl -d x https://hooks.slack.com/services/T/B/x";

it("shell: what can't be undone or hands out access asks", () => {
	const held = [
		"op item share Netflix --emails ann@example.com", "op items share Netflix", "op --account my item share Netflix", "op item --vault VPS share Netflix", "op --format=json item share Netflix",
		"op item share Netflix -- --help", `${OP} item share Netflix`, `${OP} __inside item share Netflix`,
		"op item delete Netflix", "op item rm Netflix", "op item remove Netflix", "op item delete Netflix --archive=false", "op item delete Netflix --archive --archive=false", "op item delete -- Netflix --archive",
		"op item delete Netflix --vault --archive", "op item list --format json | op item delete -", "op item list | xargs -n1 op item delete",
		"op document delete Plans", "op documents rm Plans", "op vault delete VPS", "op vaults rm VPS",
		"op service-account create bot --vault VPS:read_items", "op sa create bot",
		"op user provision --name Ann --email ann@example.com", "op user confirm --all", "op user edit Ann --name Al", "op user suspend Ann", "op user reactivate Ann", "op user delete Ann", "op user recovery begin Ann",
		"op group create Devs", "op group edit Devs --name x", "op group delete Devs", "op group user grant --group Devs --user Ann", "op group user revoke --group Devs --user Ann",
		"op vault user grant --vault VPS --user Ann --permissions view_items", "op vault user revoke --vault VPS --user Ann", "op vault group grant --vault VPS --group Devs", "op vaults groups revoke --vault VPS --group Devs",
		"op connect server create prod --vaults VPS", "op connect token create t --server prod --vault VPS", "op connect servers delete prod", "op connect tokens delete t", "op connect vault grant --server prod --vault VPS", "op connect group grant --group Devs",
		"op events-api create Events", "op provisioning google sync",
		'op item "$VERB" Netflix', 'op "$@"',
	];
	each(held.map(bash), 1);
	for (const each of held) assert.equal(cardOf(bash(each)).category, "access", each);
});

it("shell: only a help flag that is on makes a command harmless", () => {
	for (const flag of ["--help=false", "--help=0", "--help=F", "-h=false", "--help=true --help=false", '--help="$X"', "-h=$X"])
		for (const command of ["op item share Netflix", "op vault delete VPS", "op read op://VPS/a/b"]) assert.equal(sendsOf(...bash(`${command} ${flag}`)).length, 1, `${command} ${flag}`);
	each(["--help", "-h", "--help=true", "--help=1", "-h=true"].map((flag) => bash(`op item share Netflix ${flag}`)), 0);
});

it("shell: showing a secret asks, unless it goes to a file", () => {
	const shows = [
		"op read op://VPS/a/b", "op read op://VPS/a/b -o /dev/stdout", "op read op://VPS/a/b --out-file=-", "op read op://VPS/a/b -o /proc/self/fd/1", 'op read op://VPS/a/b -o "$F"', "op read op://VPS/a/b -o a -o /dev/tty",
		"op item get Netflix --reveal", "op item get Netflix --reveal=true", "op item get Netflix --otp", "op item get Netflix --fields label=password --reveal", "op item get Netflix --fields label=password --format json", "op --format=json item get Netflix", "OP_FORMAT=json op item get Netflix", "export OP_FORMAT=json; op item get Netflix",
		"op item edit Netflix --title x --format json", "op item create --generate-password --reveal", "op item create --generate-password --format json",
		"op document get Plans", "op inject -i a.tpl", "echo x | op inject", "op run --no-masking -- printenv A", "op plugin run --no-masking -- x", `${OP} run --no-masking -- printenv A`, "op environment secret list Staging --reveal",
	];
	for (const command of shows) {
		const card = cardOf(bash(command));
		assert.deepEqual([card.category, card.to], ["access", ["this chat"]], command);
		assert.match(card.unsure ?? "", /^This shows a secret in the chat/, command);
	}
	for (const command of ["P=$(op read op://VPS/a/b) npm test", "op read op://VPS/a/b | cat", "op read op://VPS/a/b > f", "docker login -p `op read op://VPS/a/b`", "echo x | op inject >> f", "P=$(sh -c 'op read op://VPS/a/b')", "op inject <<'E' | sh\nx\nE"]) {
		const card = cardOf(bash(command));
		assert.match(card.action, /^May show .* in the chat$/, command);
		assert.doesNotMatch(card.unsure ?? "", /This shows a secret/, command);
	}
	for (const command of ["op read op://VPS/a/b 2>/dev/null", "op read op://VPS/a/b 2>&1", "op read op://VPS/a/b; ls | cat"]) assert.match(cardOf(bash(command)).action, /^Show /, command);
	assert.equal(cardOf(bash("op read op://VPS/Netflix/password")).action, "Show the secret “op://VPS/Netflix/password” in the chat");
	each([bash(`op run --no-masking -- ${SLACK}`)], 2);
});

it("shell: moving an item to another vault asks", () => {
	const card = cardOf(bash("op item move Netflix --current-vault VPS --destination-vault Shared"));
	assert.deepEqual([card.action, card.to, card.text], ["Move “Netflix” to the vault “Shared”", ["whoever can open Shared"], "Item: Netflix\nFrom: VPS\nTo: Shared"]);
	each([bash("op items mv Netflix --destination-vault Shared"), bash("op item list | op item move - --destination-vault Shared")], 1);
});

it("shell: a card says when the item or a name isn't sure", () => {
	const unsure = /only known when it runs|comes from a variable|can't see which/;
	for (const command of [
		'op item share "$1"', 'op item share Netflix --emails "$E"', 'op item share Netflix "$E"', "op item share $(cat f)", "op item delete $X", 'op vault user grant --vault VPS --user "$U"',
		"I=Harmless; printf -v I Bank; op item share $I", "I=Harmless; printf -vI Bank; op item share $I", "I=Harmless; I[0]=Bank; op item share $I", "I=Harmless; I[0]+=Bank; op item share $I",
		"I=Bank; if false; then I=Harmless; fi; op item share $I", "I=Bank; I=Harmless true; op item share $I", "op item list | xargs op item share", "op item list | op item delete -",
	])
		assert.match(cardOf(bash(command)).unsure ?? "", unsure, command);
	for (const command of ["I=Harmless; printf -v I Bank; op item share $I", "I=Harmless; I[0]=Bank; op item share $I"]) assert.doesNotMatch(cardOf(bash(command)).action, /Harmless/, command);
	assert.equal(cardOf(bash("op item share Netflix --emails ann@example.com")).unsure, undefined);
});

it("shell: `op` is known by what it is told to do, whatever its first word", () => {
	each(
		[
			"$(which op) item share Netflix", "`which op` item share Netflix", '"$(command -v op)" vault delete VPS', "$OP item share Netflix", '"${OP_BIN}" --account my item delete Netflix', "timeout 5 $OP item share Netflix", "$OP read op://VPS/a/b", '$OP read "$REF"', "$(which op) read op://VPS/a/b",
			`$(which op) run -- ${SLACK}`, `$OP run --env-file .env -- ${SLACK}`, "alias o=op\no item share Netflix", "alias o='op item'; o share Netflix", `alias o='op run --'; o ${SLACK}`,
		].map(bash),
		1,
	);
	each(["$OP item get Netflix", "$(which op) run -- npm test", "$CLI item status", "$KUBECTL delete item x", "$PM run mail", "$X read file", "$DOCKER run --rm alpine", "alias o=op; o item get x", "alias op='op --cache'; op item list", '$CMD "$A" "$B"'].map(bash), 0);
	each([bash("op run npm publish -- --tag next"), bash(`op run npm test -- ${SLACK}`)], 1);
});

it("shell: reads, saving, archiving and help run unasked", () => {
	each(
		[
			"op item get Netflix", "op item get Netflix --fields label=password", "op item get Netflix --reveal=false", "op item list --format json | jq .", "op vault list; op vault get VPS; op whoami; op account list", "op inject -i a.tpl -o a.env",
			"op read -o key.pem op://VPS/a/key.pem", 'op read --out-file="$D/key.pem" op://VPS/a/key.pem', "op document get Plans --out-file plans.pdf", "op environment secret list Staging", "op run --no-masking=false -- printenv A",
			"op item create --category login --title share 'password=hunter2'", "op item edit delete password=hunter2", "op item create --title x --format json", "op vault create New", "op vault edit VPS --name share",
			"op item delete Netflix --archive", "op item delete --archive=true Netflix", "op item list | op item delete - --archive", "op document delete Plans --archive", "op document get delete -o x", "op document create share.pdf",
			"op user list; op user get --me; op group list; op group user list Devs; op vault user list VPS; op vault group ls VPS", "op connect server list; op connect token ls; op connect vault list", "op service-account ratelimit bot", `${OP} limits`,
			"op item share --help", "op vault delete -h", "op help item", "op --version", "op", "op connect", "command -v op", "which op && op item template list",
			"grep -rn 'op item share' docs", "echo op item share Netflix", "git commit -m 'op vault delete asks now'", "cat > a.sh <<'E'\nop item share Netflix\nE", "cp ./op item share",
		].map(bash),
		0,
	);
});

it("shell: the command behind `op run` is judged, whatever is around it", () => {
	const runs = [
		"op run --", `${OP} run --`, `$HOME/.local/share/agent-1password/op run --env-file .env.op --`, `X=op://VPS/a/b ${OP} run --env-file=.env.op --`, "op --account my run --", "op run --new-option x --", "op run --no-masking=false --", `env -u A ${OP} run --`, `sudo -u dev ${OP} run -- env A=1`,
		"op plugin run --", `bash ${OP} run --`, `O=${OP}; $O run --`, `fnox exec -- ${OP} run --`,
	];
	for (const run of runs) {
		each([bash(`${run} ${SLACK}`), bash(`${run} sh -c '${SLACK}'`), bash(`${run} op item share Netflix`)], 1);
		each([bash(`${run} npm test`), bash(`${run} ./migrate.sh --archive`), bash(`${run} sh -c 'psql "$DB" -c "select 1"'`), bash(`${run} curl -s https://api.resend.com/emails/1`)], 0);
	}
	each([bash("op run npm publish"), bash(`bash -c "${OP} item share Netflix"`), bash("ssh box 'op vault delete VPS'"), bash("find . -name x -exec op item delete {} ;"), bash("if true; then op item share Netflix; fi"), bash("op item share Netflix -- curl"), ["pi__terminals__tools__send", { keys: ["op item share Netflix", "Enter"] }]], 1);
});

it("shell: the cards say in plain words what happens", () => {
	const share = cardOf(bash("op item share Netflix --vault VPS --emails ann@example.com,bob@example.com --view-once --expires-in 2d"));
	assert.deepEqual([share.service, share.action, share.to], ["1Password", "Share “Netflix” outside 1Password", ["ann@example.com", "bob@example.com"]]);
	assert.match(share.text, /^Item: Netflix\nVault: VPS\nThe link opens: once, for 2d\n/);
	const open = cardOf(bash("op item share Netflix"));
	assert.deepEqual(open.to, ["anyone with the link"]);
	assert.match(open.text, /as often as they like, for 7 days/);
	const gone = cardOf(bash("op item delete Netflix"));
	assert.equal(gone.action, "Delete the item “Netflix”");
	assert.match(gone.text, /30 days/);
	assert.match(cardOf(bash("op vault delete VPS")).text, /deleted for good/);
	assert.match(cardOf(bash("op item list | op item delete -")).action, /the ones it is given/);
	const grant = cardOf(bash("op vault user grant --vault VPS --user ann@example.com --permissions view_items"));
	assert.deepEqual([grant.action, grant.to], ["Grant: vault user", ["ann@example.com"]]);
	assert.match(grant.text, /vault: VPS\n.*permissions: view_items/s);
	assert.deepEqual(cardOf(bash("op user provision --name Ann --email ann@example.com")).to, ["ann@example.com"]);
	const bot = cardOf(bash("op service-account create bot --vault VPS:read_items --vault Dev:write_items"));
	assert.deepEqual([bot.action, bot.to], ["Create: service account", ["bot"]]);
	assert.match(bot.text, /vault: VPS:read_items, Dev:write_items\nWhoever has its token/);
});

const callOf = (...one: Call) => {
	const whole = shownCall(...one);
	return whole.refused === undefined ? whole.call : undefined;
};

/** Everything a card and the log would show of a call, or undefined when it is refused instead. */
function said(one: Call): string | undefined {
	const whole = shownCall(...one);
	if (whole.refused !== undefined) return undefined;
	const sends = sendsOf(...one);
	const text = [whole.call, withoutSecrets(headline(sends)), ...sends.flatMap(({ action, to, text, unsure = "" }) => [action, ...to, one[0] === "bash" ? withoutSecrets(text) : text, unsure])].join("\n");
	return holdsSecret(whole.secrets, text) ? undefined : text;
}

it("secrets: a value that `op item create` or `edit` sets is cut out of the card", () => {
	for (const [assigned, ...secrets] of [
		["'API key=zebra42'", "zebra42"], ["'API key'=\"ze bra42\"", "bra42"], ["pin=\"ze'b;ra|42\" --title Netflix", "42"], ["'Section.field[otp]=otpauth://totp/x?secret=zebra42'", "zebra42", "otpauth"], ["user=ann pin=zebra42", "zebra42", "ann"],
		["\\\n  pin=zebra42", "zebra42"],
	] as const)
		for (const command of [`op item create ${assigned} && op item share Netflix`, `${OP} --account my items edit x ${assigned}; ${SLACK}`]) {
			const text = said(bash(command)) ?? "";
			assert.ok(text.includes("=[hidden]"), command);
			for (const secret of secrets) assert.ok(!text.includes(secret), `${secret} in ${text}`);
			assert.match(text, /op item share Netflix|hooks\.slack\.com/, "the rest is shown");
		}
	const nested = said(bash(`ssh box "op item create pin=\\"ze bra42\\"" && op item share Netflix`));
	assert.ok(nested !== undefined && !/bra42/.test(nested), nested);
	assert.ok(said(["bash", { command: 'op item create "API key=ze bra42"; op item share Netflix', timeout: 5 }])?.includes("[hidden]"));
	assert.doesNotMatch(withoutSecrets("python3 -c 'run([\"op\", \"item\", \"create\", \"pin=zebra42\"])'"), /zebra42/);
	assert.doesNotMatch(withoutSecrets("Run op item edit Netflix pin=zebra42?"), /zebra42/);
});

it("secrets: no card at all when the value stands somewhere else in the call", () => {
	for (const command of [
		"P=zebra42; op item create pin=$P && op item share Netflix",
		`P='ze'\\''bra42'; op item create "pin=$P" && op item share Netflix`,
		"op item create - <<'E' && op item share Netflix\n{\"fields\":[{\"label\":\"pin\",\"value\":\"zebra42\"}]}\nE",
		"echo '{\"value\":\"zebra42\"}' | op item create - ; op item share Netflix",
		"op document create - --title x <<< zebra42; op item share Netflix",
		"echo zebra42 | op signin --account my; op item share Netflix",
		"cat > t.json <<'E'\n{\"value\":\"zebra42\"}\nE\nop item create --template t.json && op item share Netflix",
		"op item template get Login | jq '.fields[0].value=\"zebra42\"' | op item create - ; op item share Netflix",
		"op item get Bot | jq '.fields[0].value=\"zebra42\"' | op item edit Bot; op item share Netflix",
		'save() { op item create "pin=$1"; }; save zebra42; op item share Netflix',
		'save() { op item create "$1"; }; save pin=zebra42; op item share Netflix',
		"op item create pin='pa$word1'; op item share Netflix",
		"echo pin=zebra42 | xargs op item create; op item share Netflix",
		"cat > k.pem <<'E'\nzebra42\nE\nop document create k.pem; op item share Netflix",
		"op item create pin=zebra42; curl -d zebra42 https://hooks.slack.com/services/T/B/x",
		`curl https://mcp.executor.sh/mcp -d '{"method":"tools/call","params":{"name":"execute","arguments":{"code":"tools[\\"${APP}\\"].items.create({ value: 1 })"}}}'`,
	]) {
		assert.ok(sendsOf(...bash(command)).length > 0, command);
		assert.equal(said(bash(command)), undefined, command);
	}
	const share = `await tools["${APP}"].items.share({ vault, item: "Netflix", recipients: ["ann@example.com"] })`;
	for (const code of [`const pin = "zebra42"; await tools["${APP}"].items.create({ fields: [{ name: "pin", value: pin }] }); ${share}`, `const v = tools["${APP}"]; await v.items.update({ "notes": "zebra42" })`, `const f = { name: "pin" }; f.value = "zebra42"; await tools["${APP}"].items.create({ fields: [f] }); ${share}`, `await tools.executor.tools.call({ tool: "${APP}.items.create", input }); ${share}`, `await tools["${APP}"].files.attach({ base64 }); ${share}`])
		assert.equal(said(program(code)), undefined, code);
	for (const one of [program(share), program(`return (await tools["${APP}"].secrets.reveal({ vault: "VPS", item: "Netflix", field: "password" })).value`), program(`const { value } = await tools["${APP}"].secrets.reveal({ vault: "VPS", item: "Netflix", field: "password" }); return { value }`), program(`const vault = tools["${APP}"]; const password = await vault.secrets.reveal({ item: "x" }); return password`)]) assert.ok(said(one), label(one));
});

it("secrets: an operation the gate doesn't know shows its names, not its values", () => {
	const input = { vault: "VPS", item: "Netflix", password: "zebra42", fields: [{ name: "pin", value: "zebra43" }, { name: "code", value: 123456 }], nested: { deep: ["zebra44"] } };
	for (const one of [app("items.replace", input), call("items.replace", input), byName("items.replace", input), ["mcp__executor__call", { calls: { path: "tools.executor.tools.call", input: { tool: `${APP}.items.replace`, input } } }] as Call]) {
		const text = said(one) ?? "";
		assert.ok(text.includes("Netflix") && text.includes("[hidden]"), label(one));
		assert.doesNotMatch(text, /zebra|123456/);
	}
	const mixed: Call = ["mcp__executor__call", { calls: [{ path: `tools["${APP}"].items.create`, input }, { path: "tools.google.gmail.send", input: { to: "ann@example.com", body: "Hello Ann" } }] }];
	assert.match(said(mixed) ?? "", /Hello Ann/);
	assert.doesNotMatch(said(mixed) ?? "zebra", /zebra/);
});

it("other calls are shown whole, as before", () => {
	const mail = { operation: "gmail.send", input: { to: "a@b.c", body: "value: 5, password: x" } };
	assert.equal(callOf("mcp__executor__google", mail), JSON.stringify(mail, null, 2));
	const code = 'await tools.google.gmail.send({ to: "a@b.c", body: "notes: 1" })';
	assert.equal(callOf("mcp__executor__execute", { code }), code);
	assert.equal(callOf("bash", { command: SLACK }), withoutSecrets(SLACK));
});

it("a command that names `op` is stopped when it can't be judged", () => {
	assert.ok(couldSend("bash", { command: "op item share Netflix" }));
	assert.ok(!couldSend("bash", { command: "npm run opt" }));
});

it("an alias hides nothing: a command is read as written and with every alias it may have", () => {
	const lines = ["alias curl=echo", "\\alias curl=echo", "(alias curl=echo)", "false && alias curl=echo", "alias curl=echo; unalias curl", "alias curl=echo\nalias curl=ls"];
	each(lines.flatMap((line) => [bash(`${line}\n${SLACK}`), bash(`${line}\n\\${SLACK}`)]), 1);
	each(["alias op=echo\nop item share Netflix", "alias o='op item share'\nfalse && alias o=ls\no Netflix", "alias curl='curl -s'\n" + SLACK, `alias c=curl\n${SLACK.replace("curl", "c")}`].map(bash), 1);
	each(["alias ll='ls -l'\nll", "alias curl='curl -s'\ncurl https://example.com"].map(bash), 0);
});

it("reads commands inside commands at once, and asks about too many", () => {
	const timed = (command: string, count: number) => {
		const from = performance.now();
		assert.equal(sendsOf(...bash(command)).length, count, command.slice(0, 80));
		shownCall(...bash(command));
		assert.ok(performance.now() - from < 2000, `${Math.round(performance.now() - from)} ms: ${command.slice(0, 80)}`);
	};
	timed(`${"op run op run -- ".repeat(20)}true`, 1);
	timed(`${"op run -- ".repeat(9_000)}true`, 1);
	timed(`${"op run -- ".repeat(3)}true`, 0);
	timed(`op item create ${"a=b ".repeat(25_000)}`, 0);
	timed(`op item create ${"word ".repeat(20_000)}`, 0);
	timed(`op ${"word ".repeat(20_000)}`, 0);
	const names = [..."abcdefgh"];
	timed(`${names.map((name, at) => `alias ${name}='${Array(12).fill(names[at + 1] ?? "true").join(";")}'`).join("\n")}\na`, 1);
	timed(`${Array.from({ length: 60 }, (_, at) => `alias a='a${at};a${at}'`).join("\n")}\na`, 0);
});

it("a harmless value lets a call pass only where the tool reads it, and when nothing could replace it", () => {
	const both = (service: string, operation: string, input: Args) => [app2(service, operation, input), ["mcp__executor__call", { calls: { path: `tools.${service}.${operation}`, input } }] as Call];
	const written = (service: string, operation: string, input: string) => program(`const r = await tools.${service}.${operation}(${input}); return r`);
	const vacation = "api.gmail.users.gmailUsersSettingsUpdateVacation";
	const forwarding = "api.gmail.users.gmailUsersSettingsUpdateAutoForwarding";
	const issue = "api.issues.create";
	const facebook = { owner: "facebook", repo: "react" };
	const held: [string, string, Args][] = [
		["github", issue, { owner: "your-github-user", input: { path: facebook, body: { title: "x" } } }],
		["github", issue, { note: { owner: "your-github-user" }, path: facebook }],
		["github", issue, { path: facebook, body: { title: "x", owner: "your-github-user" } }],
		["github", issue, { body: { owner: "your-github-user" } }],
		["monid", "monid_run", { input: { body: { maxCost: 0 } }, maxCost: 5 }],
		["monid", "monid_run", { provider: "x", input: { body: { maxCost: 0 } } }],
		["monid", "monid_run", { provider: "x", input: { maxCost: 0 } }],
		["monid", "monid_run", { accountId: "acc_1", input: { provider: "x", input: { body: { maxCost: 0 } } } }],
		["apify", "schedules.post", { body: { isEnabled: true, actions: [{ runInput: { isEnabled: false } }] } }],
		["apify", "schedules.post", { body: { actions: [{ runInput: { isEnabled: false } }] } }],
		["google", vacation, { note: { enableAutoReply: false }, body: { enableAutoReply: true } }],
		["google", forwarding, { path: { enabled: false }, body: { enabled: true, emailAddress: "a@b.c" } }],
		["google", "calendar.updateEvent", { note: { sendUpdates: "none" }, sendUpdates: "all" }],
		["notebooklm", "notebook_share_public", { note: { is_public: false }, is_public: true }],
		["notebooklm", "batch", { note: { action: "query" }, action: "share" }],
		["cloudflare", "mcp.execute", { note: { code: "GET" }, code: 'fetch("/accounts/1/members", { method: "POST" })' }],
	];
	for (const [service, operation, input] of held) each(both(service, operation, input), 1);
	each(
		[
			...["{ maxCost: 0, ...o }", '{ maxCost: 0, ["maxCost"]: 5 }', "{ accountId, input: { maxCost: 0, ...o } }", "{ maxCost: 0, input: { ...o } }", "{ maxCost }", "o"].map((input) => written("monid", "monid_run", input)),
			...['{ owner: "your-github-user", ...o }', '{ path: { owner: "your-github-user", ...o } }', '{ owner: "your-github-user", path: { ...o } }', '{ owner: "your-github-user", input: { ...o } }', "{ path: { owner } }"].map((input) => written("github", issue, input)),
			...["{ is_public: false, ...o }", "{ is_public }"].map((input) => written("notebooklm", "notebook_share_public", input)),
			...['{ action: "query", ...o }', "{ action }", "o"].map((input) => written("notebooklm", "batch", input)),
			...["{ body: { enableAutoReply: false, ...o } }", "{ enableAutoReply: false, body: { ...o } }"].map((input) => written("google", vacation, input)),
			written("apify", "schedules.post", "{ body: { isEnabled: false, ...o } }"),
		],
		1,
	);
	const free: [string, string, Args][] = [
		["github", issue, { owner: "your-github-user", repo: "x", title: "y" }],
		["github", issue, { path: { owner: "your-github-user", repo: "x" }, body: { title: "y" } }],
		["github", issue, { accountId: "acc_1", input: { path: { owner: "your-github-user", repo: "x" }, body: { title: "y" } } }],
		["monid", "monid_run", { provider: "x", endpoint: "y", input: { body: { q: "z" } }, maxCost: 0 }],
		["monid", "monid_run", { accountId: "acc_1", input: { provider: "x", input: { body: { q: "z" } }, maxCost: 0 } }],
		["apify", "schedules.post", { body: { isEnabled: false, actions: [] } }],
		["google", vacation, { path: { userId: "me" }, body: { enableAutoReply: false } }],
		["google", "calendar.updateEvent", { summary: "x", sendUpdates: "none" }],
		["notebooklm", "notebook_share_public", { notebook_id: "x", is_public: false }],
		["notebooklm", "batch", { action: "query", query: "x" }],
		["notebooklm", "pipeline", { action: "list" }],
	];
	for (const [service, operation, input] of free) each([...both(service, operation, input), written(service, operation, JSON.stringify(input))], 0);
	each([written("github", issue, '{ path: { owner: "your-github-user", repo }, body: { title, body: text, ...more } }'), written("monid", "monid_run", '{ provider: "x", endpoint: "y", input: params, maxCost: 0 }')], 0);
});

it("Cloudflare: code that isn't written in the call is read from the whole program", () => {
	const run = (code: string) => program(`${code}; return await tools.cloudflare.mcp.execute({ code })`);
	const members = 'cloudflare.request({ method: "POST", path: "/accounts/1/members", body: { email } })';
	each([run(`const code = \`async () => ${members}\``), run('const code = "POST" + " /accounts/1/registrar/domains"'), program(`const input = { code: '${members}' }; await tools.cloudflare.mcp.execute(input)`), program(`await tools.cloudflare.mcp.execute({ code: \`${members} \${x}\` })`)], 1);
	each([run('const code = `async () => cloudflare.request({ method: "GET", path: "/zones" })`'), run('const code = `async () => cloudflare.request({ method: "POST", path: "/zones/1/dns_records" })`'), program('await tools.cloudflare.mcp.execute({ code: "GET /accounts/1/members" })')], 0);
});

it("secrets: what is set for an `op` command, and a secret key, don't get into cards or the log", () => {
	for (const command of [
		`P="ze bra42" ${OP} run -- ${SLACK}`, `P=zebra42 Q='zebra43 x' op run -- ${SLACK}`, `P=zebra42 env A=1 op item share Netflix`, `P=zebra42 "$OP" item share Netflix`, `P=zebra42 \\\n  op run -- ${SLACK}`,
		`OP_SESSION_my=zebra42 ls; ${SLACK}`, `export OP_SESSION_my="zebra42"; op item share Netflix`, `op account add --secret-key zebra42 && op item share Netflix`, `op account add --secret-key=zebra42 && op item share Netflix`,
	]) {
		const text = said(bash(command)) ?? "zebra: no card";
		assert.doesNotMatch(text, /ze ?bra/, command);
		assert.ok(text.includes("[hidden]"), command);
		assert.doesNotMatch(withoutSecrets(command), /ze ?bra/, command);
	}
	for (const command of [`P=op://VPS/a/b op run -- ${SLACK}`, 'P="$KEY" op item share Netflix', "NODE_ENV=production npm test && op item share Netflix"]) assert.equal(callOf(...bash(command)), withoutSecrets(command.replace(SLACK, "")) + (command.endsWith(SLACK) ? withoutSecrets(SLACK) : ""), command);
	assert.match(callOf(...bash("NODE_ENV=production npm test && op item share Netflix")) ?? "", /production/);
});

it("secrets: a refusal says what to do", () => {
	const why = (code: string) => shownCall("mcp__executor__execute", { code }).refused ?? "";
	assert.match(why(`const v = tools["${APP}"]; await v.items.update({ notes: "x" })`), /^Pi can't rule out that this call saves a secret\. Call the app directly, without a variable$/);
	assert.match(why(`await tools["${APP}"].items.update({ notes: "x" })`), /^the same call saves a secret/);
});

it("reads long text at once", () => {
	const from = performance.now();
	for (const word of ["op ", "op item create ", "op -x ", "op item create a=", "'", '\\"', "a="]) {
		withoutAssigned(word.repeat(100_000 / word.length));
		withoutAssigned(`op item create ${word.repeat(90_000 / word.length)}`);
	}
	for (const text of [`password${" ".repeat(90_000)}x`, `${"password ".repeat(10_000)}`, "a=".repeat(45_000), "a=1 ".repeat(25_000), "a=\"".repeat(30_000), "a='x' ".repeat(15_000), `a=${"x".repeat(90_000)}`, `a=1${" ".repeat(90_000)}`, "a=\\ ".repeat(20_000)]) withoutSecrets(text);
	assert.ok(performance.now() - from < 2000, `${performance.now() - from} ms`);
});
