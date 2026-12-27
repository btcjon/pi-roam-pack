// The components a reader answers with: choices, fields and buttons. What they fill in lands in the data model where
// they are bound; a press sends it.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { type Component, isObject, type Json, type JsonObject } from "../core/model.ts";
import { textOf } from "../core/values.ts";
import { messages } from "../messages.ts";
import styles from "./ui.module.css";
import { type DrawnProps, failing, filledIn, nameOf, Part, pressOf, safeUrl, type Ui, useField, useUi } from "./ui.tsx";

type State = "ready" | "sending" | "sent" | "failed";
const SENT_MS = 2500;

/** Runs a component's action: sends it once per press, or opens its address. */
function usePress(ui: Ui, scope: string) {
	const [state, setState] = useState<State>("ready");
	const busy = useRef(false);
	useEffect(() => {
		if (state !== "sent") return;
		const timer = setTimeout(() => setState("ready"), SENT_MS);
		return () => clearTimeout(timer);
	}, [state]);
	const run = async (action: Json | undefined, more: JsonObject): Promise<boolean> => {
		const press = pressOf(action, scope, ui, more);
		if (press === undefined || busy.current) return false;
		if ("url" in press) {
			const url = safeUrl(press.url);
			if (url !== undefined) window.open(url, "_blank", "noopener,noreferrer");
			return url !== undefined;
		}
		if (ui.press === undefined) return false;
		busy.current = true;
		setState("sending");
		try {
			const went = await ui.press(press);
			setState(went ? "sent" : "failed");
			return went;
		} catch {
			setState("failed");
			return false;
		} finally {
			busy.current = false;
		}
	};
	return { state, run };
}

const opensUrl = (action: Json | undefined) => isObject(action) && isObject(action.functionCall);

function Said({ state }: { readonly state: State }) {
	const { t } = useMessages(messages);
	return (
		<span aria-live="polite" className={styles.hint}>
			{state === "failed" ? t("sendFailed") : ""}
		</span>
	);
}

function Button({ node, scope, text }: DrawnProps) {
	const ui = useUi();
	const { t } = useMessages(messages);
	const { state, run } = usePress(ui, scope);
	const [missing, setMissing] = useState("");
	const label = text("label");
	const problem = failing(node, ui.data, scope);
	const press = () => {
		if (node.submit === true) {
			const filled = filledIn(ui);
			const required = Array.isArray(node.requires) ? node.requires.map(textOf) : [];
			const empty = required.filter(
				(name) => Object.hasOwn(filled, name) && textOf(filled[name]).replace(/^\[\]$/, "") === "",
			);
			const wrong = [...ui.fields.values()]
				.filter((field) => field.problem !== undefined)
				.map((field) => field.label);
			setMissing([...empty, ...wrong].join(", "));
			if (empty.length + wrong.length > 0) return;
			void run(node.action ?? "submit", filled);
		} else void run(node.action, label === "" ? {} : { label });
	};
	const may = ui.press !== undefined || opensUrl(node.action);
	return (
		<span className={styles.buttonBox}>
			<button
				className={styles.button}
				data-variant={text("variant") || undefined}
				disabled={!may || state === "sending" || problem !== undefined}
				onClick={press}
				title={may ? problem : t("cantSend")}
				type="button"
			>
				{state === "sending" ? t("sending") : state === "sent" ? `✓ ${t("sent")}` : label}
				{state === "ready" && typeof node.child === "string" && <Part id={node.child} scope={scope} />}
			</button>
			{missing !== "" && (
				<span className={styles.problem} role="alert">
					{t("stillNeeded", missing)}
				</span>
			)}
			<Said state={state} />
		</span>
	);
}

type Option = {
	readonly label: string;
	readonly value: string;
	readonly hint: string;
	readonly recommended: boolean;
	readonly disabled: boolean;
	readonly reason: string;
};

function optionOf(item: Json): Option {
	const of = isObject(item) ? item : { label: item };
	const label = textOf(of.label ?? of.title ?? of.value);
	return {
		label,
		value: textOf(of.value ?? label),
		hint: [of.hint ?? of.desc ?? of.description, of.meta].map(textOf).filter(Boolean).join(" · "),
		recommended: of.recommended === true,
		disabled: of.disabled === true,
		reason: textOf(of.reason),
	};
}

const optionsOf = (value: Json | undefined): Option[] => (Array.isArray(value) ? value : []).map(optionOf);
const chosenOf = (value: Json | undefined): string[] =>
	(Array.isArray(value) ? value : value === undefined || value === null || value === "" ? [] : [value]).map(textOf);

function Options({
	options,
	chosen,
	multi,
	max,
	pick,
	name,
}: {
	readonly options: readonly Option[];
	readonly chosen: readonly string[];
	readonly multi: boolean;
	readonly max: number;
	readonly pick: (chosen: string[]) => void;
	readonly name: string;
}) {
	const { t } = useMessages(messages);
	return options.map((option, index) => {
		const on = chosen.includes(option.value);
		const full = multi && !on && chosen.length >= max;
		return (
			<label className={styles.option} data-on={on || undefined} key={index}>
				<input
					checked={on}
					disabled={option.disabled || full}
					name={name}
					onChange={() =>
						pick(
							multi
								? on
									? chosen.filter((each) => each !== option.value)
									: [...chosen, option.value]
								: [option.value],
						)
					}
					type={multi ? "checkbox" : "radio"}
				/>
				<span className={styles.entry}>
					<span>
						{option.label}{" "}
						{option.recommended && (
							<span className={styles.badge} data-tone="success">
								{t("recommended")}
							</span>
						)}
					</span>
					{option.hint !== "" && <span className={styles.hint}>{option.hint}</span>}
					{option.disabled && option.reason !== "" && <span className={styles.hint}>{option.reason}</span>}
				</span>
			</label>
		);
	});
}

function Choices({ node, scope, get, text }: DrawnProps) {
	const ui = useUi();
	const { t } = useMessages(messages);
	const { state, run } = usePress(ui, scope);
	const name = useId();
	const question = text("prompt") || text("title");
	const { value, set, path } = useField(node, scope, question);
	const multi = text("mode") === "multi";
	const chosen = chosenOf(value);
	const own = node.submit !== undefined || node.action !== undefined || !ui.hasSubmit;
	const send = () =>
		run(node.action ?? "choice", {
			...(question === "" ? { choice: nameOf(path) } : { question }),
			selected: multi ? chosen : chosen[0]!,
		});
	return (
		<fieldset className={styles.choices}>
			{text("title") !== "" && text("prompt") !== "" && <p className={styles.label}>{text("title")}</p>}
			{question !== "" && <legend>{question}</legend>}
			<Options
				chosen={chosen}
				max={Number(get("max")) || Number.POSITIVE_INFINITY}
				multi={multi}
				name={name}
				options={optionsOf(get("items"))}
				pick={(next) => set(multi ? next : (next[0] ?? null))}
			/>
			{own && (
				<button
					className={styles.button}
					data-variant="primary"
					disabled={ui.press === undefined || chosen.length === 0 || state === "sending"}
					onClick={() => void send()}
					title={ui.press === undefined ? t("cantSend") : undefined}
					type="button"
				>
					{state === "sending"
						? t("sending")
						: state === "sent"
							? `✓ ${t("sent")}`
							: text("submit") || t("sendChoice")}
				</button>
			)}
			<Said state={state} />
		</fieldset>
	);
}

/** A field with its label and what is wrong with it, once the reader has been in it. */
function Labelled({
	label,
	problem,
	children,
	id,
}: {
	readonly label: string;
	readonly problem: string | undefined;
	readonly children: ReactNode;
	readonly id: string;
}) {
	return (
		<div className={styles.field}>
			{label !== "" && (
				<label className={styles.label} htmlFor={id}>
					{label}
				</label>
			)}
			{children}
			{problem !== undefined && (
				<span className={styles.problem} id={`${id}-problem`} role="alert">
					{problem}
				</span>
			)}
		</div>
	);
}

/** What the fields share: value and setter, the check to show, and the action a finished change runs. */
function useInput({ node, scope, text }: DrawnProps) {
	const ui = useUi();
	const id = useId();
	const label = text("label");
	const { run } = usePress(ui, scope);
	const failed = failing(node, ui.data, scope);
	const [left, setLeft] = useState(false);
	const field = useField(node, scope, label || text("placeholder"), failed);
	const problem = left && failed ? failed : undefined;
	return {
		...field,
		id,
		label,
		problem,
		/** Every field's own attributes. */
		common: {
			id,
			"aria-invalid": problem !== undefined || undefined,
			"aria-describedby": problem === undefined ? undefined : `${id}-problem`,
			"aria-label": label === "" ? text("placeholder") || nameOf(field.path) : undefined,
			className: styles.input,
			onBlur: () => setLeft(true),
		},
		done: (value: Json) => {
			if (node.action !== undefined) void run(node.action, { [nameOf(field.path)]: value });
		},
	};
}

const TYPES: Readonly<Record<string, string>> = {
	number: "number",
	email: "email",
	obscured: "password",
	color: "color",
};

function TextField(props: DrawnProps) {
	const { node, text, get } = props;
	const { value, set, done, id, label, problem, common } = useInput(props);
	const variant = text("variant");
	const placeholder = text("placeholder") || undefined;
	return (
		<Labelled id={id} label={label} problem={problem}>
			{variant === "longText" ? (
				<textarea
					{...common}
					onChange={(event) => set(event.target.value)}
					placeholder={placeholder}
					rows={Math.min(20, Number(get("rows")) || 4)}
					value={textOf(value)}
				/>
			) : (
				<input
					{...common}
					autoComplete={variant === "obscured" ? "off" : undefined}
					inputMode={variant === "number" ? "decimal" : undefined}
					onChange={(event) => set(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && !event.nativeEvent.isComposing && node.action !== undefined)
							done(event.currentTarget.value);
					}}
					placeholder={placeholder}
					type={TYPES[variant] ?? "text"}
					value={variant === "color" ? textOf(value) || "#000000" : textOf(value)}
				/>
			)}
		</Labelled>
	);
}

function Select(props: DrawnProps) {
	const { get, text } = props;
	const { t } = useMessages(messages);
	const { value, set, done, id, label, problem, common } = useInput(props);
	const options = optionsOf(get("options"));
	const now = chosenOf(value)[0] ?? "";
	return (
		<Labelled id={id} label={label} problem={problem}>
			<select
				{...common}
				onChange={(event) => {
					set(event.target.value);
					done(event.target.value);
				}}
				value={now}
			>
				{!options.some((option) => option.value === now) && (
					<option value={now}>{now || text("placeholder") || t("choose")}</option>
				)}
				{options.map((option) => (
					<option disabled={option.disabled} key={option.value} value={option.value}>
						{option.label}
					</option>
				))}
			</select>
		</Labelled>
	);
}

/** A2UI's picker always holds a list. */
function ChoicePicker(props: DrawnProps) {
	const { get, text } = props;
	const { value, set, id, label, problem } = useInput(props);
	return (
		<fieldset className={styles.choices}>
			{label !== "" && <legend>{label}</legend>}
			<Options
				chosen={chosenOf(value)}
				max={Number.POSITIVE_INFINITY}
				multi={text("variant") === "multipleSelection"}
				name={id}
				options={optionsOf(get("options"))}
				pick={set}
			/>
			{problem !== undefined && (
				<span className={styles.problem} role="alert">
					{problem}
				</span>
			)}
		</fieldset>
	);
}

function CheckBox(props: DrawnProps) {
	const { node, text } = props;
	const { value, set, done, id, label, problem, common } = useInput(props);
	// One of a group's boxes: ticked while its label is in the group's list.
	const option = typeof node.option === "string" ? node.option : undefined;
	const on = option === undefined ? value === true || value === "true" : chosenOf(value).includes(option);
	return (
		<div className={styles.field}>
			<label
				className={styles.option}
				data-on={on || undefined}
				data-switch={text("variant") === "switch" || undefined}
			>
				<input
					aria-describedby={common["aria-describedby"]}
					checked={on}
					id={id}
					onChange={() => {
						set(
							option === undefined
								? !on
								: on
									? chosenOf(value).filter((each) => each !== option)
									: [...chosenOf(value), option],
						);
						done(!on);
					}}
					role={text("variant") === "switch" ? "switch" : undefined}
					type="checkbox"
				/>
				<span>{label}</span>
			</label>
			{problem !== undefined && (
				<span className={styles.problem} id={`${id}-problem`} role="alert">
					{problem}
				</span>
			)}
		</div>
	);
}

function Slider(props: DrawnProps) {
	const { get } = props;
	const { value, set, done, id, label, problem, common } = useInput(props);
	const [min, max] = [Number(get("min") ?? 0) || 0, Number(get("max") ?? 100)];
	const steps = Number(get("steps"));
	const step = Number(get("step")) || (steps > 0 ? (max - min) / steps : 1);
	return (
		<Labelled id={id} label={label === "" ? "" : `${label}: ${textOf(value)}`} problem={problem}>
			<input
				{...common}
				className={styles.slider}
				max={max}
				min={min}
				onChange={(event) => set(event.target.valueAsNumber)}
				onPointerUp={(event) => done(event.currentTarget.valueAsNumber)}
				step={step}
				type="range"
				value={Number(value) || 0}
			/>
		</Labelled>
	);
}

function DateTimeInput(props: DrawnProps) {
	const { get, text } = props;
	const { value, set, id, label, problem, common } = useInput(props);
	const [date, time] = [get("enableDate") !== false, get("enableTime") === true];
	return (
		<Labelled id={id} label={label} problem={problem}>
			<input
				{...common}
				max={text("max") || undefined}
				min={text("min") || undefined}
				onChange={(event) => set(event.target.value)}
				type={date && time ? "datetime-local" : time ? "time" : "date"}
				value={textOf(value)}
			/>
		</Labelled>
	);
}

function Copy({ text }: DrawnProps) {
	const { t } = useMessages(messages);
	const [copied, setCopied] = useState(false);
	return (
		<button
			className={styles.button}
			onClick={() => {
				navigator.clipboard.writeText(text("text")).then(
					() => setCopied(true),
					() => setCopied(false),
				);
			}}
			type="button"
		>
			{copied ? `✓ ${t("copied")}` : text("label") || t("copy")}
		</button>
	);
}

/** Whether `node` sends the whole form. */
export const submits = (node: Component): boolean => node.component === "Button" && node.submit === true;

export const INPUTS: Readonly<Record<string, ComponentType<DrawnProps>>> = {
	Button,
	Choices,
	TextField,
	Select,
	ChoicePicker,
	CheckBox,
	Slider,
	DateTimeInput,
	Copy,
};
