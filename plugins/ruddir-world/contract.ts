import {
	arr,
	editor,
	type IdOf,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { worldPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const WorldView = worldPlugin.view("brain");

export const WorldCategory = oneOf("project", "decision", "preference", "system", "person");
export type WorldCategoryValue = Static<typeof WorldCategory>;

export const WorldBucket = oneOf("durable", "review", "ephemeral");
export type WorldBucketValue = Static<typeof WorldBucket>;

export const WorldEntry = obj({
	id: str({ min: 1, max: 80 }),
	category: WorldCategory,
	bucket: opt(WorldBucket),
	triageReason: opt(str({ max: 200 })),
	title: str({ min: 1, max: 160 }),
	summary: str({ min: 1, max: 1200 }),
	tags: arr(str({ max: 40 })),
	source: str({ max: 80 }),
	createdAt: str(),
	updatedAt: str(),
});

export type WorldEntryValue = Static<typeof WorldEntry>;

export const WorldKind = worldPlugin.thing("brain", {
	version: 1,
	make: { atLeast: editor },
	state: {
		entries: arr(WorldEntry),
	},
	methods: {
		addEntry: method(
			obj({
				category: WorldCategory,
				bucket: opt(WorldBucket),
				triageReason: opt(str({ max: 200 })),
				title: str({ min: 1, max: 160 }),
				summary: str({ min: 1, max: 1200 }),
				tags: opt(arr(str({ max: 40 }))),
				source: opt(str({ max: 80 })),
			}),
			WorldEntry,
		),
		triageEntry: method(
			obj({
				id: str({ min: 1, max: 80 }),
				bucket: WorldBucket,
				reason: opt(str({ max: 200 })),
			}),
			WorldEntry,
		),
		deleteEntry: method(obj({ id: str({ min: 1, max: 80 }) }), nul()),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["entries"], atLeast: viewer },
		write: { label: messages.message("tickWrite"), gives: ["read", "addEntry", "triageEntry", "deleteEntry"], atLeast: participant },
	},
	seed: { name: "Memory & World", input: {} },
});

export type WorldId = IdOf<typeof WorldKind>;
export const WorldId = str<WorldId>();
