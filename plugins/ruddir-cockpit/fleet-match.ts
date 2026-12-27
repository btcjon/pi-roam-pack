export interface FleetBlueprintEntry {
	readonly key: string;
	readonly name: string;
	readonly kind: "session" | "place";
	readonly isPrivate: boolean;
}

export interface FleetMemberRecord {
	readonly key: string;
	readonly name: string;
	readonly kind: "session" | "place";
	readonly isPrivate: boolean;
	readonly workspaceId: string;
	readonly createdAt: string;
}

export interface RootWorkspaceChild {
	readonly workspace: string;
	readonly name: string;
	readonly kind: string;
	readonly archived?: boolean;
}

export interface FleetKindNames {
	readonly session: string;
	readonly place: string;
}

export type FleetResolution<T extends FleetBlueprintEntry = FleetBlueprintEntry> =
	| { readonly action: "reuse-stored"; readonly blueprint: T; readonly member: FleetMemberRecord }
	| { readonly action: "reuse-existing"; readonly blueprint: T; readonly workspaceId: string }
	| { readonly action: "create"; readonly blueprint: T };

export function normalizeFleetName(name: string): string {
	return name.trim().toLowerCase();
}

/**
 * Resolves each blueprint entry against:
 * 1. Live (non-archived) members already recorded in `fleetState`, then
 * 2. Live (non-archived) existing children of Root (`pi`) matched by normalized name + workspace kind,
 * falling back to `create` only when no matching non-archived workspace exists.
 */
export function planFleetBootstrap<T extends FleetBlueprintEntry>(input: {
	readonly blueprint: readonly T[];
	readonly stored: readonly FleetMemberRecord[];
	readonly liveWorkspaceIds: ReadonlySet<string>;
	readonly rootChildren: readonly RootWorkspaceChild[];
	readonly kindNames: FleetKindNames;
}): readonly FleetResolution<T>[] {
	const storedByKey = new Map<string, FleetMemberRecord>();
	for (const m of input.stored) {
		if (input.liveWorkspaceIds.has(m.workspaceId)) {
			storedByKey.set(m.key, m);
		}
	}

	// Reserve live stored workspace IDs first so root-child fallback never steals another entry's workspace.
	const claimedIds = new Set<string>();
	const validStoredByKey = new Map<string, FleetMemberRecord>();
	for (const bp of input.blueprint) {
		const m = storedByKey.get(bp.key);
		if (m && m.kind === bp.kind && !claimedIds.has(m.workspaceId)) {
			validStoredByKey.set(bp.key, m);
			claimedIds.add(m.workspaceId);
		}
	}

	const resolutions: FleetResolution<T>[] = [];
	for (const bp of input.blueprint) {
		const liveStored = validStoredByKey.get(bp.key);
		if (liveStored) {
			resolutions.push({ action: "reuse-stored", blueprint: bp, member: liveStored });
			continue;
		}

		const expectedKind = bp.kind === "session" ? input.kindNames.session : input.kindNames.place;
		const targetName = normalizeFleetName(bp.name);
		const existingChild = input.rootChildren.find(
			(child) =>
				child.archived !== true &&
				input.liveWorkspaceIds.has(child.workspace) &&
				!claimedIds.has(child.workspace) &&
				child.kind === expectedKind &&
				normalizeFleetName(child.name) === targetName,
		);

		if (existingChild) {
			claimedIds.add(existingChild.workspace);
			resolutions.push({ action: "reuse-existing", blueprint: bp, workspaceId: existingChild.workspace });
			continue;
		}

		resolutions.push({ action: "create", blueprint: bp });
	}

	return resolutions;
}

export async function reconcileFleet<T extends FleetBlueprintEntry>(input: {
	readonly blueprint: readonly T[];
	readonly stored: readonly FleetMemberRecord[];
	readonly liveWorkspaceIds: ReadonlySet<string>;
	readonly rootChildren: readonly RootWorkspaceChild[];
	readonly kindNames: FleetKindNames;
	readonly now?: () => string;
	readonly createWorkspace: (bp: T) => Promise<string>;
}): Promise<{
	readonly fleet: FleetMemberRecord[];
	readonly createdCount: number;
	readonly reusedStoredCount: number;
	readonly reusedExistingCount: number;
}> {
	const now = input.now ?? (() => new Date().toISOString());
	const plan = planFleetBootstrap(input);
	const fleet: FleetMemberRecord[] = [];
	let createdCount = 0;
	let reusedStoredCount = 0;
	let reusedExistingCount = 0;

	for (const step of plan) {
		if (step.action === "reuse-stored") {
			fleet.push(step.member);
			reusedStoredCount++;
			continue;
		}
		if (step.action === "reuse-existing") {
			fleet.push({
				key: step.blueprint.key,
				name: step.blueprint.name,
				kind: step.blueprint.kind,
				isPrivate: step.blueprint.isPrivate,
				workspaceId: step.workspaceId,
				createdAt: now(),
			});
			reusedExistingCount++;
			continue;
		}
		const workspaceId = await input.createWorkspace(step.blueprint);
		fleet.push({
			key: step.blueprint.key,
			name: step.blueprint.name,
			kind: step.blueprint.kind,
			isPrivate: step.blueprint.isPrivate,
			workspaceId,
			createdAt: now(),
		});
		createdCount++;
	}

	return { fleet, createdCount, reusedStoredCount, reusedExistingCount };
}
