// Right-click a pane tab: copy its ID, path, link or title. The layout draws a tab's own menu (Close, Close others…)
// and has no place in it for more items, so this one takes the right click and hands it back for "Close options…".
// The page's DOM is read, never written.
//
// In the left sidebar, session rows expose the matching copy actions natively via `CodingRailActions` (right-click,
// ⋯, Shift+F10/ContextMenu, and phone ⋯ sheet) without replacing Pi Roam's own menu.

import { defineFacet, type ThingId, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	createPortal,
	DataObjectIcon,
	LinkIcon,
	Menu,
	pageHold,
	TitleIcon,
	usePopup,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, type RailAction, type RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { messages } from "./messages.ts";
import { type Copyable, copyables, isShared, thingOf } from "./target.ts";
import "./tab-copy.css";

type Point = { readonly x: number; readonly y: number };
type Opened = { readonly tab: HTMLElement; readonly at: Point; readonly items: readonly Copyable[] };
type Told = { readonly at: Point; readonly ok: boolean; readonly serial: number; readonly text?: string };
type ToldDetail = { readonly at: Point; readonly ok: boolean; readonly text?: string };

/** Asks ruddir-sites to publish a thing and copy its address (its `share.tsx` hears it and says how it went). */
const SHARE_EVENT = "ruddir-sites:share";
/** Shows the shared copy toast from sidebar `CodingRailActions` runs. */
const COPIED_EVENT = "ruddir-tab-copy:copied";

/** Last desktop right-click / pointer position, used to anchor the toast for native rail menu actions. */
let lastPoint: Point | undefined;

function isSessionRow(row: RailRow): row is RailRow & { readonly kind: "workspace" } {
	return row.kind === "workspace" && row.workspaceKind === SessionWorkspace.name;
}

function pointForSession(sessionId: string): Point {
	if (lastPoint !== undefined) return lastPoint;
	const row = document.querySelector<HTMLElement>(`[data-coding-row="${CSS.escape(sessionId)}"]`);
	if (row !== null) {
		const box = row.getBoundingClientRect();
		return { x: box.left + 12, y: box.bottom };
	}
	return { x: Math.round(window.innerWidth / 2), y: Math.round(window.innerHeight / 2) };
}

function copySessionValue(row: RailRow & { readonly kind: "workspace" }, label: string): Promise<void> {
	const items = copyables({
		pane: "transcript",
		title: row.name,
		session: row.workspace,
		focused: undefined,
		href: location.href,
	});
	const match = items.find((item) => item.label === label);
	if (match === undefined) return Promise.resolve();
	const at = pointForSession(row.workspace);
	return copied(match.value).then((ok) => {
		window.dispatchEvent(new CustomEvent<ToldDetail>(COPIED_EVENT, { detail: { at, ok } }));
	});
}

// Orders 70–73 place copy actions between Share (60) / Disable here (65) and Settings (90) in Pi Roam's row menu.
const SESSION_ACTIONS: readonly RailAction[] = [
	{
		id: "ruddir.tab-copy.session-id",
		title: messages.message("copySessionId"),
		order: 70,
		icon: DataObjectIcon,
		appliesTo: isSessionRow,
		run: (row) => (isSessionRow(row) ? copySessionValue(row, "Copy session ID") : Promise.resolve()),
	},
	{
		id: "ruddir.tab-copy.session-path",
		title: messages.message("copyPath"),
		order: 71,
		appliesTo: isSessionRow,
		run: (row) => (isSessionRow(row) ? copySessionValue(row, "Copy path") : Promise.resolve()),
	},
	{
		id: "ruddir.tab-copy.session-link",
		title: messages.message("copyLink"),
		order: 72,
		icon: LinkIcon,
		appliesTo: isSessionRow,
		run: (row) => (isSessionRow(row) ? copySessionValue(row, "Copy link") : Promise.resolve()),
	},
	{
		id: "ruddir.tab-copy.session-title",
		title: messages.message("copyTitle"),
		order: 73,
		icon: TitleIcon,
		appliesTo: (row) => isSessionRow(row) && row.name !== "",
		run: (row) => (isSessionRow(row) ? copySessionValue(row, "Copy title") : Promise.resolve()),
	},
];

export default defineFacet((_host, self) => {
	pageHold(self, TabCopy);
	self.contribute(Translations, messages.translations);
	self.contribute(CodingRailActions, SESSION_ACTIONS);
});

function TabCopy() {
	const popup = usePopup();
	const [opened, setOpened] = useState<Opened>();
	const [told, setTold] = useState<Told>();
	/** Events handed back to the tab's own menu, and the tab waiting for one until this menu is gone. */
	const native = useRef(new WeakSet<Event>());
	const handBack = useRef<Opened>(undefined);

	const onContextMenu = useEffectEvent((event: MouseEvent) => {
		if (event.clientX || event.clientY) lastPoint = { x: event.clientX, y: event.clientY };
		if (native.current.has(event) || !(event.target instanceof Element)) return;
		// A long press keeps the tab's own menu, which times it itself.
		if (event instanceof PointerEvent && event.pointerType === "touch") return;
		const tab = event.target.closest<HTMLElement>("[data-pane-tab]");
		if (tab === null) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		const box = tab.getBoundingClientRect();
		// The keyboard's menu key may name no point.
		const at = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : { x: box.left, y: box.bottom };
		handBack.current = undefined;
		setOpened({ tab, at, items: itemsOf(tab) });
		popup.onOpenChange(true);
	});
	const onCopied = useEffectEvent((event: Event) => {
		if (!(event instanceof CustomEvent)) return;
		const detail = event.detail as ToldDetail | undefined;
		if (detail === undefined) return;
		setTold((before) => ({ at: detail.at, ok: detail.ok, text: detail.text, serial: (before?.serial ?? 0) + 1 }));
	});
	useEffect(() => {
		const listener = (event: MouseEvent) => onContextMenu(event);
		const onPointerDown = (event: PointerEvent) => {
			if (event.clientX || event.clientY) lastPoint = { x: event.clientX, y: event.clientY };
		};
		const copiedListener = (event: Event) => onCopied(event);
		document.addEventListener("contextmenu", listener, true);
		document.addEventListener("pointerdown", onPointerDown, true);
		window.addEventListener(COPIED_EVENT, copiedListener);
		return () => {
			document.removeEventListener("contextmenu", listener, true);
			document.removeEventListener("pointerdown", onPointerDown, true);
			window.removeEventListener(COPIED_EVENT, copiedListener);
		};
	}, []);

	const { open, onOpenChange } = popup;
	useEffect(() => {
		if (!open) return undefined;
		const close = () => onOpenChange(false);
		// A wheel, not a scroll: a reply still being written scrolls its transcript by itself.
		window.addEventListener("wheel", close, { capture: true, passive: true });
		window.addEventListener("resize", close);
		window.addEventListener("blur", close);
		return () => {
			window.removeEventListener("wheel", close, true);
			window.removeEventListener("resize", close);
			window.removeEventListener("blur", close);
		};
	}, [open, onOpenChange]);

	useEffect(() => {
		if (told === undefined) return undefined;
		const timer = setTimeout(() => setTold(undefined), 1200);
		return () => clearTimeout(timer);
	}, [told]);

	async function copy(value: string, at: Point) {
		const ok = await copied(value);
		setTold((before) => ({ at, ok, serial: (before?.serial ?? 0) + 1 }));
	}

	function closed() {
		const back = handBack.current;
		handBack.current = undefined;
		if (back === undefined) return;
		// After the focus went back to the page, which would close the tab's menu again.
		requestAnimationFrame(() => {
			if (!back.tab.isConnected) return;
			const event = new MouseEvent("contextmenu", {
				bubbles: true,
				button: 2,
				cancelable: true,
				clientX: back.at.x,
				clientY: back.at.y,
				view: window,
			});
			native.current.add(event);
			back.tab.dispatchEvent(event);
		});
	}

	return (
		<>
			{opened && (
				<Menu.Root modal={false} onOpenChangeComplete={(now) => !now && closed()} popup={popup}>
					<Menu.Portal>
						<Menu.Positioner align="start" anchor={anchorAt(opened.at)} side="bottom" sideOffset={2}>
							<Menu.Popup aria-label="Copy from this tab" data-ruddir-tab-copy="">
								{opened.items.map(({ label, value }) => (
									<Menu.Item key={label} onClick={() => void copy(value, opened.at)} title={value}>
										<span data-label="">{label}</span>
										<span aria-hidden="true" data-value="">
											{value}
										</span>
									</Menu.Item>
								))}
								<Menu.Separator />
								<ShareItem at={opened.at} tab={opened.tab} tell={setTold} />
								<Menu.Item
									onClick={() => {
										handBack.current = opened;
									}}
								>
									Close options…
								</Menu.Item>
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			)}
			{told &&
				createPortal(
					<output
						data-failed={told.ok ? undefined : ""}
						data-ruddir-tab-copied=""
						key={told.serial}
						style={{ left: Math.min(told.at.x, window.innerWidth - 110), top: told.at.y + 12 }}
					>
						{told.text ?? (told.ok ? "✓ Copied" : "Couldn’t copy")}
					</output>,
					document.body,
				)}
		</>
	);
}

/** For a widget's or document's tab; dimmed while the tab's kind is asked, gone when it is another. */
function ShareItem({
	tab,
	at,
	tell,
}: {
	readonly tab: HTMLElement;
	readonly at: Point;
	readonly tell: (told: Told) => void;
}) {
	const what = thingOf({
		pane: tab.dataset.paneTab ?? "",
		session: tab.closest<HTMLElement>("[data-coding-session]")?.dataset.codingSession,
	});
	// Read back from what the coding app wrote: its pane's thing and its session's id.
	const names = useTargetNames(
		what === undefined ? {} : { things: [what.thing as ThingId], at: what.workspace as WorkspaceId },
	);
	if (what === undefined) return null;
	const kind = names.things.get(what.thing as ThingId)?.kind;
	if (kind === undefined ? !names.loading : !isShared(kind)) return null;
	return (
		<>
			<Menu.Item
				disabled={kind === undefined}
				onClick={() => {
					const event = new CustomEvent(SHARE_EVENT, { cancelable: true, detail: what });
					// Nobody took it: Sites is off.
					if (window.dispatchEvent(event)) tell({ at, ok: false, serial: Date.now(), text: "Sites is off" });
				}}
			>
				Share to Ruddir Sites
			</Menu.Item>
			<Menu.Separator />
		</>
	);
}

function itemsOf(tab: HTMLElement): readonly Copyable[] {
	const area = tab.closest<HTMLElement>("[data-coding-area]");
	return copyables({
		pane: tab.dataset.paneTab ?? "",
		title: tab.querySelector("[data-pane-title]")?.textContent?.trim() ?? "",
		session: tab.closest<HTMLElement>("[data-coding-session]")?.dataset.codingSession,
		focused: area?.dataset.codingArea,
		href: location.href,
	});
}

function anchorAt({ x, y }: Point) {
	return { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) };
}

/** Whether `text` is in the clipboard now. A page on plain http has no `navigator.clipboard`. */
async function copied(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		const field = document.createElement("textarea");
		field.value = text;
		field.style.cssText = "position:fixed;top:0;opacity:0";
		const focused = document.activeElement;
		document.body.append(field);
		field.select();
		const ok = document.execCommand("copy");
		field.remove();
		if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
		return ok;
	}
}
