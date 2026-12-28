// "+ Import": a page by its address (live or as an editable copy) or a local HTML or SVG file.

import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import type { Access } from "@earendil-works/pi-roam/v1/web";
import { type FormEvent, useEffect, useRef, useState } from "react";
import styles from "./canvas.module.css";
import { type CanvasService, classifyImportInput, type ImportUrlMode, VIEWPORT_PRESETS, type ViewportPresetId, withScheme } from "./contract.ts";

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** `onImported` gets the new artboard's id, after the canvas shows it. */
export function ImportPopover(props: {
	api: Access<typeof CanvasService, "use"> | undefined;
	onImported(answer: unknown): Promise<void>;
	onClose(): void;
}) {
	const { api, onImported, onClose } = props;
	const [value, setValue] = useState("");
	const [title, setTitle] = useState("");
	const [mode, setMode] = useState<ImportUrlMode>("live");
	const [presetId, setPresetId] = useState<ViewportPresetId>("desktop");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const form = useRef<HTMLFormElement | null>(null);
	const kind = classifyImportInput(value);

	useEffect(() => {
		const onPress = (e: PointerEvent) => {
			// The anchor around the form holds the button that toggles it.
			if (e.target instanceof Node && !form.current?.parentElement?.contains(e.target)) onClose();
		};
		window.addEventListener("pointerdown", onPress, true);
		return () => window.removeEventListener("pointerdown", onPress, true);
	}, [onClose]);

	const submit = async (e: FormEvent) => {
		e.preventDefault();
		if (busy) return;
		const typed = value.trim();
		if (typed === "") return setError("Enter a web address or the path of an .html, .htm or .svg file.");
		if (api === undefined) return setError("Blood Canvas isn't connected yet. Try again in a moment.");
		setBusy(true);
		setError(null);
		try {
			const { width, height } = VIEWPORT_PRESETS.find((preset) => preset.id === presetId) ?? VIEWPORT_PRESETS[0];
			const common = { title: title.trim() || undefined, width, height, actor: "human" };
			if (kind === "url") {
				const url = withScheme(typed);
				const parsed = URL.canParse(url) ? new URL(url) : undefined;
				if (mode === "live" && location.protocol === "https:" && parsed?.protocol === "http:" && !LOCAL_HOST.test(parsed.hostname)) {
					throw new Error("Pi is open over https, so the browser blocks a live http page. Use https, or an editable snapshot.");
				}
				await onImported(await api.importUrl({ ...common, url, mode }, BACKGROUND_CONTEXT));
			} else {
				await onImported(await api.importFile({ ...common, path: typed }, BACKGROUND_CONTEXT));
			}
			onClose();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
			setBusy(false);
		}
	};

	return (
		<form
			ref={form}
			className={styles.popover}
			aria-label="Import"
			onSubmit={(e) => void submit(e)}
			onKeyDown={(e) => {
				if (e.key !== "Escape") return;
				e.stopPropagation();
				onClose();
			}}
		>
			<div className={styles.popoverHead}>
				<span className={styles.popoverTitle}>Import a page</span>
				<span className={styles.kindBadge}>{kind === "url" ? "URL" : "Local file"}</span>
			</div>
			<input
				type="text"
				className={styles.field}
				placeholder="example.com or /path/to/page.html"
				value={value}
				onChange={(e) => {
					setValue(e.target.value);
					setError(null);
				}}
				disabled={busy}
				aria-label="Web address or path of a local HTML file"
				autoCapitalize="off"
				autoCorrect="off"
				spellCheck={false}
				autoFocus
			/>
			<input
				type="text"
				className={styles.field}
				placeholder="Title (optional)"
				value={title}
				onChange={(e) => setTitle(e.target.value)}
				disabled={busy}
				aria-label="Artboard title"
			/>
			{kind === "url" && (
				<div className={styles.segments} role="group" aria-label="Import as">
					<button type="button" className={styles.segment} aria-pressed={mode === "live"} onClick={() => setMode("live")} disabled={busy}>
						Live 60fps Frame
					</button>
					<button
						type="button"
						className={styles.segment}
						aria-pressed={mode === "snapshot"}
						onClick={() => setMode("snapshot")}
						disabled={busy}
					>
						Editable HTML Snapshot
					</button>
				</div>
			)}
			<div className={styles.presets} role="group" aria-label="Viewport">
				{VIEWPORT_PRESETS.map((preset) => (
					<button
						key={preset.id}
						type="button"
						className={styles.preset}
						aria-pressed={presetId === preset.id}
						onClick={() => setPresetId(preset.id)}
						disabled={busy}
					>
						{preset.label}
						<span className={styles.presetDims}>{preset.dims}</span>
					</button>
				))}
			</div>
			{error && (
				<div className={styles.formError} role="alert">
					{error}
				</div>
			)}
			<div className={styles.formActions}>
				<button type="button" className={styles.btn} onClick={onClose} disabled={busy}>
					Cancel
				</button>
				<button type="submit" className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy}>
					{busy ? "Importing…" : "Import"}
				</button>
			</div>
		</form>
	);
}
