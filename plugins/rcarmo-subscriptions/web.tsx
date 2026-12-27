// Web facet for `rcarmo.subscriptions`: the owner-only Usage & Plans dashboard, as the session's side pane and as the
// "Your preferences" section the rail's rings open where no session shows (the phone), and the commands to both.

import {
	defineFacet,
	type SessionId,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	MyPreferences,
	readPreferenceValue,
} from "@earendil-works/pi-roam/v1/preferences";
import {
	CheckRow,
	type Command,
	command,
	DockToRightIcon,
	ErrorLine,
	pageHold,
	RowList,
	useAction,
	useCommand,
	useEvents,
	useHeld,
	useMe,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute } from "@earendil-works/pi-roam/v1/web/chrome";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { openModalRoute } from "@earendil-works/pi-roam/v1/web/kit";
import {
	preferenceSection,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import {
	SessionParts,
	type SideCommandsProps,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { RailPanelPreference, SubscriptionsPaneClose } from "./contract.ts";
import { SubscriptionsPane } from "./contract.web.ts";
import { Dashboard } from "./dashboard.tsx";
import { SubscriptionsIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { subscriptionsPlugin } from "./plugin.ts";

export const OpenSubscriptionsPaneCommand: Command = {
	id: subscriptionsPlugin.id("open-pane"),
	title: messages.message("commandOpenPane"),
	icon: SubscriptionsIcon,
};

export const ToggleSidebarSubscriptionsCommand: Command = {
	id: subscriptionsPlugin.id("toggle-sidebar"),
	title: messages.message("commandToggleSidebar"),
	icon: DockToRightIcon,
};

export const OpenSubscriptionsSettingsCommand: Command = {
	id: subscriptionsPlugin.id("open-settings"),
	title: messages.message("commandOpenSettings"),
	icon: SubscriptionsIcon,
};

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, PageCommands);
	command(self, OpenSubscriptionsPaneCommand);
	command(self, ToggleSidebarSubscriptionsCommand);
	command(self, OpenSubscriptionsSettingsCommand);

	self.contribute(SessionParts, [
		sidePart({
			token: SubscriptionsPane,
			title: messages.message("title"),
			icon: SubscriptionsIcon,
			component: () => <Dashboard place="pane" />,
			tabName: PaneCloseWatcher,
			route: {
				parse: () => ({ value: undefined, inner: [] }),
				format: () => [],
			},
			keepMounted: true,
			commands: PaneCommand,
		}),
	]);

	preferenceSection(self, {
		name: "subscriptions",
		title: messages.message("title"),
		icon: SubscriptionsIcon,
		component: PreferenceSection,
	});
});

function useIsOwner(): boolean {
	const me = useMe();
	return me?.kind === "person" && me.owner;
}

const CURRENT = ["current"] as const;

function PageCommands() {
	const owner = useIsOwner();
	const hold = useHeld(
		MyPreferences,
		owner ? { key: RailPanelPreference.name } : undefined,
		CURRENT,
	);
	const [, setShown] = usePreference(RailPanelPreference);
	const action = useAction();
	// Until the stored value is here, a toggle would guess.
	const shown =
		hold.kind === "ready"
			? readPreferenceValue(RailPanelPreference, hold.held.data.current)
			: undefined;
	useCommand(
		ToggleSidebarSubscriptionsCommand,
		owner && shown !== undefined
			? () => void action.run((ctx) => setShown(!shown, ctx))
			: undefined,
	);
	useCommand(
		OpenSubscriptionsSettingsCommand,
		owner ? () => openModalRoute(MeModalRoute, ["subscriptions"]) : undefined,
	);
	return null;
}

function PreferenceSection() {
	const { t } = useMessages(messages);
	const [shown, setShown] = usePreference(RailPanelPreference);
	const action = useAction();
	return (
		<div data-subscriptions-settings="">
			<Dashboard place="section" />
			<RowList>
				<CheckRow
					checked={shown}
					data={{ "data-subscriptions-rail-checkbox": "" }}
					description={t("railShowDescription")}
					disabled={action.pending}
					label={t("railShowLabel")}
					onChange={(next) => void action.run((ctx) => setShown(next, ctx))}
				/>
			</RowList>
			<ErrorLine text={action.error} />
		</div>
	);
}

function PaneCommand({ open }: SideCommandsProps<undefined>) {
	useCommand(
		OpenSubscriptionsPaneCommand,
		useIsOwner() ? () => open() : undefined,
	);
	return null;
}

const CLOSE_READ = [] as const;

/** The tab's name reporter is mounted for background tabs too, where the pane itself need not be. */
function PaneCloseWatcher({ session }: { readonly session: SessionId }) {
	const tabs = useSessionTabs();
	const hold = useHeld(
		SubscriptionsPaneClose,
		tabs ? { session } : undefined,
		CLOSE_READ,
	);
	const read = hold.kind === "ready" ? hold.held.can.read : undefined;
	useEvents(read?.requested, () => {
		if (!tabs) return;
		const prefix = `side:${SubscriptionsPane.part}`;
		const ids = tabs.views
			.filter(
				({ pane, closable }) =>
					closable && (pane === prefix || pane.startsWith(`${prefix}/`)),
			)
			.map((view) => view.pane);
		if (ids.length > 0) tabs.close(ids);
	});
	return null;
}
