// The conversation a UI shows in, as the person reading holds it: where a press goes.

import { type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useMemo } from "react";

/** Sends `text` as the person; whether it went. */
export type Send = (text: string) => Promise<boolean>;

const NO_READ = [] as const;

/** `conversation` of `session` (none named: its main one); `send` is `undefined` for a reader who may not. */
export function useConversation(session: SessionId, conversation: ConversationKey | undefined) {
	const main = useMainConversation(session);
	const shown = conversation ?? (main.kind === "ready" ? main.main : undefined);
	const feed = useHeld(AgentConversation, shown === undefined ? undefined : { session, conversation: shown }, NO_READ);
	const held = feed.kind === "ready" ? feed.held : undefined;
	const may = held?.can.send;
	const { overlap } = useAction(held);
	const send = useMemo<Send | undefined>(
		() =>
			may === undefined
				? undefined
				: async (text) => {
						// Named once per press, so a call the link repeats is one message.
						const message = { parts: [text], whenBusy: "steer" as const, requestId: uuidv7() };
						return (await overlap((ctx) => may.submit(message, ctx))).kind === "done";
					},
		[may, overlap],
	);
	return { key: shown === undefined ? undefined : `${session}/${shown}`, send };
}
