// Draws the blocks of the answers on the page, for the page's life: a portal into the place of each block `Fences`
// found. A drawing that throws gives its block back.

import { BACKGROUND_CONTEXT, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { Component, memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ImageAccess } from "../contract.ts";
import { messages } from "../messages.ts";
import { useConversation } from "./conversation.ts";
import { Fences, type ShownFence } from "./fences.ts";
import { RenderedSurface, SurfaceView, Waiting } from "./surface.tsx";
import { SignedMediaContext } from "./ui.tsx";
import styles from "./ui.module.css";

const REFRESH_MIN_MS = 60_000;

export function FencesHold() {
	const [fences] = useState(() => new Fences());
	useEffect(() => fences.start(document.body), [fences]);
	const shown = useSyncExternalStore(fences.subscribe, fences.shown);
	const access = useHeld(ImageAccess, {});
	const useAccess = access.kind === "ready" ? access.held.can.use : undefined;
	const [mediaUrl, setMediaUrl] = useState<string | undefined>();
	const askedAt = useRef(0);
	const ask = useCallback(
		(again: boolean) => {
			if (useAccess === undefined) return;
			if (again && Date.now() - askedAt.current < REFRESH_MIN_MS) return;
			askedAt.current = Date.now();
			useAccess.media({ again }, BACKGROUND_CONTEXT).then(
				({ url }) => setMediaUrl(url),
				() => {
					// Leave unsigned; fallback link/text will show if a local image cannot load.
				},
			);
		},
		[useAccess],
	);
	useEffect(() => ask(false), [ask]);
	const refresh = useCallback(() => ask(true), [ask]);
	const signedMedia = useMemo(() => ({ url: mediaUrl, refresh }), [mediaUrl, refresh]);
	return shown.map((fence) =>
		createPortal(
			<Guard key={fence.drawn.kind} onFailed={(error) => fences.failed(fence.id, error)}>
				<SignedMediaContext value={signedMedia}>
					<Place fence={fence} />
				</SignedMediaContext>
			</Guard>,
			fence.element,
			fence.id,
		),
	);
}

const Place = memo(function Place({ fence }: { readonly fence: ShownFence }) {
	const { t } = useMessages(messages);
	const { drawn, place, key } = fence;
	if (drawn.kind === "waiting") return <Waiting />;
	if (drawn.kind === "code")
		return (
			<p className={styles.hint} data-genui-why="">
				{t("notDrawn")} {drawn.why}
			</p>
		);
	if (place.session !== undefined)
		return (
			<InSession
				conversation={place.conversation as ConversationKey | undefined}
				drawn={drawn}
				fence={key}
				session={place.session as SessionId}
			/>
		);
	// A transcript shown outside its session has nobody to send to: it only shows.
	return drawn.kind === "drawn" ? (
		<SurfaceView place={undefined} send={undefined} surface={drawn.surface} />
	) : (
		<p className={styles.hint}>{t("gone")}</p>
	);
});

type InSessionProps = {
	readonly session: SessionId;
	readonly conversation: ConversationKey | undefined;
	readonly drawn: Extract<ShownFence["drawn"], { kind: "drawn" | "rendered" }>;
	readonly fence: string;
};

function InSession({ session, conversation, drawn, fence }: InSessionProps) {
	const { key, send } = useConversation(session, conversation);
	const place = key === undefined ? undefined : `${key}/${fence}`;
	return drawn.kind === "drawn" ? (
		<SurfaceView place={place} send={send} surface={drawn.surface} />
	) : (
		<RenderedSurface id={drawn.surface} place={place} send={send} session={session} />
	);
}

/** Keeps what one block's drawing throws to that block. */
class Guard extends Component<
	{ readonly children: ReactNode; readonly onFailed: (error: unknown) => void },
	{ readonly failed: boolean }
> {
	override state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	override componentDidCatch(error: unknown): void {
		this.props.onFailed(error);
	}

	override render(): ReactNode {
		return this.state.failed ? null : this.props.children;
	}
}
