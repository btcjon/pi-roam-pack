import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	AutoAwesomeIcon,
	CloseIcon,
	DeleteIcon,
	ErrorLine,
	type ThingViewProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type ButtonHTMLAttributes, type FormEvent, type InputHTMLAttributes, type ReactNode, useState } from "react";
import { type WorldBucketValue, type WorldCategoryValue, WorldKind, WorldView } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./world.module.css";

const WORLD_READ = ["entries"] as const;

const CATEGORIES: readonly { id: WorldCategoryValue | "all"; label: string }[] = [
	{ id: "all", label: "All" },
	{ id: "project", label: "Projects" },
	{ id: "decision", label: "Decisions" },
	{ id: "preference", label: "Preferences" },
	{ id: "system", label: "Systems" },
	{ id: "person", label: "People" },
];

const BUCKETS: readonly { id: WorldBucketValue | "all"; label: string }[] = [
	{ id: "all", label: "All buckets" },
	{ id: "durable", label: "Durable" },
	{ id: "review", label: "Review" },
	{ id: "ephemeral", label: "Ephemeral" },
];

const BUCKET_TONE: Record<WorldBucketValue, "positive" | "warning" | undefined> = {
	durable: "positive",
	review: "warning",
	ephemeral: undefined,
};

const CAT_TONE: Record<WorldCategoryValue, "accent" | "positive" | "warning" | undefined> = {
	project: "accent",
	decision: "positive",
	preference: "warning",
	system: undefined,
	person: "accent",
};

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
	readonly tone?: "accent" | "soft" | "ghost" | "danger";
	readonly icon?: ReactNode;
	readonly pending?: boolean;
};

function Btn({ tone = "ghost", icon, pending = false, disabled, children, ...rest }: BtnProps) {
	return (
		<button
			type="button"
			{...rest}
			aria-busy={pending || undefined}
			className={styles.btn}
			data-tone={tone}
			disabled={disabled || pending}
		>
			{icon}
			{children}
		</button>
	);
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
	readonly onValueChange: (value: string) => void;
};

function Field({ onValueChange, ...rest }: FieldProps) {
	return (
		<input
			aria-label={rest.placeholder}
			autoComplete="off"
			type="text"
			{...rest}
			className={styles.field}
			onChange={(e) => onValueChange(e.target.value)}
		/>
	);
}

function WorldScreen({ held }: ThingViewProps<typeof WorldKind, typeof WORLD_READ>) {
	const { t } = useMessages(messages);
	const write = held.can.write;
	const action = useAction(held);
	const [cat, setCat] = useState<WorldCategoryValue | "all">("all");
	const [bucketFilter, setBucketFilter] = useState<WorldBucketValue | "all">("all");
	const [query, setQuery] = useState("");
	const [showNew, setShowNew] = useState(false);
	const [newCat, setNewCat] = useState<WorldCategoryValue>("decision");
	const [newBucket, setNewBucket] = useState<WorldBucketValue>("durable");
	const [title, setTitle] = useState("");
	const [summary, setSummary] = useState("");
	const [tags, setTags] = useState("");

	const all = held.data.entries;
	const q = query.trim().toLowerCase();
	const visible = all.filter((e) => {
		const effectiveBucket: WorldBucketValue = e.bucket ?? "durable";
		if (cat !== "all" && e.category !== cat) return false;
		if (bucketFilter !== "all" && effectiveBucket !== bucketFilter) return false;
		if (!q) return true;
		return (
			e.title.toLowerCase().includes(q) ||
			e.summary.toLowerCase().includes(q) ||
			e.tags.some((tg) => tg.includes(q)) ||
			(e.triageReason ?? "").toLowerCase().includes(q)
		);
	});

	const handleAdd = (e: FormEvent) => {
		e.preventDefault();
		if (!write || !title.trim() || !summary.trim()) return;
		const parsedTags = tags
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		void action.run(async (ctx) => {
			await write.addEntry({ category: newCat, bucket: newBucket, title, summary, tags: parsedTags, source: "manual" }, ctx);
			setTitle("");
			setSummary("");
			setTags("");
			setShowNew(false);
		});
	};

	return (
		<div className={styles.root}>
			<header className={styles.header}>
				<div className={styles.titleGroup}>
					<h2 className={styles.title}>{t("viewTitle")}</h2>
					<span className={styles.countBadge}>{all.length} facts</span>
				</div>
				{write ? (
					<Btn
						aria-expanded={showNew}
						icon={showNew ? <CloseIcon /> : <AddIcon />}
						onClick={() => setShowNew((v) => !v)}
						tone="soft"
					>
						{t("newEntry")}
					</Btn>
				) : null}
			</header>

			<Field onValueChange={setQuery} placeholder="Search projects, decisions, preferences, tags…" value={query} />
			<div className={styles.filters}>
				<div aria-label="Category" className={styles.tabs} role="group">
					{CATEGORIES.map((o) => (
						<button
							aria-pressed={cat === o.id}
							className={styles.tab}
							key={o.id}
							onClick={() => setCat(o.id)}
							type="button"
						>
							{o.label}
						</button>
					))}
				</div>
				<div aria-label="Bucket" className={styles.tabs} role="group">
					{BUCKETS.map((o) => (
						<button
							aria-pressed={bucketFilter === o.id}
							className={styles.tab}
							key={o.id}
							onClick={() => setBucketFilter(o.id)}
							type="button"
						>
							{o.label}
						</button>
					))}
				</div>
			</div>

			<ErrorLine text={action.error} />

			{showNew && write ? (
				<form className={styles.panel} onSubmit={handleAdd}>
					<h3 className={styles.panelTitle}>Pin durable fact to Memory & World (never secrets)</h3>
					<div className={styles.formRow}>
						<div aria-label="Category" className={styles.pills} role="group">
							{(["project", "decision", "preference", "system", "person"] as const).map((c) => (
								<Btn aria-pressed={newCat === c} key={c} onClick={() => setNewCat(c)}>
									{c}
								</Btn>
							))}
						</div>
						<div aria-label="Bucket" className={styles.pills} role="group">
							{(["durable", "review", "ephemeral"] as const).map((b) => (
								<Btn aria-pressed={newBucket === b} key={b} onClick={() => setNewBucket(b)}>
									{b}
								</Btn>
							))}
						</div>
					</div>
					<Field onValueChange={setTitle} placeholder="Short clear title…" value={title} />
					<textarea
						aria-label="Durable fact, decision, or reason"
						className={styles.field}
						onChange={(e) => setSummary(e.target.value)}
						placeholder="Durable fact, decision, or reason…"
						rows={3}
						value={summary}
					/>
					<Field onValueChange={setTags} placeholder="Tags (comma-separated, e.g. primary-host, routing)" value={tags} />
					<div className={styles.formActions}>
						<Btn onClick={() => setShowNew(false)}>Cancel</Btn>
						<Btn disabled={!title.trim() || !summary.trim()} pending={action.pending} tone="accent" type="submit">
							Save fact
						</Btn>
					</div>
				</form>
			) : null}

			{visible.length === 0 ? (
				<div className={styles.empty}>No matching World Context entries.</div>
			) : (
				<div className={styles.list}>
					{visible.map((e) => {
						const bucket: WorldBucketValue = e.bucket ?? "durable";
						return (
							<article className={styles.row} key={e.id}>
								<div className={styles.rowHead}>
									<h3 className={styles.rowTitle}>{e.title}</h3>
									<span className={styles.id}>{e.id}</span>
								</div>
								<p className={styles.summary}>{e.summary}</p>
								{e.triageReason ? <p className={styles.reason}>Triage reason: {e.triageReason}</p> : null}
								<div className={styles.meta}>
									<span className={styles.tag} data-tone={CAT_TONE[e.category]}>
										{e.category}
									</span>
									<span className={styles.tag} data-tone={BUCKET_TONE[bucket]}>
										{bucket}
									</span>
									{e.tags.map((tg) => (
										<span className={styles.hashtag} key={tg}>
											#{tg}
										</span>
									))}
								</div>
								{write ? (
									<div className={styles.rowActions}>
										{(["durable", "review", "ephemeral"] as const).map((b) => (
											<Btn
												aria-pressed={bucket === b}
												disabled={bucket === b}
												key={b}
												onClick={() =>
													void action.run((ctx) =>
														write.triageEntry({ id: e.id, bucket: b, reason: `Set to ${b} in UI` }, ctx),
													)
												}
											>
												{b}
											</Btn>
										))}
										<div className={styles.spacer} />
										<Btn
											icon={<DeleteIcon />}
											onClick={() => void action.run((ctx) => write.deleteEntry({ id: e.id }, ctx))}
											tone="danger"
										>
											Remove
										</Btn>
									</div>
								) : null}
							</article>
						);
					})}
				</div>
			)}
		</div>
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, WorldKind, {
		title: messages.message("kindTitle"),
		icon: AutoAwesomeIcon,
		views: [
			{
				id: WorldView,
				title: messages.message("viewTitle"),
				area: "main",
				component: WorldScreen,
				read: WORLD_READ,
			},
		],
	});
	self.contribute(Translations, messages.translations);
});
