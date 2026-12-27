// The Live Voice thing: the one seeded in Pi, whose Settings say how a call is made. Kept out of `contract.ts`, which
// plain Node tests import without Pi Roam.

import { admin, bool, editor, type IdOf, method, nul, obj, oneOf, opt, str, viewer } from "@earendil-works/pi-roam/v1";
import { MODEL_MAX, MODEL_PATTERN, VOICE_NAMES, VOICE_PROVIDER_CHOICES } from "./contract.ts";
import { messages } from "./messages.ts";
import { voicePlugin } from "./plugin.ts";

// Above `voicePlugin.thing`, which reads them as this file loads.
const Provider = oneOf(...VOICE_PROVIDER_CHOICES);
const Voice = oneOf(...VOICE_NAMES);
const Model = str({ min: 1, max: MODEL_MAX, pattern: MODEL_PATTERN });

/** How calls are made (`VoiceSettings`). */
export const VoiceSettingsSchema = obj({ provider: Provider, voice: Voice, model: Model, includeContext: bool() });

export const VoiceKind = voicePlugin.thing("live", {
	version: 1,
	seed: { name: "Live Voice", input: {} },
	input: obj({}),
	state: { settings: VoiceSettingsSchema },
	methods: {
		/** Changes the settings it names, the others kept; the next call uses them. */
		set: method(
			obj({ provider: opt(Provider), voice: opt(Voice), model: opt(Model), includeContext: opt(bool()) }),
			nul(),
		),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["settings"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "set"],
			atLeast: { people: editor, agents: admin },
		},
	},
});

export type VoiceId = IdOf<typeof VoiceKind>;
