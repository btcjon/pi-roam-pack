// The send gate on the server: its switch, which only the Pi's owner has, and what makes a yes count. A yes counts when the
// owner gave it, within the hour, for the one call it was asked for.

import {
	allow,
	arr,
	bool,
	constant,
	contribute,
	type Ctx,
	deny,
	eq,
	type FacetHost,
	int,
	type JsonValue,
	lt,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	query,
	Request,
	type RequestId,
	RequestInbox,
	type SessionId,
	str,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, callerKey, OwnerAccess, People, RequestOutcomeOf, ServerCommands, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SendApproval, SendGate } from "./contract.ts";
import { SendDesk } from "./own.ts";
import { approvalsPlugin } from "./plugin.ts";

/** How long a yes lasts. The waiting call wakes at once, so only a Pi that was off for long misses it. */
const YES_LASTS_MS = 60 * 60 * 1000;

const RequestKey = str<RequestId>();

const Settings = approvalsPlugin.table("send-settings", { version: 1, columns: { slot: str(), on: bool() }, key: ["slot"] });
const Used = approvalsPlugin.table("send-used", { version: 1, columns: { request: RequestKey, task: str(), at: int() }, key: ["request"] });

/** The calls that wait, until each is over. Only when there are none may the gate be taken out. */
const Held = approvalsPlugin.table("send-held", { version: 1, columns: { request: RequestKey, session: str<SessionId>() }, key: ["request"] });

/** How long nothing new may wait once `undo-send-gate.mjs` asked to close. If it never finishes, the gate just goes on. */
const CLOSING_MS = 10 * 60 * 1000;
let closingUntil = 0;

const SendStore = approvalsPlugin.local("send-store", {
	version: 1,
	params: {},
	members: {
		/** On unless the owner turned it off. */
		on: bool(),
		held: arr(obj({ request: RequestKey, session: str<SessionId>() })),
		setOn: method(obj({ on: bool() })),
		/** Marks a yes as used by `task`; false when another call used it. The same call may ask again after a crash. */
		use: method(obj({ request: RequestKey, task: str() }), bool()),
		hold: method(obj({ request: RequestKey, session: str<SessionId>() }), nul()),
		finish: method(obj({ request: RequestKey }), nul()),
	},
});

export function serveSendDesk(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(SendStore, (_params, self) => {
		const settings = self.table(Settings);
		const used = self.table(Used);
		const held = self.table(Held);
		return {
			on: self.derive(
				[self.query(settings, query(Settings).where((row) => eq(row.slot, "send")), 1)],
				([rows]) => rows[0]?.on ?? true,
			),
			held: self.derive([self.query(held, query(Held), 1000)], ([rows]) => [...rows]),
			setOn: ({ on }, ctx) =>
				self.tx(async (tx) => {
					tx.put(settings, { slot: "send", on });
					return null;
				}, ctx),
			use: ({ request, task }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(used, { request });
					if (row !== undefined) return row.task === task;
					const now = Date.now();
					// Older ones can't be used again: their yes ran out.
					tx.deleteWhere(used, (old) => lt(old.at, now - 48 * YES_LASTS_MS));
					tx.put(used, { request, task, at: now });
					// It runs now, so it no longer waits.
					tx.delete(held, { request });
					return true;
				}, ctx),
			hold: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(held, row);
					return null;
				}, ctx),
			finish: ({ request }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(held, { request });
					return null;
				}, ctx),
		};
	});
	host.serve(
		SendGate,
		(_params, _principal, _admitted, self) => {
			const store = self.get(SendStore, {});
			return { on: store.on, set: ({ on }, ctx) => store.setOn({ on }, ctx) };
		},
		{ admit: admitOwner },
	);
	host.serve(
		SendDesk,
		(_params, _principal, { session }, self) => {
			const store = self.get(SendStore, {});
			const people = self.get(People, {});
			const runtime = self.registry(ServerRuntime);
			return {
				look: async (_args, ctx) => ({
					on: store.on.value,
					owner: (await people.owner({}, ctx)).person,
					// Unknown counts as private.
					secluded: await runtime.value.host.root((root) => isSecluded(session, root), ctx).catch(() => true),
					closing: Date.now() < closingUntil,
				}),
				hold: ({ request }, ctx) => store.hold({ request, session }, ctx),
				finish: ({ request }, ctx) => store.finish({ request }, ctx),
				claim: async ({ request, task }, ctx) => {
					if (Date.now() < closingUntil) return { ok: false, why: "the send gate is being taken out right now" };
					const why = await runtime.value.host.root((root) => objection(request, root), ctx);
					if (why !== undefined) return { ok: false, why };
					return (await store.use({ request, task }, ctx)) ? { ok: true } : { ok: false, why: "that approval was already used" };
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "worker" ? allow({ session: principal.session }) : deny("approvals: a session's agents only")),
		},
	);
}

/**
 * `approvals-close-sends`, for `undo-send-gate.mjs` over the data directory's socket: declines every send that waits and lets
 * nothing new wait for a while. It answers what is left: `open` cards, and the sessions of calls that are `unfinished`. It can only
 * decline, so it opens nothing to whoever calls it. With `{ "cancel": true }` new sends may ask again.
 */
export function serveCloseCommand(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, approvalsPlugin.id("close-sends"), (self) => {
		const people = self.get(People, {});
		const store = self.get(SendStore, {});
		const runtime = self.registry(ServerRuntime);
		self.contribute(ServerCommands, {
			name: "approvals-close-sends",
			run: async (context, args): Promise<JsonValue> => {
				if ((args as { cancel?: unknown } | undefined)?.cancel === true) {
					closingUntil = 0;
					return { closed: false };
				}
				closingUntil = Date.now() + CLOSING_MS;
				const { person } = await people.owner({}, context);
				const asOwner = { principal: { kind: "person", person, name: "" } } as const;
				const waiting = () => runtime.value.host.root(openSends, context, asOwner);
				const before = await waiting();
				for (const request of before)
					// One settled in the meantime needs no answer any more; the count below says whether any is left.
					await runtime.value.host.root(async (ctx) => (await ctx.get(Request, { request })).decline?.({}, ctx), context, asOwner).catch(() => {});
				const left = store.held.value;
				const present = await Promise.all(left.map(({ session }) => runtime.value.host.root((ctx) => isPresent(session, ctx), context).catch(() => true)));
				return {
					closed: true,
					declined: before.length,
					open: (await waiting()).length,
					unfinished: left.filter((_row, at) => present[at]).map(({ session }) => session),
				};
			},
		});
	});
}

/** The owner's open send cards. */
async function openSends(ctx: Ctx<PiRoamPrincipal>): Promise<RequestId[]> {
	const inbox = await ctx.get(RequestInbox, {});
	const found: RequestId[] = [];
	for (let after: RequestId | undefined; ; ) {
		const { rows, next } = await inbox.actionablePage({ limit: 50, ...(after === undefined ? {} : { after }) }, ctx);
		found.push(...rows.filter(({ type }) => type === SendApproval.name).map(({ request }) => request));
		if (next === undefined) return found;
		after = next;
	}
}

async function isPresent(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	return (await ctx.get(Workspace, { workspace: session })).info.value.present;
}

/** Whether a yes given at `at` no longer counts. */
export const isTooOld = (at: number, now: number) => now - at > YES_LASTS_MS;

/** Why the answer to `request` is no yes; undefined when it is one. Read from the request itself, not from the worker. */
async function objection(request: RequestId, ctx: Ctx<PiRoamPrincipal>): Promise<string | undefined> {
	const outcome = (await ctx.get(RequestOutcomeOf, { request })).outcome.value;
	if (outcome.kind !== "resolved" || (outcome.result as { approved?: unknown } | null)?.approved !== true)
		return "Owner didn't approve it";
	if (isTooOld(outcome.at, Date.now())) return "the approval is more than an hour old";
	for (const { person } of outcome.answers) {
		const access = await ctx.get(OwnerAccess, { callerKey: callerKey({ kind: "person", person, name: "" }) });
		if (!access.owner.value) return "someone other than Owner answered";
	}
	return outcome.answers.length === 0 ? "nobody's answer is on record" : undefined;
}

/** Whether `session` lives in a private place (Finance, Clients): Rule 3 keeps its words out of the shared log. */
export async function isSecluded(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const infoOf = async (workspace: WorkspaceId) => {
		const held = await ctx.get(Workspace, { workspace });
		try {
			return held.info.value;
		} finally {
			held.release();
		}
	};
	// The session's own flag doesn't count: it is about who may open the chat, and Mia's is on.
	let at = (await infoOf(session)).parent;
	while (at !== null) {
		const info = await infoOf(at);
		if (!info.present || info.private) return true;
		at = info.parent;
	}
	return false;
}
