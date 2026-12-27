// The far-left icon rail: a page hold, so it stays for the page's life outside every view, and `rail.css` moves the page
// over while it is there. On a phone, whose sidebar is a drawer, the same items are a strip at the top of the drawer's
// list: a section of the coding rail, drawing nothing on a desktop. The owner's alone.

import "./rail.css";
import { Tooltip } from "@earendil-works/elanor-react";
import {
	defineFacet,
	idOf,
	type KindName,
	PI_WORKSPACE,
	RequestInbox,
	Translations,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ControlPlugins } from "@earendil-works/pi-roam/v1/control";
import {
	AppsIcon,
	AutoAwesomeIcon,
	CalendarMonthIcon,
	ChatBubbleIcon,
	CheckIcon,
	CloudIcon,
	ConfirmSheet,
	homePath,
	ImageIcon,
	InboxIcon,
	LinkIcon,
	MemoryIcon,
	Menu,
	MoreHorizIcon,
	PageConnection,
	PiMark,
	PolicyIcon,
	pageHold,
	RestartAltIcon,
	SettingsIcon,
	ShapesIcon,
	TaskAltIcon,
	useAction,
	useHeld,
	useLinkHref,
	useLinks,
	useMe,
	useMessages,
	useNarrowViewport,
	usePublicHref,
	useRegistry,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute, PluginsApp } from "@earendil-works/pi-roam/v1/web/chrome";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { CommandMenu, commandsAt, openModalRoute, runCommand, useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import { type ReactElement, type ReactNode, useEffect, useState } from "react";
// A copy, as every import is: an edit of the cockpit's contract rebuilds the rail with it.
import { type CockpitId, CockpitKind } from "../ruddir-cockpit/contract.ts";
import { messages } from "./messages.ts";
import { railPlugin } from "./plugin.ts";
import { usePolled } from "./polled.ts";
import {
	accountOf,
	captionsOf,
	type Dial,
	dialsOf,
	levelOf,
	paceOf,
	QUOTAS,
	remainingOf,
	timeUntil,
	usedLevelOf,
	wholePercent,
	windowName,
	windowsOf,
} from "./quota.ts";
import { type SubscriptionAccount, Subscriptions } from "./quota-contract.ts";
import { activeOf, INBOX_PIECE, KINDS, miaOf, OPEN_SUBSCRIPTIONS, serverName, THING_SEGMENT } from "./targets.ts";

const INFO = ["info"] as const;
const CHILDREN = ["children"] as const;
const REVISION = ["revision"] as const;
const CONTROL_READ = ["supervised", "policy"] as const;
const NO_READ = [] as const;
const FROM_HERE = { from: "here" } as const;
const QUOTA_EVERY_MS = 60_000;
const SYSTEM_EVERY_MS = 30_000;

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, RuddirRail);
	// Above Pinned (10) and Places (50).
	self.contribute(CodingRailSections, [
		{ slot: "body", part: railPlugin.id("dock"), order: 5, component: RuddirDock },
	]);
});

function RuddirRail() {
	const root = useOwnersRoot(!useNarrowViewport());
	return root === undefined ? null : <Rail dock={false} root={root} />;
}

/** The phone drawer's strip; an empty section takes no room in the desktop's sidebar. */
function RuddirDock() {
	const root = useOwnersRoot(useNarrowViewport());
	return root === undefined ? null : <Rail dock root={root} />;
}

/** Root for the Pi's owner while `shown`, else `undefined`. */
function useOwnersRoot(shown: boolean): WorkspaceId | undefined {
	const me = useMe();
	const on = shown && me?.kind === "person" && me.owner;
	const hold = useWorkspace(on ? PI_WORKSPACE : undefined, INFO);
	return on && hold.kind === "ready" ? hold.held.data.info.workspace : undefined;
}

/** Mia's session; `undefined` until Root's sessions are read, or without one of that name. */
function useMia(root: WorkspaceId): WorkspaceId | undefined {
	const hold = useWorkspace(root, CHILDREN);
	return hold.kind === "ready" ? miaOf(hold.held.data.children.rows) : undefined;
}

/** The icon rail, or (`dock`) its links and rings as the phone drawer's strip, whose foot has the rest. */
function Rail({ root, dock }: { readonly root: WorkspaceId; readonly dock: boolean }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const linkHref = useLinkHref();
	const mia = useMia(root);
	const active = activeOf(useRoute(), root, mia);
	const listed = useThings(root, FROM_HERE);
	const waiting = useInboxCount();
	const rows = listed.kind === "ready" ? listed.rows : [];

	/** The first thing of `kind` at Root as a link, `undefined` without one. */
	const thingOf = (kind: KindName) => {
		const row = rows.find((each) => each.kind === kind);
		if (row === undefined) return undefined;
		return {
			href: links.href({ kind: "thing", workspace: root, thing: row.thing }, { kind: "app", app: CodingApp }),
			current: active.kind === "thing" && active.thing === row.thing,
		};
	};
	const primary = [
		{ name: "work", icon: <TaskAltIcon />, to: thingOf(KINDS.work) },
		{ name: "cockpit", icon: <AppsIcon />, to: thingOf(KINDS.cockpit) },
		{ name: "routines", icon: <CalendarMonthIcon />, to: thingOf(KINDS.routines) },
		{ name: "world", icon: <AutoAwesomeIcon />, to: thingOf(KINDS.world) },
	] as const;
	const feed = thingOf(KINDS.inbox);
	const gate = thingOf(KINDS.gate);
	const studio = thingOf(KINDS.studio);
	const cockpit = rows.find((row) => row.kind === KINDS.cockpit);
	const cockpitId = cockpit && idOf(CockpitKind, cockpit);
	const system = useHostStats(root, cockpitId);
	/** The address of the Settings of the first thing of `kind` at Root, `undefined` without one. */
	const settingsOf = (kind: KindName) => {
		const row = rows.find((each) => each.kind === kind);
		return row && links.href({ kind: "thing", workspace: root, thing: row.thing }, { kind: "settings" });
	};

	return (
		<nav
			aria-label={t("rail")}
			className={dock ? "ruddir-rail-dock" : "ruddir-rail"}
			data-ruddir-rail={dock ? undefined : ""}
			data-ruddir-rail-dock={dock ? "" : undefined}
		>
			<div className="ruddir-rail-group ruddir-rail-primary">
				<RailLink
					current={active.kind === "mia"}
					href={links.href({ kind: "workspace", workspace: mia ?? root }, { kind: "app", app: CodingApp })}
					label={t("mia")}
					name="mia"
				>
					<ChatBubbleIcon />
				</RailLink>
				{primary.map(({ name, icon, to }) =>
					to === undefined ? null : (
						<RailLink current={to.current} href={to.href} key={name} label={name === "work" && waiting > 0 ? t("inboxCount", waiting) : t(name)} name={name}>
							{icon}
							{name === "work" && waiting > 0 ? (
								<span aria-hidden="true" className="ruddir-rail-badge">
									{waiting > 99 ? t("badgeOverflow") : waiting}
								</span>
							) : null}
						</RailLink>
					),
				)}
				{gate === undefined && studio === undefined ? null : (
					<Menu.Root>
						<Menu.Trigger
							aria-label={t("more")}
							className="ruddir-rail-button"
							data-ruddir-rail-item="more"
							title={t("more")}
						>
							<MoreHorizIcon />
						</Menu.Trigger>
						<Menu.Portal>
							<Menu.Positioner align={dock ? "end" : "start"} side={dock ? "bottom" : "inline-end"} sideOffset={6}>
								<Menu.Popup>
									{gate === undefined ? null : (
										<Menu.LinkItem closeOnClick href={gate.href} icon={<PolicyIcon />}>
											{t("gate")}
										</Menu.LinkItem>
									)}
									{studio === undefined ? null : (
										<Menu.LinkItem closeOnClick href={studio.href} icon={<ImageIcon />}>
											{t("studio")}
										</Menu.LinkItem>
									)}
								</Menu.Popup>
							</Menu.Positioner>
						</Menu.Portal>
					</Menu.Root>
				)}
			</div>
			<div className="ruddir-rail-group">
				<QuotaRings dock={dock} />
				{cockpitId === undefined ? null : <SystemRing dock={dock} root={root} stats={system} thing={cockpitId} />}
			</div>
			{dock ? null : (
				<>
					<span aria-hidden="true" className="ruddir-rail-divider" />
					<div className="ruddir-rail-group">
						<RailLink
							current={active.kind === "app" && active.app === PluginsApp}
							href={linkHref(homePath([], PluginsApp))}
							label={t("plugins")}
							name="plugins"
						>
							<ShapesIcon />
						</RailLink>
						<RailLink
							current={active.kind === "settings"}
							href={links.href({ kind: "workspace", workspace: root }, { kind: "settings" })}
							label={t("settings")}
							name="settings"
						>
							<SettingsIcon />
						</RailLink>
					</div>
					<span aria-hidden="true" className="ruddir-rail-divider" />
					<ServerSwitcher
						backup={settingsOf(KINDS.backup)}
						hostname={system.value?.hostname}
						settings={links.href({ kind: "workspace", workspace: root }, { kind: "settings" })}
					/>
				</>
			)}
		</nav>
	);
}

/** How many requests wait in the Inbox: read again at each change of its revision and after a reconnect. */
function useInboxCount(): number {
	const hold = useHeld(RequestInbox, {}, REVISION);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const connection = useRegistry(PageConnection);
	const connected = connection === undefined || connection === "connected";
	const { overlap } = useAction(held);
	const [count, setCount] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `revision` is what tells the count changed
	useEffect(() => {
		if (held === undefined || !connected) return;
		let current = true;
		void overlap((ctx) => held.plain.count({}, ctx)).then((reply) => {
			if (current && reply.kind === "done") setCount(reply.value);
		});
		return () => {
			current = false;
		};
	}, [held, revision, connected, overlap]);
	return count;
}

/** The rail's messages in the reader's language. */
const useWords = () => useMessages(messages).t;
type Translate = ReturnType<typeof useWords>;

/** The subscriptions' rings; none while `rcarmo.subscriptions` is off. */
function QuotaRings({ dock }: { readonly dock: boolean }) {
	const t = useWords();
	const hold = useHeld(Subscriptions, {}, NO_READ);
	const client = hold.kind === "ready" ? hold.held.plain : undefined;
	const { value, failed } = usePolled(client && ((ctx) => client.list({}, ctx)), QUOTA_EVERY_MS);
	const openUsage = useOpenUsage(dock);
	if (hold.kind === "unavailable" || hold.kind === "failed") return null;
	return QUOTAS.map(({ name, providers, mark }) => {
		const account = value && accountOf(value.accounts, providers);
		const lines =
			value === undefined
				? [t(failed ? "unavailable" : "checking")]
				: account === undefined
					? [t("notConnected")]
					: quotaLines(account, t);
		const windows = account?.usage?.windows ?? [];
		const captions = captionsOf(windows).map(({ window, percent }) =>
			window === undefined ? t("left", percent) : t("caption", window, percent),
		);
		const stale = failed || account?.stale === true;
		return (
			<Ring
				captions={dock ? captions : undefined}
				dials={dialsOf(windows, Date.now())}
				icon={<ProviderMark kind={account?.thingKind ?? mark} name={t(name)} size="11px" />}
				key={name}
				label={t(name)}
				lines={stale && value !== undefined ? [...lines, t("stale")] : lines}
				name={name}
				onPress={openUsage}
				stale={stale}
			/>
		);
	});
}

function quotaLines(account: SubscriptionAccount, t: Translate): string[] {
	const { usage, error } = account;
	const now = Date.now();
	const lines = windowsOf(usage?.windows ?? []).map((w) => {
		const pace = paceOf(w, now);
		const reset = timeUntil(w.resetsAt, now);
		return [
			t("quotaWindow", windowName(w), wholePercent(remainingOf(w))),
			pace && t("timeLeft", wholePercent(pace.timeRemaining)),
			pace && t(pace.surplus ? "surplus" : "deficit", pace.delta),
			reset && t("resetsIn", reset),
		]
			.filter((part) => part !== undefined)
			.join(" · ");
	});
	if (lines.length === 0) lines.push(t("noQuota"));
	if (usage?.balance !== undefined) lines.push(t("balance", money(usage.balance.currency, usage.balance.available)));
	if (error !== null) lines.push(error);
	return lines;
}

function money(currency: string, amount: number): string {
	try {
		return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
	} catch {
		// Not a currency code Intl knows: a provider's own unit.
		return `${amount.toFixed(2)} ${currency}`;
	}
}

/**
 * Opens the Subscriptions pane through its plugin's own command, handled while a session shows; anywhere else there is no
 * pane to open, so its section of the person's settings. From the phone's drawer always that section: its address closes
 * the drawer, which a pane already open under it would not.
 */
function useOpenUsage(dock: boolean): () => void {
	const menu = useRegistry(CommandMenu);
	return () => {
		// From the main area, not from the rail's button, which the press focused.
		const open = dock ? undefined : commandsAt(null).find((each) => each.command === OPEN_SUBSCRIPTIONS);
		if (open === undefined) openModalRoute(MeModalRoute, ["subscriptions"]);
		else runCommand(open.command, () => open.handler.run(undefined), menu);
	};
}

/** The host's numbers and name, read from the cockpit while there is one. */
function useHostStats(root: WorkspaceId, thing: CockpitId | undefined) {
	const hold = useThing(CockpitKind, root, thing, NO_READ);
	const read = hold.kind === "ready" ? hold.held.can.read : undefined;
	return usePolled(read && ((ctx) => read.hostStats({}, ctx)), SYSTEM_EVERY_MS);
}

/** The host's RAM (outside) and disk (inside) as a ring; a press opens the cockpit, beside the chat where a session shows. */
function SystemRing({
	dock,
	root,
	thing,
	stats: { value: host, failed },
}: {
	readonly dock: boolean;
	readonly root: WorkspaceId;
	readonly thing: CockpitId;
	readonly stats: ReturnType<typeof useHostStats>;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const lines =
		host === undefined
			? [t(failed ? "unavailable" : "checking")]
			: [
					t("ram", host.memUsedPct, host.freeMemGb),
					t("disk", host.diskUsedPct, host.diskFreeGb),
					t("load", host.load1, host.uptimeLabel),
				];
	const open = () => {
		const session = document.querySelector<HTMLElement>("[data-coding-session]")?.dataset.codingSession;
		if (session === undefined)
			links.open({ kind: "thing", workspace: root, thing }, { kind: "app", app: CodingApp });
		else
			links.open(
				{ kind: "workspace", workspace: session as WorkspaceId },
				{ kind: "app", app: CodingApp, piece: [THING_SEGMENT, thing] },
			);
	};
	const captions =
		host === undefined
			? []
			: [
					t("caption", t("ramName"), wholePercent(host.memUsedPct)),
					t("caption", t("diskName"), wholePercent(host.diskUsedPct)),
				];
	return (
		<Ring
			captions={dock ? captions : undefined}
			dials={
				host === undefined
					? []
					: [
							{ percent: host.memUsedPct, level: usedLevelOf(host.memUsedPct) },
							{ percent: host.diskUsedPct, level: usedLevelOf(host.diskUsedPct) },
						]
			}
			icon={<MemoryIcon />}
			label={t("system")}
			lines={failed && host !== undefined ? [...lines, t("stale")] : lines}
			name="system"
			onPress={open}
			stale={failed}
		/>
	);
}

/** A dial's radii, outer and inner, in the 30px ring. */
const RADII = [13.75, 10.25] as const;
/** How far a pace tick reaches to either side of its circle's middle. */
const TICK_REACH = 1.65;

/**
 * A 30px ring of one or two dials, the outer one first; dashed where there is nothing to measure. With `captions`, its
 * numbers stand beside it (a phone shows no tooltip), a dash for none.
 */
function Ring({
	name,
	label,
	lines,
	dials,
	stale,
	icon,
	captions,
	onPress,
}: {
	readonly name: string;
	readonly label: string;
	readonly lines: readonly string[];
	readonly dials: readonly Dial[];
	readonly stale: boolean;
	readonly icon: ReactNode;
	readonly captions: readonly string[] | undefined;
	readonly onPress: () => void;
}) {
	return (
		<Tip text={[label, ...lines].join("\n")}>
			<button
				aria-label={[label, ...lines].join(". ")}
				className="ruddir-rail-button"
				data-ruddir-rail-item={name}
				onClick={onPress}
				type="button"
			>
				<span className="ruddir-rail-ring" data-stale={stale ? "" : undefined}>
					<svg aria-hidden="true" className="ruddir-rail-ring-dial" viewBox="0 0 30 30">
						{dials.length === 0 ? (
							<circle className="ruddir-rail-ring-track" cx="15" cy="15" data-dashed="" pathLength="100" r={RADII[0]} />
						) : (
							RADII.map((radius, at) => {
								const dial = dials[at];
								return dial === undefined ? null : <DialCircle dial={dial} key={radius} radius={radius} />;
							})
						)}
					</svg>
					<span className="ruddir-rail-ring-icon">{icon}</span>
				</span>
				{captions === undefined ? null : (
					<span className="ruddir-rail-captions">
						{(captions.length === 0 ? ["–"] : captions).map((caption) => (
							<span key={caption}>{caption}</span>
						))}
					</span>
				)}
			</button>
		</Tip>
	);
}

/** One circle: its track, what is remaining (or used for System), and a tick where an even pace would be by now. */
function DialCircle({ dial: { percent, level, pace }, radius }: { readonly dial: Dial; readonly radius: number }) {
	const tick = { x1: 15 + radius - TICK_REACH, x2: 15 + radius + TICK_REACH, y1: 15, y2: 15 };
	return (
		<g data-level={level ?? levelOf(percent)}>
			<circle className="ruddir-rail-ring-track" cx="15" cy="15" r={radius} />
			{percent === 0 ? null : (
				<circle
					className="ruddir-rail-ring-arc"
					cx="15"
					cy="15"
					pathLength="100"
					r={radius}
					strokeDasharray={`${percent} 100`}
				/>
			)}
			{pace === undefined ? null : (
				<g data-pace={pace.surplus ? "surplus" : "deficit"} transform={`rotate(${pace.timeRemaining * 3.6} 15 15)`}>
					<line className="ruddir-rail-ring-tick-gap" {...tick} />
					<line className="ruddir-rail-ring-tick" {...tick} />
				</g>
			)}
		</g>
	);
}

function RailLink({
	name,
	href,
	label,
	current,
	children,
}: {
	readonly name: string;
	readonly href: string;
	readonly label: string;
	readonly current: boolean;
	readonly children: ReactNode;
}) {
	return (
		<Tip text={label}>
			<a
				aria-current={current ? "page" : undefined}
				aria-label={label}
				className="ruddir-rail-button"
				data-ruddir-rail-item={name}
				draggable={false}
				href={href}
			>
				{children}
			</a>
		</Tip>
	);
}

/** `children`, one element, with a tooltip beside the rail. */
function Tip({ text, children }: { readonly text: string; readonly children: ReactElement }) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger render={children} />
			<Tooltip.Portal>
				<Tooltip.Positioner side="inline-end">
					<Tooltip.Popup className="ruddir-rail-tip">{text}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

/**
 * The server switcher at the rail's foot: the Pi mark with a dot for the page's connection, and a menu of this server.
 * It lists this server alone: only the desktop app knows the person's other ones, and it tells the page none of them.
 */
function ServerSwitcher({
	hostname,
	settings,
	backup,
}: {
	readonly hostname: string | undefined;
	readonly settings: string;
	readonly backup: string | undefined;
}) {
	const { t } = useMessages(messages);
	const linkHref = useLinkHref();
	const publicHref = usePublicHref();
	const copying = useAction();
	const connection = useRegistry(PageConnection);
	const connected = connection === undefined || connection === "connected";
	const control = useHeld(ControlPlugins, {}, CONTROL_READ);
	const held = control.kind === "ready" ? control.held : undefined;
	// As the Plugins page offers it: a supervisor starts the server again, and the next start would not refuse.
	const restart =
		held?.data.supervised === true && held.data.policy.change.kind !== "invalid" ? held.plain.restart : undefined;
	const [asked, setAsked] = useState(false);
	const name = serverName(hostname, location.hostname);
	const label = t(connected ? "serverOnline" : "serverOffline", name);
	return (
		<>
			<Menu.Root>
				<Menu.Trigger
					aria-label={label}
					className="ruddir-rail-button ruddir-rail-server"
					data-ruddir-rail-item="server"
					title={label}
				>
					<PiMark size={18} />
					<span aria-hidden="true" className="ruddir-rail-server-dot" data-connected={connected ? "" : undefined} />
				</Menu.Trigger>
				<Menu.Portal>
					<Menu.Positioner align="end" side="inline-end" sideOffset={8}>
						<Menu.Popup className="ruddir-rail-server-menu">
							<Menu.Group>
								<Menu.GroupLabel>{t("servers")}</Menu.GroupLabel>
								<Menu.LinkItem
									aria-current="true"
									closeOnClick
									endAdornment={<CheckIcon />}
									href={linkHref(homePath([]))}
									icon={<PiMark size={16} />}
								>
									{name}
								</Menu.LinkItem>
								<Menu.Item
									disabled={publicHref === undefined}
									icon={<LinkIcon />}
									onClick={() => {
										if (publicHref === undefined) return;
										const url = publicHref(linkHref(homePath([])));
										void copying.run(() => navigator.clipboard.writeText(url));
									}}
								>
									{t("copyUrl")}
								</Menu.Item>
							</Menu.Group>
							<Menu.Separator />
							<Menu.LinkItem closeOnClick href={settings} icon={<SettingsIcon />}>
								{t("serverSettings")}
							</Menu.LinkItem>
							<Menu.LinkItem closeOnClick href={linkHref(homePath([], PluginsApp))} icon={<ShapesIcon />}>
								{t("plugins")}
							</Menu.LinkItem>
							{backup === undefined ? null : (
								<Menu.LinkItem closeOnClick href={backup} icon={<CloudIcon />}>
									{t("backup")}
								</Menu.LinkItem>
							)}
							{restart === undefined ? null : (
								<>
									<Menu.Separator />
									<Menu.Item icon={<RestartAltIcon />} onClick={() => setAsked(true)}>
										{t("restart")}
									</Menu.Item>
								</>
							)}
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
			{asked && restart !== undefined ? (
				<ConfirmSheet
					act={t("restartAct")}
					danger={false}
					data={{ "data-ruddir-rail-restart": "" }}
					onClose={() => setAsked(false)}
					onConfirm={(ctx) => restart({}, ctx)}
					text={t("restartWhat")}
					title={t("restartAsk", name)}
				/>
			) : null}
		</>
	);
}
