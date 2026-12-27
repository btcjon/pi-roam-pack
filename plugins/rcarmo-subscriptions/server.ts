// Server facet for `rcarmo.subscriptions`: serves the owner-only `Subscriptions` remote contract,
// discovering configured `ModelProvider` Things across Pi Roam workspaces using the authenticated owner's `Ctx`
// (resolving real `WorkspaceId`s via `Workspace` + `RolePlaces`, reading concrete `builtInKindOf` contracts via
// one-shot watches, and reading OAuth metadata via `ThingRecords` + `Secrets`).

import {
	allow,
	type Context,
	type Ctx,
	constant,
	defineFacet,
	deny,
	type Host,
	idOf,
	type KindName,
	NO_KIND,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type PluginName,
	RolePlaces,
	type ThingId,
	ThingsList,
	type Watchable,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { builtInKindOf, ModelProvider, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { admitOwner, ServerRuntime, ThingRecords } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { redactedAnswer } from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	isSubscriptionProvider,
	RailPanelPreference,
	type SubscriptionProvider,
	Subscriptions,
	SubscriptionsWorkerReader,
} from "./contract.ts";
import { createSubscriptionService, type ResolvedSubscriptionCredential } from "./service.ts";
import { PlanChoicePreference, UsageHistoryReader } from "./usage-contract.ts";
import { readUsageHistory } from "./usage-ledger.ts";

interface StoredSecretPayload {
	readonly type?: string;
	readonly access?: string;
	readonly refresh?: string;
	readonly expires?: number;
	readonly key?: string;
	readonly accountId?: string;
	readonly enterpriseUrl?: string;
	readonly gatewayUrl?: string;
	readonly gateway?: string;
}

interface DiscoveredProviderThing {
	readonly workspace: WorkspaceId;
	readonly provider: ProviderId;
	readonly kind: KindName;
	readonly name: string;
	readonly radiusAccountThing?: ThingId | undefined;
}

const SECRETS_OWNER = "pi.secrets" as PluginName;
const BUILTIN_KIND_PREFIX = "pi.providers.";
/** Providers whose billing/usage APIs only accept subscription OAuth tokens (not standard pay-per-token API keys). */
const OAUTH_ONLY = new Set<SubscriptionProvider>(["openai", "openai-codex", "anthropic", "xai", "google-ai-ultra"]);
const EXPIRY_BUFFER_MS = 30_000;

/** Reads a remote `Watchable`'s current value by opening a single watch and stopping it immediately. */
async function valueOnce<T>(member: Watchable<T>, ctx: Context): Promise<T> {
	const watched = await member.watch(ctx);
	try {
		return watched.value;
	} finally {
		await watched.stop();
	}
}

/** Resolves real UUIDv7 `WorkspaceId`s (never `""` / `PI_WORKSPACE`, which `ThingKind.contract` does not accept). */
async function listLiveWorkspaces(callCtx: Ctx<PiRoamPrincipal>): Promise<readonly WorkspaceId[]> {
	const ids = new Set<WorkspaceId>();
	try {
		const rootWs = await callCtx.get(Workspace, { workspace: PI_WORKSPACE });
		const rootInfo = await valueOnce(rootWs.info, callCtx);
		if (rootInfo.workspace) ids.add(rootInfo.workspace);
	} catch {
		// Continue to RolePlaces fallback.
	}
	try {
		const places = await callCtx.get(RolePlaces, {
			under: PI_WORKSPACE,
			kind: "",
			containers: true,
			makes: "",
			activity: false,
		});
		const listed = await valueOnce(places.list, callCtx);
		for (const row of listed.rows) {
			if (row.workspace) ids.add(row.workspace);
		}
	} catch {
		// Keep already discovered root workspace.
	}
	return [...ids];
}

async function discoverProviderThings(callCtx: Ctx<PiRoamPrincipal>): Promise<readonly DiscoveredProviderThing[]> {
	const workspaces = await listLiveWorkspaces(callCtx);
	const seen = new Set<ProviderId>();
	const found: DiscoveredProviderThing[] = [];
	let radiusAccountThing: ThingId | undefined;

	for (const workspace of workspaces) {
		const things = await callCtx.get(ThingsList, { workspace, kind: NO_KIND, from: "here" }).catch(() => null);
		if (things === null) continue;
		const listed = await valueOnce(things.list, callCtx).catch(() => null);
		if (listed === null) continue;

		for (const row of listed.rows) {
			if (row.kind === ("pi.radius.account" as KindName)) {
				radiusAccountThing = row.thing;
			}
		}
		for (const row of listed.rows) {
			const provider = idOf(ModelProvider, row);
			if (provider === undefined || seen.has(provider)) continue;
			seen.add(provider);
			found.push({
				workspace,
				provider,
				kind: row.kind,
				name: row.name,
				...(row.kind === ("pi.radius.models" as KindName) && radiusAccountThing !== undefined
					? { radiusAccountThing }
					: {}),
			});
		}
	}

	return found;
}

async function readSecretPayload(
	serverHost: Host<PiRoamPrincipal>,
	thing: ThingId,
	ctx: Context,
): Promise<StoredSecretPayload | null> {
	return serverHost.root(async (rootCtx) => {
		try {
			const records = await rootCtx.get(ThingRecords, {});
			const secrets = await rootCtx.get(Secrets, {});
			const page = await records.records.ofThing.page({ owner: SECRETS_OWNER, thing }, 8, rootCtx);
			for (let idx = page.items.length - 1; idx >= 0; idx--) {
				const item = page.items[idx]!;
				const decoded = await withSecret(
					secrets,
					{ thing, token: item.token },
					(bytes) => JSON.parse(new TextDecoder("utf-8").decode(bytes)) as StoredSecretPayload,
					rootCtx,
				).catch(() => null);
				if (decoded !== null && typeof decoded === "object") return decoded;
			}
			return null;
		} catch {
			return null;
		}
	}, ctx);
}

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

function readLocalCodexAuth(): { token: string; accountId?: string } | null {
	try {
		const raw = readFileSync(join(homedir(), ".codex", "auth.json"), "utf8");
		const parsed = JSON.parse(raw) as { tokens?: { access_token?: unknown; account_id?: unknown } };
		const token = typeof parsed?.tokens?.access_token === "string" ? parsed.tokens.access_token.trim() : "";
		if (!token) return null;
		const accountId = typeof parsed?.tokens?.account_id === "string" ? parsed.tokens.account_id.trim() : undefined;
		return accountId ? { token, accountId } : { token };
	} catch {
		return null;
	}
}

function inferProviderTypeFromKind(kind: KindName): string {
	if (kind.startsWith(BUILTIN_KIND_PREFIX)) {
		return kind.slice(BUILTIN_KIND_PREFIX.length);
	}
	if (kind === ("pi.radius.models" as KindName)) {
		return "radius";
	}
	return "";
}

async function resolveAccountsForCaller(
	callCtx: Ctx<PiRoamPrincipal>,
	serverHost: Host<PiRoamPrincipal>,
): Promise<readonly ResolvedSubscriptionCredential[]> {
	const discovered = await discoverProviderThings(callCtx).catch(() => []);
	if (discovered.length === 0) return [];

	const resolved: ResolvedSubscriptionCredential[] = [];
	for (const entry of discovered) {
		const inferredType = inferProviderTypeFromKind(entry.kind);
		const BuiltInKind = inferredType !== "" ? builtInKindOf(inferredType) : undefined;

		let providerTypeStr = inferredType;
		let providerName = entry.name;
		let method: string | undefined;
		let authorizeFn: (() => Promise<string | null>) | undefined;

		if (BuiltInKind !== undefined) {
			const providerRef = await callCtx
				.get(BuiltInKind.contract, { workspace: entry.workspace, thing: entry.provider })
				.catch(() => null);
			if (providerRef !== null) {
				const info = await valueOnce(providerRef.info, callCtx).catch(() => null);
				if (info !== null) {
					providerTypeStr = info.providerType;
					providerName = info.providerName;
					method = info.method;
				}
				authorizeFn = async () => {
					if (providerRef.authorize === undefined) return null;
					const authRes = await providerRef.authorize({}, callCtx).catch(() => null);
					return authRes?.auth.apiKey ?? null;
				};
			}
		}

		if (!isSubscriptionProvider(providerTypeStr)) continue;
		const providerType = providerTypeStr;

		const secretTargetThing = entry.radiusAccountThing ?? entry.provider;
		const secretPayload = await readSecretPayload(serverHost, secretTargetThing, callCtx);
		const effectiveMethod = method ?? secretPayload?.type;

		if (OAUTH_ONLY.has(providerType) && effectiveMethod !== "oauth") continue;

		const accountName = entry.name.trim() || providerName;

		if (providerType === "google-ai-ultra") {
			// Quota is read locally from the signed-in `agy` CLI (`agy usage --json`); avoid reading the OAuth secret.
			resolved.push({
				providerId: entry.provider,
				thingKind: entry.kind,
				accountName,
				provider: providerType,
				token: "agy-local",
			});
			continue;
		}

		if (providerType === "github-copilot") {
			let ghToken = "";
			if (effectiveMethod === "oauth") {
				ghToken = typeof secretPayload?.refresh === "string" ? secretPayload.refresh : "";
			} else {
				if (typeof secretPayload?.key === "string" && secretPayload.key) {
					ghToken = secretPayload.key;
				} else if (authorizeFn !== undefined) {
					ghToken = (await authorizeFn()) ?? "";
				}
			}
			if (!ghToken) continue;
			const enterpriseUrl =
				typeof secretPayload?.enterpriseUrl === "string" ? secretPayload.enterpriseUrl : undefined;
			resolved.push({
				providerId: entry.provider,
				thingKind: entry.kind,
				accountName,
				provider: providerType,
				token: ghToken,
				enterpriseUrl,
			});
			continue;
		}

		let bearer: string | null = null;
		// Prefer authorizeFn() for OAuth providers so we always use Pi Roam's active/refreshed credential
		// instead of potentially hitting a stale secret record.
		if (providerType === "openai" || providerType === "openai-codex") {
			if (authorizeFn !== undefined) {
				bearer = await authorizeFn();
			}
		}
		if (bearer === null && secretPayload?.type === "oauth" && typeof secretPayload.access === "string") {
			const freshEnough =
				typeof secretPayload.expires === "number" && secretPayload.expires > Date.now() + EXPIRY_BUFFER_MS;
			if (freshEnough) {
				bearer = secretPayload.access;
			}
		}
		if (bearer === null && authorizeFn !== undefined) {
			bearer = await authorizeFn();
		}
		if (bearer === null) {
			if (secretPayload?.type === "oauth" && typeof secretPayload.access === "string") {
				bearer = secretPayload.access;
			} else if (secretPayload?.type === "api_key" && typeof secretPayload.key === "string") {
				bearer = secretPayload.key;
			}
		}

		if (!bearer) continue;
		const accountId = typeof secretPayload?.accountId === "string" ? secretPayload.accountId : undefined;
		const codexFallback =
			providerType === "openai" || providerType === "openai-codex" ? readLocalCodexAuth() : null;
		const gatewayUrl =
			typeof secretPayload?.gatewayUrl === "string"
				? secretPayload.gatewayUrl
				: typeof secretPayload?.gateway === "string"
					? secretPayload.gateway
					: undefined;
		resolved.push({
			providerId: entry.provider,
			thingKind: entry.kind,
			accountName,
			provider: providerType,
			token: bearer,
			accountId,
			...(codexFallback
				? { fallbackToken: codexFallback.token, fallbackAccountId: codexFallback.accountId }
				: {}),
			gatewayUrl,
		});
	}
	return resolved;
}

export default defineFacet((host, self) => {
	self.contribute(Preferences, [RailPanelPreference, PlanChoicePreference]);

	host.serve(
		UsageHistoryReader,
		(_params, _principal, _admitted, objSelf) => {
			const runtime = objSelf.registry(ServerRuntime);
			return { read: async ({ days }) => readUsageHistory(runtime.value.dataDir, days) };
		},
		{ admit: admitOwner },
	);

	host.serve(
		Subscriptions,
		(_params, _principal, _admitted, objSelf) => {
			const runtime = objSelf.registry(ServerRuntime);

			const service = createSubscriptionService({
				redact: redactedAnswer,
				listAccounts: async () => [],
			});

			return {
				list: async ({ refresh, providerId }, callCtx) => ({
					accounts: await service(providerId, refresh === true, () =>
						resolveAccountsForCaller(callCtx, runtime.value.host),
					),
				}),
			};
		},
		{ admit: admitOwner },
	);

	host.serve(
		SubscriptionsWorkerReader,
		(_params, _principal, _admitted, objSelf) => {
			const runtime = objSelf.registry(ServerRuntime);
			const service = createSubscriptionService({
				redact: redactedAnswer,
				listAccounts: async () => [],
			});

			return {
				list: async ({ refresh, providerId }, callCtx) => ({
					accounts: await service(providerId, refresh === true, () =>
						runtime.value.host.root((rootCtx) => resolveAccountsForCaller(rootCtx, runtime.value.host), callCtx),
					),
				}),
			};
		},
		{
			admit: (_params, principal) =>
				principal?.kind === "worker" || principal?.kind === "server"
					? constant(allow({}))
					: constant(deny("rcarmo.subscriptions: worker reader only")),
		},
	);
});
