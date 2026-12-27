// Page-slot outbox bridge between the Aside Browser panel and the chat composer.
// Works on desktop and on phones where the chat composer is unmounted while the browser pane is open.

import { Composer } from "@earendil-works/elanor-react";
import { plugin as webPlugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import type { OutboxFeedback, OutboxPacket, PacketFile } from "./contract.ts";
import { countComposerChips, decideSendAction } from "./helpers.ts";

const browserWeb = webPlugin("ruddir.browser");

/** Pending message + files waiting to be handed into a conversation's composer. In memory only. */
export const Outbox = browserWeb.pageSlot<OutboxPacket | undefined>("outbox", { initial: undefined });

/** Result reported back to the browser panel after `DeliverPart` processes an outbox packet. */
export const OutboxStatus = browserWeb.pageSlot<OutboxFeedback | undefined>("outbox-status", { initial: undefined });

const CLAIMED = new Set<string>();
const CHIP_POLL_MS = 250;
const CHIP_TIMEOUT_MS = 10_000;

function packetFileToFile(item: PacketFile): File {
	const raw = atob(item.base64);
	const bytes = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
	return new File([bytes], item.name, { type: item.mime });
}

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

export function DeliverPart({ where }: ComposerButtonProps) {
	const { session, conversation } = where;
	if (session === undefined || conversation === undefined) return null;
	return <DeliverInner conversation={conversation} key={`${session}/${conversation}`} session={session} />;
}

function DeliverInner({ session, conversation }: { readonly session: string; readonly conversation: string }) {
	const key = `${session}/${conversation}`;
	const composer = Composer.useActions();
	const [packet, setPacket] = usePageSlot(Outbox, key);
	const [, setStatus] = usePageSlot(OutboxStatus, key);

	useEffect(() => {
		if (packet === undefined) return;
		if (CLAIMED.has(packet.id)) {
			setPacket(undefined);
			return;
		}
		// Claim and clear before the first insert so a remount can never send twice.
		CLAIMED.add(packet.id);
		const current = packet;
		setPacket(undefined);

		let cancelled = false;
		// Run after the composer's own effects restore its stored draft.
		const timer = setTimeout(() => {
			void (async () => {
				const initialValue = composer.getValue();
				const action = decideSendAction(initialValue);
				const chipsBefore = countComposerChips(initialValue);

				if (current.text.trim() !== "") {
					composer.insert(current.text, { at: "end", startLine: true });
				}
				const files = current.files.map(packetFileToFile);
				if (files.length > 0) {
					composer.attach(files);
					const deadline = Date.now() + CHIP_TIMEOUT_MS;
					let added = countComposerChips(composer.getValue()) - chipsBefore;
					while (added < files.length && Date.now() < deadline && !cancelled) {
						await wait(CHIP_POLL_MS);
						if (cancelled) return;
						added = countComposerChips(composer.getValue()) - chipsBefore;
						// Re-try attach once per second if the attach part was still loading.
						if (added === 0 && (deadline - Date.now()) % 1000 < CHIP_POLL_MS) {
							composer.attach(files);
						}
					}
					if (added < files.length) {
						setStatus({
							id: current.id,
							status: "failed",
							error: "The pictures couldn't be attached.",
						});
						return;
					}
				}

				if (action === "send") {
					composer.submit();
					setStatus({ id: current.id, status: "sent" });
				} else {
					setStatus({ id: current.id, status: "staged" });
				}
			})();
		});

		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [composer, packet, setPacket, setStatus]);

	return null;
}
