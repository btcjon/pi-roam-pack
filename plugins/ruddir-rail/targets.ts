// Where the rail's icons go. Things are found at Root by kind, Mia's session by its name.

import type { KindName, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Route } from "@earendil-works/pi-roam/v1/web/kit";

const SESSION = "pi.sessions.session" as KindName;

/**
 * Mia's standing session: the one right below Root named "Mia", else "Mia (…)" as the Cockpit's fleet makes it; the
 * newest of several.
 */
export function miaOf(
	children: readonly { readonly workspace: WorkspaceId; readonly kind: KindName; readonly name: string }[],
): WorkspaceId | undefined {
	const newest = (named: RegExp) =>
		children
			.filter(({ kind, name }) => kind === SESSION && named.test(name.trim()))
			.map(({ workspace }) => workspace)
			.sort()
			.at(-1);
	return newest(/^mia$/i) ?? newest(/^mia \(.*\)$/i);
}

/** The coding app's own address segments (its `app-route.ts`; not exported by its contract). */
export const INBOX_PIECE = ["~inbox"] as const;
export const THING_SEGMENT = "~thing";

export const KINDS = {
	inbox: "ruddir.inbox.feed" as KindName,
	work: "ruddir.work.board" as KindName,
	cockpit: "ruddir.cockpit.hub" as KindName,
	routines: "ruddir.routines.scheduler" as KindName,
	world: "ruddir.world.brain" as KindName,
	gate: "ruddir.approvals.gate" as KindName,
	backup: "pi.backup.backup" as KindName,
	studio: "ruddir.studio.studio" as KindName,
} as const;

/** `rcarmo.subscriptions`' command: handled only while a session shows. */
export const OPEN_SUBSCRIPTIONS = "rcarmo.subscriptions.open-pane";

/** What the shown address lights up in the rail. */
export type Active =
	| { readonly kind: "home" | "inbox" | "mia" | "settings" | "none" }
	| { readonly kind: "app"; readonly app: string }
	| { readonly kind: "thing"; readonly thing: string };

export function activeOf(route: Route, root: WorkspaceId | undefined, mia: WorkspaceId | undefined): Active {
	if (route.kind === "unknown") return { kind: "none" };
	if (route.piece[0] === INBOX_PIECE[0]) return { kind: "inbox" };
	if (route.kind === "home") return route.app === undefined ? { kind: "home" } : { kind: "app", app: route.app.app };
	const { target, face } = route;
	if (target.kind === "thing") return { kind: "thing", thing: target.thing };
	if (target.kind !== "workspace") return { kind: "none" };
	if (face.kind === "settings") return { kind: target.workspace === root ? "settings" : "none" };
	return { kind: target.workspace === mia ? "mia" : "none" };
}

/** What the server is called: its host's short name, else (no Cockpit, or not read yet) the page's own address. */
export function serverName(hostname: string | undefined, address: string): string {
	return hostname === undefined || hostname === "" ? address : hostname.replace(/\.local$/u, "");
}
