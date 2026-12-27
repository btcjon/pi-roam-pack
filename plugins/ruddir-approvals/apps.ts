// What an operation of a service does: reads, changes only Owner's own things, or reaches people or money. Decided by the
// operation's name and arguments, never by the words in a message. Pure.
//
// In order: the service's own rules, a read, words that mean sending or paying whatever the service, a removal, and last
// what an unknown change of that service counts as (`unknown`): asked about for a service people are on.

import type { SendCategory } from "./contract.ts";
import { calledTool, everyValue, isOnly, mayHave, shown } from "./facts.ts";
import { isVault, judgeVault, VAULT_APP_ID } from "./onepassword.ts";
import { Unknown } from "./program.ts";

export type OperationVerdict =
	| { readonly kind: "pass" }
	| { readonly kind: "ask"; readonly category: SendCategory; readonly unsure?: string };

const PASS: OperationVerdict = { kind: "pass" };
const ask = (category: SendCategory, unsure?: string): OperationVerdict => ({
	kind: "ask",
	category,
	...(unsure === undefined ? {} : { unsure }),
});

type Rule = readonly [operations: RegExp, verdict: OperationVerdict | ((input: unknown, operation: string, program?: string) => OperationVerdict)];
type Service = { readonly name: string; readonly unknown: "ask" | "pass"; readonly rules?: readonly Rule[] };

const isFalse = (value: unknown) => value === false;

/** Asks only when the call names guests, or may. */
const whenGuests = (input: unknown) => {
	if (mayHave(input, "attendees", "addAttendees", "removeAttendees", "affectsGuests", "notify")) return ask("send");
	return everyValue(input, "sendUpdates").values.some((updates) => updates !== "none") || mayHave(input, "sendNotifications") ? ask("send") : PASS;
};

/** GitHub accounts whose repositories are Owner's own: work there is his git, not a message to someone. */
const OWN_GITHUB = new Set(["your-github-user"]);

export function isOwnGithub(owner: unknown): boolean {
	return typeof owner === "string" && OWN_GITHUB.has(owner.toLowerCase());
}

const github = (input: unknown): OperationVerdict => {
	const keys = ["owner", "org", "enterprise", "template_owner"];
	if (isOnly(input, keys, isOwnGithub, ["path"])) return PASS;
	const owners = everyValue(input, ...keys).values;
	if (owners.length === 0 && !(input instanceof Unknown))
		return mayHave(input, "public") ? ask("publish") : PASS;
	return ask("send", owners.length > 0 && owners.every((owner) => typeof owner === "string" && !isOwnGithub(owner)) ? undefined : "Pi can't tell whose repository this is.");
};

const SERVICES: Record<string, Service> = {
	google: {
		name: "Google",
		unknown: "ask",
		rules: [
			[/^(?:accounts|search|calendar\.(?:agenda|calendars|freeBusy))$/, PASS],
			[/^gmail\.(?:draft|updateDraft|deleteDraft|readDraft|modify|drafts|labels|attachment)$/, PASS],
			[/^gmail\.(?:send|sendDraft)$|gmailUsers(?:Messages|Drafts)Send/, ask("send")],
			[/gmailUsersSettings(?:Delegates|ForwardingAddresses|SendAs)(?:Create|Insert|Verify)$/, ask("access")],
			[/gmailUsersSettingsFiltersCreate$/, (input) => (mayHave(input, "forward") ? ask("send") : PASS)],
			[/gmailUsersSettingsUpdate(?:Vacation|AutoForwarding)$/, (input) =>
				isOnly(input, ["enableAutoReply", "enabled"], isFalse, ["body", "requestBody", "resource"]) ? PASS : ask("send")],
			[/gmailUsers/, PASS],
			[/^calendar\.(?:createEvent|updateEvent|deleteEvent)$/, whenGuests],
			[/^calendar\.respond$/, ask("send")],
			[/calendarEvents(?:Insert|Import|QuickAdd)$/, whenGuests],
			[/calendarEvents(?:Patch|Update|Move|Delete)$/, ask("send", "The event may have guests, who would see the change.")],
			[/calendarAcl(?:Insert|Patch|Update)$|calendarCalendarsTransferOwnership$/, ask("access")],
			[/(?:calendar|channels?|drive|docs|sheets|slides|tasks|people|forms)\w*(?:Watch|Stop|Instances)$/, PASS],
			[/api\.calendar\./, PASS],
			[/drivePermissions(?:Create|Update)$|driveAccessproposalsResolve$/, ask("access")],
			[/drive(?:Comments|Replies)(?:Create|Update)$|driveApprovals(?!Get|List)\w+$/, ask("send")],
			[/driveRevisionsUpdate$/, (input) => (mayHave(input, "published", "publishAuto") ? ask("publish") : PASS)],
			[/formsSetPublishSettings$/, ask("publish")],
			[/^(?:api\.)?(?:drive|docs|sheets|slides|tasks|contacts|forms|photos)\.|^api\.meet\.spaces\.\w+$/, PASS],
		],
	},
	resend: {
		name: "Resend (email)",
		unknown: "ask",
		rules: [
			[/^broadcasts\.create$/, (input) => (mayHave(input, "send", "scheduled_at") ? ask("send") : PASS)],
			[/^emails\.cancel$|^broadcasts\.cancel$|^automations\.(?:stop|cancelRun)$|^webhooks\./, PASS],
			[/^inboxes\.(?:create|update|createDraft|updateDraft|\w*Label\w*|updateThread)$/, PASS],
			[
				/^(?:apiKeys|audiences|broadcasts|contactProperties|contacts|domains|segments|suppressions|templates|topics|oAuth|securityChecks)\.(?!send)/,
				PASS,
			],
			[/^events\.(?:create|update)$/, PASS],
		],
	},
	mailtrap: {
		name: "Mailtrap (email)",
		unknown: "ask",
		rules: [
			[/forwardSandboxEmailMessage$/, ask("send")],
			// Its sandbox catches mail for tests: nothing there reaches anyone.
			[/^sandbox(?:Send)?\./, PASS],
			[/(?:start|schedule)EmailCampaign$/, ask("send")],
			[/^(?:campaigns|contacts\.(?!contactEvents)|templates|inbound\.(?:folders|inboxes)|account)\b/, PASS],
			[/^sendingAdmin\.(?!domains\.send)/, PASS],
		],
	},
	stripe: {
		name: "Stripe",
		unknown: "ask",
		rules: [
			[/^testHelpers\./, PASS],
			[
				/^(?:products|prices|plans|coupons|promotionCodes|taxRates|shippingRates|entitlements|webhookEndpoints|reporting|sigma|radar|billingPortal|invoiceRenderingTemplates|productCatalog|applePay)\.(?!postBillingPortalSessions)/,
				PASS,
			],
			[/CreatePreview$|^tax\.postTaxCalculations$/, PASS],
			[/\.get[A-Z]\w*$/, PASS],
			[/./, ask("spend")],
		],
	},
	github: {
		name: "GitHub",
		unknown: "ask",
		rules: [
			[/(?:add|update)Collaborator|createInvitation$|(?:add|addOrUpdate|set)Membe\w+/, ask("access")],
			[/(?:create|update)\w*Budget|Seats?(?:For\w+)?$/, (_input, operation) => (isRead(operation) ? PASS : ask("spend"))],
			[/gists\.(?:create|update)Comment$/, ask("send")],
			[/./, (input, operation) => (isRead(operation) ? PASS : github(input))],
		],
	},
	notion: {
		name: "Notion",
		unknown: "ask",
		rules: [
			[/create-comment$|update-comment$/, ask("send")],
			[/calendar-create-events$/, whenGuests],
			[/calendar-(?:update|cancel)-events$/, ask("send", "The event may have guests, who would see the change.")],
			[
				/notion-(?:create|update|duplicate|move|restore|convert|link|set|resolve|complete|upload|download|view)-(?!.*(?:share|invite|permission|publish|send|public))/,
				PASS,
			],
		],
	},
	notebooklm: {
		name: "NotebookLM",
		unknown: "pass",
		rules: [
			[/^notebook_share_invite$/, ask("access")],
			[/^notebook_share_batch$/, ask("access")],
			[/^notebook_share_public$/, (input) => (isOnly(input, ["is_public", "public", "enabled"], isFalse) ? PASS : ask("publish"))],
			[/^(?:batch|pipeline)$/, (input, _operation, program) =>
				isOnly(input, ["action"], (action) => typeof action === "string" && !/share/i.test(action)) && !/notebook_share/.test(program ?? shown(input)) ? PASS : ask("access")],
		],
	},
	executor: {
		name: "Executor",
		unknown: "pass",
		rules: [
			[/^(?:workflows\.start|appRuns\.(?:runJob|rerun)|schedules\.run(?:Now|Copy))$/, ask("send", "It starts a job, and Pi can't see what the job does.")],
			[/^tools\.call$/, (input) => {
				const tool = calledTool(input);
				if (tool && isVault(tool.app)) return judgeVault(tool.operation);
				return tool && isRead(tool.name) ? PASS : ask("send", "It calls another app's tool, and Pi can't see what that does.");
			}],
			// The 1Password app's own code decides what it shows.
			[/^(?:appManagement\.(?:commit|deploy)|apps\.(?:activate|deploy|importCustom))$/, (input) =>
				shown(input).includes(VAULT_APP_ID) ? ask("access", "It changes the 1Password app, which could then show or share secrets without asking.") : PASS],
			[/^feedback\.submit$/, ask("send")],
			[/^resourceAccess\.shareApp$|^groups\.update$/, ask("access")],
			[/^appManagement\.publish(?:Version)?$/, ask("publish")],
			[/^billing\.memberLimit$/, ask("spend")],
		],
	},
	monid: {
		name: "Monid",
		unknown: "pass",
		rules: [
			// Each run is paid from a wallet unless its limit is 0.
			[/^monid_run$/, (input) => (isOnly(input, ["maxCost"], (cost) => cost === 0) ? PASS : ask("spend"))],
			[/^monid_(?:dispute|feedback)$/, ask("send")],
		],
	},
	cloudflare: {
		name: "Cloudflare",
		unknown: "pass",
		rules: [
			[/submit_feedback$/, ask("send")],
			[/^mcp\.execute$/, (input, _operation, program) => {
				const { values, isOpen } = everyValue(input, "code");
				// Code that isn't written out here may stand anywhere in the program.
				const code = values.length > 0 && !isOpen && values.every((each) => typeof each === "string") ? values.join("\n") : (program ?? shown(input));
				if (!/\b(?:POST|PUT|PATCH)\b/.test(code)) return PASS;
				if (/\/registrar\/|\/subscriptions?\b|\/billing\//.test(code)) return ask("spend");
				return /\/email\/sending\/|\/members\b/.test(code) ? ask("send") : PASS;
			}],
		],
	},
	radius: {
		name: "Radius",
		unknown: "pass",
		rules: [
			[/^billing_(?!creditCodes)\w+_(?:create|update|upsert|bulkAssign)$|^budgets_(?:create|update)$/, ask("spend")],
			[/^feedback_submit$/, ask("send")],
			[/^invitations_create$|^groups_members_(?:add|replace)$|^members_(?:role_update|groups_replace)$/, ask("access")],
			[/visibility_update$/, (input) => (mayHave(input, "public", "visibility") ? ask("publish") : PASS)],
		],
	},
	// Each task and each chat is paid from credits; the omni presets are free.
	apify: {
		name: "Apify",
		unknown: "pass",
		rules: [
			// A run can be started by a GET too (`actorRunSyncGet`).
			[/RunSync|(?:Runs|Builds)Post$|Resurrect|(?:Metamorph|Reboot|Invoke)Post$|ChargeRun$/, ask("spend")],
			[/^schedules\.(?:post|schedulePut)$/, (input) => (isOnly(input, ["isEnabled"], isFalse, ["body"]) ? PASS : ask("spend"))],
			[/^(?:mcp\.)?(?:call-actor|run-actor)\b/, ask("spend")],
		],
	},
	// Their agents and collections run for as long as they need, and each run is billed. A single search or page isn't asked about.
	exa: {
		name: "Exa",
		unknown: "pass",
		rules: [[/createAgentRun$|websets(?:Searches|Enrichments)?Create$|createMonitor$|monitorsCreate$/, ask("spend")]],
	},
	browserless: { name: "Browserless", unknown: "pass", rules: [[/^agent\.(?:agentRun(?!Get)|postRunContinue)/, ask("spend")]] },
	"kie-ai": { name: "Kie.ai", unknown: "pass", rules: [[/^(?:tasks\.create$|chat\.)/, ask("spend")]] },
	tavily: { name: "Tavily", unknown: "pass", rules: [[/postFeedback$/, ask("send")]] },
	airtable: { name: "Airtable", unknown: "pass", rules: [[/comment|share/i, (_i, operation) => (isRead(operation) ? PASS : ask("send"))]] },
	youtube: {
		name: "YouTube",
		unknown: "ask",
		rules: [[/Captions(?:Download|Insert|Update)$|TestsInsert$|VideosGetRating$|Thumbnails|LiveStreamsInsert$/, PASS]],
	},
	// Pushover goes to Owner's own phone.
	pushover: { name: "Pushover", unknown: "pass" },
};

/** Services that hold data or run code and have no people on them: a change there is Owner's own. */
const NO_PEOPLE = new Set(
	(
		"agent-reach christian-open-library cloudflare-safe-ops convex decodo deepgram gifs google-analytics " +
		"google-apps-script google-maps google-search-console hindsight memory-kit mia-memory posthog posthog-f-f-analytics " +
		"ruddir-skills ruddir-starter-skills serpapi site-drop supabase world-context"
	).split(" "),
);

const set = (words: string) => new Set(words.split(" "));

/** Verbs that only read. */
const READ = set(
	"get list search read find query fetch retrieve describe lookup count check inspect discover head view preview show recall " +
		"reflect download export validate estimate analyze browse explore summarize compare diff trace",
);
/** Things to read. They say so only alone: `profile`, not `profile_update`. */
const READABLE = set("history info status whoami me profile balance stats metrics usage logs");
const WRITE = set(
	"send post put patch delete create update insert remove add set modify import invite share publish run start stop cancel " +
		"upload copy move trash reply forward submit approve decline accept reject schedule trigger execute make mark enable disable " +
		"upsert replace write append edit rename transfer resolve archive restore subscribe unsubscribe follow unfollow like react " +
		"vote pin comment message email tweet dm notify call buy purchase pay charge refund capture confirm book order checkout topup",
);
/** Words that mean reaching people or paying, whatever the service. */
const REACHES: Record<string, SendCategory> = {
	...Object.fromEntries(["send", "tweet", "retweet", "dm", "reply", "notify"].map((word) => [word, "send"])),
	...Object.fromEntries(["invite", "invitation", "invitations", "invites"].map((word) => [word, "access"])),
	...Object.fromEntries(["topup", "checkout", "purchase", "buy", "pay", "donate"].map((word) => [word, "spend"])),
} as Record<string, SendCategory>;
const REMOVES = set("delete remove cancel unset archive trash revoke unpublish stop clear leave unfollow unsubscribe unpin");
/** Read verbs that may follow a service's name. */
const LEADING = set("get list search read find query fetch retrieve describe lookup");
const JOINS = set("and or then");

function wordsOf(operation: string): string[] {
	const leaf = operation.split(".").at(-1) ?? "";
	return leaf
		.replace(/([a-z\d])([A-Z])/g, "$1 $2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
		.toLowerCase()
		.split(/[^a-z\d]+/)
		.filter((word) => word !== "");
}

/** Whether the name of `operation` says that it only reads. One that says both, or neither, doesn't. */
export function isRead(operation: string): boolean {
	const words = wordsOf(operation);
	if (words.some((word, at) => at > 0 && at < words.length - 1 && JOINS.has(word))) return false;
	const last = words.at(-1);
	if (last === undefined || WRITE.has(words[0]!)) return false;
	// `getUser`, `notion-get-users`.
	if (READ.has(words[0]!) || LEADING.has(words[1]!)) return true;
	const writes = words.some((word) => WRITE.has(word));
	// `gmailUsersMessagesList`: the verb comes last. `actorRunGet` starts a run.
	if (READ.has(last)) return !["run", "execute", "send"].some((word) => words.includes(word));
	return !writes && words.some((word) => READ.has(word) || READABLE.has(word));
}

export const serviceKey = (service: string) => service.toLowerCase().replaceAll("_", "-");

export function serviceName(service: string): string {
	const known = SERVICES[serviceKey(service)]?.name;
	return known ?? service.replace(/[_-]+/g, " ").replace(/^./, (first) => first.toUpperCase());
}

/** What calling `operation` of `service` with `input` does. `Unknown` in `input` is what can't be read before it runs; `program`: the text of the program it is in. */
export function judgeOperation(service: string, operation: string, input: unknown, program?: string): OperationVerdict {
	if (isVault(service)) return judgeVault(operation);
	const key = serviceKey(service);
	const known = SERVICES[key];
	for (const [operations, verdict] of known?.rules ?? [])
		if (operations.test(operation)) return typeof verdict === "function" ? verdict(input, operation, program) : verdict;
	if (isRead(operation)) return PASS;
	const words = wordsOf(operation);
	const reaches = words.find((word) => word in REACHES);
	if (reaches !== undefined && !words.some((word) => REMOVES.has(word))) return ask(REACHES[reaches]!);
	if (words.some((word, at) => REMOVES.has(word) && (at <= 1 || at === words.length - 1))) return PASS;
	if ((known?.unknown ?? (NO_PEOPLE.has(key) ? "pass" : "ask")) === "pass") return PASS;
	return ask("send", `Pi doesn't know what "${operation}" does, and it may reach people.`);
}
