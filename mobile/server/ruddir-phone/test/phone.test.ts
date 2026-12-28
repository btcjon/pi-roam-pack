// The way of a question to a phone and back, on a real server with real agents' cards. The model is a script.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { until } from "@earendil-works/pi-roam/v1";
import { PhoneStore } from "../store.ts";
import { ask, Phone, type Pi, rule2, signed, startPi } from "./stand.ts";

let pi: Pi;
before(async () => {
	pi = await startPi();
});
after(() => pi?.stop());

/** A new phone with a sign-in of its own. */
async function connected() {
	const { signIn, token } = await pi.signIn();
	const phone = new Phone(pi);
	assert.equal((await phone.register(token)).status, 200);
	return { phone, signIn, token };
}
const times = (text: string, word: string) => text.split(word).length - 1;

it("a question reaches the phone sealed, and its answer reaches the agent once", async () => {
	const { phone } = await connected();
	const session = await pi.running(ask("Which color?", ["Red", "Blue"], "For the door."), "I wait.", "Painted.");
	const [alert] = await phone.alerts();
	assert.deepEqual([alert!.level, alert!.text, alert!.choices], ["ask", "Which color?", ["Red", "Blue"]]);
	const outside = JSON.stringify(await pi.pushes());
	for (const word of ["color", "Red", "Blue", "door"]) assert.ok(!outside.includes(word), `${word} is readable on its way`);

	const { value } = await phone.say({ do: "read", alert: alert!.alert });
	assert.deepEqual([value.text, value.choices, value.level], ["Which color?", ["Red", "Blue"], "ask"]);
	await pi.said(session, "I wait.");
	const first = phone.message({ do: "answer", alert: alert!.alert, choice: "Blue", text: "A light one" });
	assert.deepEqual((await pi.post("signed", first)).value, { answered: "answered" });

	// The very same message again: a replay.
	assert.equal((await pi.post("signed", first)).status, 403);
	const read = await pi.said(session, "Painted.");
	assert.equal(times(read, "Choice: Blue"), 1);
	assert.match(read, /Note: A light one/);
});

it("the phone's own retry is told the answer counted, another answer is not taken", async () => {
	const { phone } = await connected();
	await pi.running(ask("Tea or coffee?", ["Tea", "Coffee"]), "I wait.", "Fine.");
	const [{ alert }] = (await phone.alerts()) as [{ alert: string }];
	const [one, two] = await Promise.all([
		phone.say({ do: "answer", alert, choice: "Tea" }),
		phone.say({ do: "answer", alert, choice: "Coffee" }),
	]);
	const outcomes = [one, two].map(({ status, value }) => (status === 200 ? value.answered : status));
	assert.equal(outcomes.filter((outcome) => outcome === "answered").length, 1, String(outcomes));
	const winner = outcomes[0] === "answered" ? "Tea" : "Coffee";
	// Now, and once the Pi has taken the alert back.
	for (const _look of [1, 2]) {
		assert.equal((await phone.say({ do: "answer", alert, choice: winner })).value.answered, "answered");
		assert.equal((await phone.say({ do: "answer", alert, choice: winner === "Tea" ? "Coffee" : "Tea" })).value.answered, "elsewhere");
		await new Promise((wake) => setTimeout(wake, 3500));
	}
});

it("answered elsewhere first: the phone's answer changes nothing, and its alert is taken back", async () => {
	const { phone } = await connected();
	const session = await pi.running(ask("Cat or dog?", ["Cat", "Dog"]), "I wait.", "Fine.");
	const [{ alert }] = (await phone.alerts()) as [{ alert: string }];
	await pi.said(session, "I wait.");
	const row = (await pi.waiting()).find(({ description }) => description === "Cat or dog?")!;
	await pi.answer(row.request, { choice: "Dog" });
	const late = await phone.say({ do: "answer", alert, choice: "Cat" });
	assert.equal(late.value.answered, "elsewhere");
	const read = await pi.said(session, "Fine.");
	assert.equal(times(read, "Choice: Dog"), 1);
	assert.equal(times(read, "Choice: Cat"), 0);
	for (let tries = 0; ; tries += 1) {
		if ((await pi.pushes()).some(({ kind, token, body }) => kind === "background" && token === phone.pushToken && body.over === alert)) break;
		assert.ok(tries < 100, "never: the alert taken back");
		await new Promise((wake) => setTimeout(wake, 100));
	}
	assert.equal((await phone.say({ do: "answer", alert, choice: "Cat" })).value.answered, "elsewhere");
	assert.equal((await phone.say({ do: "read", alert })).status, 410);
});

it("connecting again on the same sign-in replaces the old phone and its alerts", async () => {
	const { phone, token } = await connected();
	const { phone: other } = await connected();
	await pi.running(ask("Hill or lake?", ["Hill", "Lake"]), "I wait.", "Fine.");
	const [{ alert }] = (await phone.alerts()) as [{ alert: string }];
	await other.alerts();
	const kept = () =>
		pi.asServer(async (ctx) => {
			const store = await ctx.get(PhoneStore, {});
			const count = async (list: typeof store.alerts, device: string) =>
				(await until(list, () => true, ctx)).filter((row) => row.device === device).length;
			return { old: await count(store.alerts, before), other: await count(store.alerts, other.device) };
		});
	const before = phone.device;
	const had = await kept();
	assert.ok(had.old > 0 && had.other > 0);

	assert.equal((await phone.register(token)).status, 200);
	assert.notEqual(phone.device, before);
	assert.deepEqual(await kept(), { old: 0, other: had.other });
	assert.equal((await phone.say({ do: "read", alert })).status, 410);
});

it("a Rule 2 card says nothing on the lock screen and takes the Face ID key alone", async () => {
	const { phone } = await connected();
	const session = await pi.running(rule2("Delete the old backups"), "Done with it.");
	const [alert] = await phone.alerts();
	assert.deepEqual(Object.keys(alert!).sort(), ["alert", "approval", "device", "level"]);
	assert.equal(alert!.level, "open");
	const { value } = await phone.say({ do: "read", alert: alert!.alert });
	assert.equal(value.level, "face");
	assert.match(JSON.stringify(value.facts), /old-backups/);

	const row = (await pi.waiting()).find(({ description }) => description.includes("Delete the old backups"))!;
	for (const fields of [{ approved: "yes" }, { approved: "no" }, { choice: "Approve" }, { text: "yes" }]) {
		const reply = await phone.say({ do: "answer", alert: alert!.alert, ...fields });
		assert.deepEqual([reply.status, reply.value.error], [403, "face"]);
	}
	assert.equal((await pi.read(row.request)).outcome, null);
	const yes = await phone.say({ do: "answer", alert: alert!.alert, approved: "yes" }, phone.faceKey.privateKey);
	assert.deepEqual(yes.value, { answered: "answered" });
	assert.match(await pi.said(session, "Done with it."), /\\"approved\\":\s*true/);
});

it("a plain question about sending, paying or deleting takes Face ID too", async () => {
	const { phone } = await connected();
	await pi.running(ask("Shall I email Anna the offer?", ["Yes", "No"]), "I wait.", "Fine.");
	const [alert] = await phone.alerts();
	assert.equal(alert!.level, "open");
	assert.equal(JSON.stringify(alert).includes("Anna"), false);
	assert.equal((await phone.say({ do: "answer", alert: alert!.alert, choice: "Yes" })).value.error, "face");
	const yes = await phone.say({ do: "answer", alert: alert!.alert, choice: "Yes" }, phone.faceKey.privateKey);
	assert.deepEqual(yes.value, { answered: "answered" });
});

it("nobody else's key, alert or time counts", async () => {
	const { phone } = await connected();
	const { phone: other } = await connected();
	await pi.running(ask("Sun or moon?", ["Sun", "Moon"]), "I wait.", "Fine.");
	const [{ alert }] = (await phone.alerts()) as [{ alert: string }];
	const stolen = new Phone(pi);
	stolen.device = phone.device;
	const answer = { do: "answer", alert, choice: "Sun" };

	// Someone who has the device's id and its Apple token, but none of its keys.
	assert.equal((await stolen.say(answer)).status, 403);
	// Another registered phone with this phone's alert.
	assert.equal((await other.say(answer)).status, 410);
	// This phone's name, signed by another registered phone.
	other.device = phone.device;
	assert.equal((await other.say(answer)).status, 403);
	// Words changed after signing.
	const good = phone.message(answer);
	assert.equal((await pi.post("signed", { ...good, payload: good.payload.replace("Sun", "Moon") })).status, 403);
	// The signature of something that isn't ours: no prefix.
	assert.equal((await pi.post("signed", { payload: good.payload, signature: "A".repeat(90) })).status, 403);
	// A message kept back for later.
	const old = JSON.stringify({ device: phone.device, at: Date.now() - 6 * 60_000, ...answer });
	assert.equal((await pi.post("signed", { payload: old, signature: signed(old, phone.answerKey.privateKey) })).value.error, "clock");
	// An older message after a newer one.
	const early = phone.message(answer);
	assert.equal((await phone.say({ do: "waiting" })).status, 200);
	assert.equal((await pi.post("signed", early)).status, 403);
	// Not our kind of message at all.
	for (const body of [{}, [], null, { payload: "{}", signature: "" }, { payload: "[".repeat(5000), signature: "A".repeat(90) }])
		assert.ok([400, 403].includes((await pi.post("signed", body)).status));

	const row = (await pi.waiting()).find(({ description }) => description === "Sun or moon?")!;
	assert.equal((await pi.read(row.request)).outcome, null);
	assert.equal((await phone.say(answer)).value.answered, "answered");
});

it("registers only the owner's signed-in page, with keys that sign, for this Pi, now", async () => {
	const { token } = await pi.signIn();
	const phone = new Phone(pi);
	assert.ok([401, 403].includes((await pi.post("register", phone.registration())).status));
	assert.ok([401, 403].includes((await pi.post("register", phone.registration(), "nobody.nothing")).status));
	const guest = await pi.signIn({ kind: "person", person: "guest-1" as never, name: "Guest" });
	assert.ok([401, 403].includes((await pi.post("register", phone.registration(), guest.token)).status));
	for (const wrong of [
		phone.registration({ origin: "https://evil.example" }),
		phone.registration({ at: Date.now() - 10 * 60_000 }),
		phone.registration({}, phone.answerKey.privateKey),
		phone.registration({ faceKey: phone.registration().payload.match(/"answerKey":"([^"]+)"/)![1] }, phone.answerKey.privateKey),
		phone.registration({ sealKey: "A".repeat(50) }),
		{ ...phone.registration(), signature: "" },
	])
		assert.equal((await pi.post("register", wrong, token)).status, 400);
	assert.equal((await phone.register(token)).status, 200);
	// What the page can list has no key and no Apple token in it.
	const listed = await fetch(`${pi.origin}/x/ruddir.phone/devices`, { headers: { authorization: `Bearer ${token}` } });
	const text = await listed.text();
	assert.equal(listed.status, 200);
	assert.ok(text.includes(phone.device) && !text.includes(phone.pushToken) && !/key/i.test(text));
	assert.ok([401, 403].includes((await fetch(`${pi.origin}/x/ruddir.phone/devices`)).status));
});

it("a revoked phone, a signed-out phone and one that left can do nothing more", async () => {
	const all = [await connected(), await connected(), await connected()] as const;
	await pi.running(ask("Left or right?", ["Left", "Right"]), "I wait.", "Fine.");
	const alerts = await Promise.all(all.map(async ({ phone }) => (await phone.alerts())[0]!.alert));
	const [byPage, bySignOut, byItself] = all;
	const { token } = await pi.signIn();
	assert.ok([401, 403].includes((await pi.post("revoke", { device: byPage.phone.device })).status));
	assert.deepEqual((await pi.post("revoke", { device: byPage.phone.device }, token)).value, { removed: true });
	assert.equal(await pi.signOut(bySignOut.signIn), true);
	assert.equal((await byItself.phone.say({ do: "leave" })).status, 200);
	for (const [index, { phone }] of all.entries())
		for (const key of [phone.answerKey.privateKey, phone.faceKey.privateKey]) {
			assert.equal((await phone.say({ do: "answer", alert: alerts[index], choice: "Left" }, key)).status, 403);
			assert.equal((await phone.say({ do: "read", alert: alerts[index] }, key)).status, 403);
		}
	const row = (await pi.waiting()).find(({ description }) => description === "Left or right?")!;
	assert.equal((await pi.read(row.request)).outcome, null);
	// Connecting again with the same sign-in replaces the phone.
	const again = new Phone(pi);
	const { token: same } = await pi.signIn();
	await again.register(same);
	const old = again.device;
	await again.register(same);
	assert.notEqual(again.device, old);
	const now = again.device;
	again.device = old;
	assert.equal((await again.say({ do: "waiting" })).status, 403);
	again.device = now;
	assert.equal((await again.say({ do: "waiting" })).status, 200);
});

it("an answer that isn't one of the choices is refused, and the right one still counts", async () => {
	const { phone } = await connected();
	await pi.running(ask("North or south?", ["North", "South"]), "I wait.", "Fine.");
	const [{ alert }] = (await phone.alerts()) as [{ alert: string }];
	for (const wrong of [{ choice: "East" }, {}, { text: "   " }, { approved: "yes" }])
		assert.equal((await phone.say({ do: "answer", alert, ...wrong })).status, 400);
	assert.equal((await phone.say({ do: "answer", alert, text: "Neither, west" })).value.answered, "answered");
});

it("keeps keys, tokens and questions out of the log", async () => {
	const lines: string[] = [];
	const { error, log, warn } = console;
	console.error = console.log = console.warn = (...parts: unknown[]) => void lines.push(parts.map(String).join(" "));
	try {
		const { phone, token } = await connected();
		await pi.running(ask("Violet or green?", ["Violet", "Green"]), "I wait.", "Fine.");
		const [{ alert }] = (await phone.alerts()) as [{ alert: string }];
		await phone.say({ do: "answer", alert, choice: "Purple" });
		await phone.say({ do: "answer", alert, choice: "Violet" });
		const text = lines.join("\n");
		for (const secret of [phone.pushToken, phone.device, alert, token, "Violet"]) assert.ok(!text.includes(secret));
	} finally {
		Object.assign(console, { error, log, warn });
	}
	assert.deepEqual(pi.t.errors, []);
});
