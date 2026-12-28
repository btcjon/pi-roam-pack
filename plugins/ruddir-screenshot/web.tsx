// Composer integration for `ruddir.screenshot`:
// - Renders a tiny frameless `• Zight` inline toggle on the composer footer row (persisted in localStorage, default On).
// - When On, tab is visible, and a new screenshot seq arrives: converts base64 -> File and calls composer.attach([file]).
// - NEVER calls composer.submit().

import { Composer } from "@earendil-works/elanor-react";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useRef, useState } from "react";
import { StagedFeed, type StagedScreenshot } from "./contract.ts";
import { base64ToFile, shouldStageScreenshot } from "./helpers.ts";
import { screenshotPlugin } from "./plugin.ts";

const ENABLED_STORAGE_KEY = "ruddir.zight.enabled";
const LAST_SEQ_STORAGE_KEY = "ruddir.zight.lastSeq";
const STAGED_READ = ["latest"] as const;

const CLAIMED_SEQS = new Set<number>();

function readEnabled(): boolean {
	try {
		const raw = localStorage.getItem(ENABLED_STORAGE_KEY);
		if (raw === "false" || raw === "0") return false;
		return true;
	} catch {
		return true;
	}
}

function writeEnabled(enabled: boolean): void {
	try {
		localStorage.setItem(ENABLED_STORAGE_KEY, enabled ? "true" : "false");
	} catch {
		// Ignore storage errors (private mode / quota).
	}
}

function readLastSeq(): number {
	try {
		const raw = localStorage.getItem(LAST_SEQ_STORAGE_KEY);
		if (raw === null) return 0;
		const parsed = Number(raw);
		return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
	} catch {
		return 0;
	}
}

function writeLastSeq(seq: number): void {
	try {
		const current = readLastSeq();
		if (seq > current) {
			localStorage.setItem(LAST_SEQ_STORAGE_KEY, String(seq));
		}
	} catch {
		// Ignore storage errors.
	}
}

function isTabVisible(): boolean {
	return typeof document === "undefined" || document.visibilityState === "visible";
}

export default defineFacet((_host, self) => {
	composerPart(self, {
		slot: "footer",
		part: screenshotPlugin.id("zight-toggle"),
		component: ZightPart,
	});
});

function ZightPart({ where }: ComposerButtonProps) {
	const { session, conversation } = where;
	if (session === undefined || conversation === undefined) return null;
	return <ZightInner key={`${session}/${conversation}`} />;
}

function ZightInner() {
	const composer = Composer.useActions();
	const feed = useHeld(StagedFeed, {}, STAGED_READ);
	const latest: StagedScreenshot | null = feed.kind === "ready" ? feed.held.data.latest : null;

	const [enabled, setEnabled] = useState<boolean>(() => readEnabled());
	const [visible, setVisible] = useState<boolean>(() => isTabVisible());
	const latestRef = useRef<StagedScreenshot | null>(latest);
	latestRef.current = latest;

	useEffect(() => {
		const onVisibility = () => setVisible(isTabVisible());
		document.addEventListener("visibilitychange", onVisibility);
		return () => document.removeEventListener("visibilitychange", onVisibility);
	}, []);

	const toggle = useCallback(() => {
		setEnabled((prev) => {
			const next = !prev;
			writeEnabled(next);
			if (next && latestRef.current !== null) {
				// Avoid dumping an older screenshot that arrived while Zight staging was turned off.
				CLAIMED_SEQS.add(latestRef.current.seq);
				writeLastSeq(latestRef.current.seq);
			}
			return next;
		});
	}, []);

	useEffect(() => {
		if (latest === null) return;
		const lastClaimedSeq = readLastSeq();
		if (
			!shouldStageScreenshot({
				enabled,
				visible,
				packet: latest,
				lastClaimedSeq,
				claimedInMemory: CLAIMED_SEQS,
				now: Date.now(),
			})
		) {
			return;
		}

		// Claim before scheduling the attach so remounts or quick session switches never duplicate.
		CLAIMED_SEQS.add(latest.seq);
		writeLastSeq(latest.seq);
		const packet = latest;

		// Run after the composer's own effects restore its stored draft.
		const timer = setTimeout(() => {
			try {
				const file = base64ToFile(packet.name, packet.mime, packet.base64);
				composer.attach([file]);
			} catch {
				// Invalid base64 or detached composer — never auto-submit or throw into React.
			}
		});

		return () => clearTimeout(timer);
	}, [composer, enabled, latest, visible]);

	return (
		<button
			aria-pressed={enabled}
			data-zight-toggle=""
			onClick={toggle}
			style={{
				display: "inline-flex",
				alignItems: "center",
				alignSelf: "center",
				gap: 4,
				height: 24,
				margin: 0,
				padding: "0 4px",
				border: "none",
				borderRadius: 4,
				background: "transparent",
				color: enabled ? "inherit" : "var(--semantic-color-text-secondary, rgba(148, 163, 184, 0.72))",
				fontSize: 11.5,
				fontWeight: 500,
				lineHeight: "24px",
				letterSpacing: "0.01em",
				verticalAlign: "middle",
				cursor: "pointer",
				userSelect: "none",
				whiteSpace: "nowrap",
			}}
			title={
				enabled
					? "Zight screenshot staging is On (⇧⌘5 attaches without sending). Click to turn Off."
					: "Zight screenshot staging is Off. Click to turn On."
			}
			type="button"
		>
			<span
				aria-hidden="true"
				style={{
					width: 5,
					height: 5,
					borderRadius: 999,
					flexShrink: 0,
					background: enabled ? "rgb(16, 185, 129)" : "rgb(100, 116, 139)",
				}}
			/>
			Zight
		</button>
	);
}
