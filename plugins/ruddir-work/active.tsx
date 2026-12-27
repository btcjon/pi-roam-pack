// The Brain's Active: only the nodes something happens in, the busiest and the newest first. A press on one opens it
// with its four gates, as in All.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { type ActiveNode, ago, need, plain, withoutAddresses } from "./model.ts";
import { Name } from "./nav.tsx";
import { Badges } from "./thread.tsx";
import styles from "./workspace.module.css";

export type Scope = "all" | "active";

/** All of the Brain, or only what is active. */
export function ScopeSwitch({ scope, setScope }: { readonly scope: Scope; readonly setScope: (scope: Scope) => void }) {
	const { t } = useMessages(messages);
	return (
		// biome-ignore lint/a11y/useSemanticElements: a fieldset can't be laid out as a row
		<div aria-label={t("scope")} className={styles.tabs} role="group">
			{(["all", "active"] as const).map((each) => (
				<button aria-pressed={scope === each} data-ruddir-scope={each} key={each} onClick={() => setScope(each)} type="button">
					{t(each === "all" ? "scopeAll" : "scopeActive")}
				</button>
			))}
		</div>
	);
}

export function Active({ nodes, lit, pulseUnknown, onOpen }: { readonly nodes: readonly ActiveNode[]; readonly lit: string | undefined; readonly pulseUnknown: boolean; readonly onOpen: (slug: string) => void }) {
	const { t, locale } = useMessages(messages);
	const now = Date.now();
	return (
		<div className={styles.active} data-ruddir-active="">
			{pulseUnknown ? <p className={styles.dim}>{t("pulseUnknown")}</p> : null}
			{nodes.length === 0 ? <p className={styles.dim}>{t("noneActive")}</p> : null}
			<ul>
				{nodes.map(({ star, at }) => {
					const { project } = star;
					const asks = withoutAddresses(need(project));
					const next = project.private ? "" : asks || withoutAddresses(plain(project.nextStep));
					return (
						<li key={project.slug}>
							<button data-active-node={project.slug} data-copy-node={project.slug} data-lit={lit === project.slug ? "" : undefined} data-working={star.working > 0 ? "" : undefined} onClick={() => onOpen(project.slug)} type="button">
								<span className={styles.activeTop}>
									<b>
										<Name of={project} />
									</b>
									{project.private || at === "" ? null : <time dateTime={at}>{ago(at, now, locale)}</time>}
								</span>
								<Badges mode star={star} />
								{next === "" ? null : (
									<span className={styles.activeNext} data-need={asks === "" ? undefined : ""}>
										{next}
									</span>
								)}
							</button>
						</li>
					);
				})}
			</ul>
		</div>
	);
}
