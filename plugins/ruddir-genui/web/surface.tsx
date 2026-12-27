// One surface in place: the data it shows with the reader's own changes over it, and where a press goes.

import { Skeleton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RenderedUi } from "../contract.ts";
import type { JsonObject, Surface } from "../core/model.ts";
import type { Patch } from "../core/pointer.ts";
import { messages } from "../messages.ts";
import { actText } from "./act.ts";
import type { Send } from "./conversation.ts";
import { DRAWN } from "./drawn.ts";
import { type Edits, edited, loadEdits, patchesOf, saveEdits, sharedAs, withEdits } from "./edits.ts";
import { submits } from "./inputs.tsx";
import styles from "./ui.module.css";
import { type Field, mapOf, Part, type Press, type Ui, UiContext } from "./ui.tsx";

type SurfaceProps = {
	readonly surface: Surface;
	/** Names what the reader did, on this device; `undefined`: not kept. */
	readonly place: string | undefined;
	readonly send: Send | undefined;
	/** Gives the reader's changes to everyone looking at the same UI; whether they arrived. */
	readonly share?: ((patches: Patch[]) => Promise<boolean>) | undefined;
};

const SHARE_MS = 400;

export function SurfaceView({ surface, place, send, share }: SurfaceProps) {
	const [edits, setEdits] = useState<Edits>(() => loadEdits(place));
	// The conversation, and with it the place, may be known only a moment later.
	const [loaded, setLoaded] = useState(place);
	if (loaded !== place) {
		setLoaded(place);
		setEdits({ ...loadEdits(place), ...edits });
	}
	const base: JsonObject = surface.data;
	const data = useMemo(() => withEdits(base, edits), [base, edits]);
	const byId = useMemo(() => mapOf(surface), [surface]);
	const [fields] = useState(() => new Map<string, Field>());
	const touched = useRef(false);

	const change = useCallback<Ui["change"]>(
		(changes) => {
			touched.current = true;
			setEdits((now) => edited(now, base, changes));
		},
		[base],
	);
	useEffect(() => {
		if (!touched.current) return;
		const timer = setTimeout(() => {
			saveEdits(place, edits);
			if (share === undefined) return;
			touched.current = false;
			const patches = patchesOf(edits, base);
			if (patches.length === 0) return;
			// From here on the shared value may come back at any time, and is the reader's own.
			setEdits((now) => sharedAs(now, patches));
			void share(patches);
		}, SHARE_MS);
		return () => clearTimeout(timer);
	}, [edits, place, base, share]);

	const ui: Ui = {
		drawn: DRAWN,
		byId,
		data,
		sendData: surface.sendData === true,
		change,
		fields,
		hasSubmit: surface.components.some(submits),
		press: send === undefined ? undefined : ({ name, payload, said }: Press) => send(actText(name, payload, said)),
	};
	return (
		<UiContext value={ui}>
			<div className={styles.surface} data-genui-surface="">
				{surface.title !== undefined && <h2 className={styles.h2}>{surface.title}</h2>}
				<Part id="root" scope="" />
			</div>
		</UiContext>
	);
}

const READ = ["shown"] as const;

/** A UI kept on the server (`render_ui`): it follows every change, on every screen. */
export function RenderedSurface({
	session,
	id,
	place,
	send,
}: {
	readonly session: SessionId;
	readonly id: string;
	readonly place: string | undefined;
	readonly send: Send | undefined;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(RenderedUi, { session, surface: id }, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const act = held?.can.act;
	const share = useMemo(
		() =>
			act === undefined
				? undefined
				: async (patches: Patch[]) => (await overlap((ctx) => act.fill({ patches }, ctx))).kind === "done",
		[act, overlap],
	);
	const shown = held?.data.shown;
	if (shown)
		return (
			<SurfaceView
				place={place === undefined ? undefined : `${place}/${id}`}
				send={send}
				share={share}
				surface={shown.surface as unknown as Surface}
			/>
		);
	if (held !== undefined || hold.kind === "unavailable") return <p className={styles.hint}>{t("gone")}</p>;
	return <Waiting />;
}

export function Waiting() {
	const { t } = useMessages(messages);
	return (
		<output aria-label={t("drawing")} className={styles.waiting}>
			<Skeleton className={styles.waitingTitle} />
			<Skeleton className={styles.waitingBody} />
		</output>
	);
}
