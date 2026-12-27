// Every session's rendered UIs. It checks no caller: `RenderedUi` admits them (`server.ts`).

import {
	and,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	int,
	invalid,
	type JsonValue,
	json,
	method,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	type Schema,
	SessionId,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { Patches, Shown } from "./contract.ts";
import type { Surface } from "./core/model.ts";
import { type Patch, PatchError, patched } from "./core/pointer.ts";
import { TEXT_MAX } from "./core/read.ts";
import { genuiPlugin } from "./plugin.ts";

const Key = { session: SessionId, surface: str() };

export const UiStore = genuiPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		one: queries(Shown, { ofSurface: obj(Key) }),
		put: method(obj({ ...Key, content: unknown() as Schema<JsonValue> }), int()),
		/** All of `patches` or, when one can't be made, none. */
		patch: method(obj({ ...Key, patches: Patches }), int()),
		forget: method(obj({ session: SessionId })),
	},
});

const Uis = genuiPlugin.table("uis", {
	version: 1,
	columns: {
		session: SessionId,
		surface: str(),
		content: json(unknown() as Schema<JsonValue>, { version: 1 }),
		revision: int(),
		updatedAt: EpochMs,
	},
	key: ["session", "surface"],
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(UiStore, (_params, self) => {
		const uis = self.table(Uis);
		return {
			one: self.queries(
				uis,
				{ map: ({ content, revision }) => ({ surface: content, revision }), reads: ["content", "revision"] },
				{
					ofSurface: ({ session, surface }: { session: SessionId; surface: string }) =>
						query(Uis).where((row) => and(eq(row.session, session), eq(row.surface, surface))),
				},
			),
			put: ({ session, surface, content }, ctx) =>
				self.tx(async (tx) => {
					const before = await tx.get(uis, { session, surface });
					const revision = (before?.revision ?? 0) + 1;
					tx.put(uis, { session, surface, content, revision, updatedAt: epochNow() });
					return revision;
				}, ctx),
			patch: ({ session, surface, patches }, ctx) =>
				self.tx(async (tx) => {
					const before = await tx.get(uis, { session, surface });
					if (before === undefined) throw invalid("args", `genui: this session has no UI ${surface}`);
					const content = before.content as unknown as Surface;
					let data: Surface["data"];
					try {
						data = patched(content.data, patches as readonly Patch[]);
					} catch (error) {
						if (error instanceof PatchError) throw invalid("args", `genui: nothing changed. ${error.message}`);
						throw error;
					}
					const next = { ...content, data };
					if (JSON.stringify(next).length > TEXT_MAX)
						throw invalid("args", `genui: nothing changed. The UI would pass ${TEXT_MAX} characters`);
					const revision = before.revision + 1;
					tx.put(uis, { ...before, content: next as unknown as JsonValue, revision, updatedAt: epochNow() });
					return revision;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(uis, (row) => eq(row.session, session));
					return null;
				}, ctx),
		};
	});
}
