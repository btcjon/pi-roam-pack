// The daily cost chart: one stacked bar per day, drawn at the width it has, and the same numbers as a table.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	type PointerEvent,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { FAMILY_NAMES } from "./families.ts";
import { axisDollars, dayName, dollars } from "./format.ts";
import { messages } from "./messages.ts";
import type { FamilyUsage, UsageHistory } from "./usage-contract.ts";

const TOP = 10;
const FOOT = 26;
const AXIS = 46;
const LINES = 4;

/** The smallest round step whose `LINES` steps reach `max`. */
export function axisStep(max: number): number {
	if (!(max > 0)) return 1;
	const raw = max / LINES;
	const power = 10 ** Math.floor(Math.log10(raw));
	const factor =
		[1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10].find(
			(each) => each * power >= raw - 1e-9,
		) ?? 10;
	return factor * power;
}

const costOn = (families: readonly FamilyUsage[], index: number) =>
	families.reduce((all, family) => all + (family.dailyCost[index] ?? 0), 0);

export function DailyChart({ history }: { readonly history: UsageHistory }) {
	const { t } = useMessages(messages);
	const id = useId();
	const box = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ width: 640, height: 300 });
	const [at, setAt] = useState<number>();
	useLayoutEffect(() => {
		const element = box.current;
		if (element === null || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(() => {
			if (element.clientWidth > 0)
				setSize({ width: element.clientWidth, height: element.clientHeight });
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	const { days, families } = history;
	const totals = days.map((_, index) => costOn(families, index));
	const step = axisStep(Math.max(...totals));
	const base = size.height - FOOT;
	const slot = (size.width - AXIS) / days.length;
	const bar = Math.max(3, Math.min(26, slot * 0.56));
	const y = (value: number) => base - (value / (step * LINES)) * (base - TOP);
	const center = (index: number) => AXIS + slot * (index + 0.5);
	const every = Math.max(1, Math.ceil(64 / slot));
	const first = days.length - history.measuredDays;
	const shown = at === undefined ? undefined : days[at];

	const pick = (event: PointerEvent<SVGSVGElement>) => {
		const x =
			event.clientX - event.currentTarget.getBoundingClientRect().left - AXIS;
		const index = Math.floor(x / slot);
		setAt(index >= 0 && index < days.length ? index : undefined);
	};

	return (
		<div className="uplan-chart" data-usage-chart="" ref={box}>
			<svg
				aria-label={t(
					"chartLabel",
					dayName(days[0] ?? ""),
					dayName(days.at(-1) ?? ""),
					dollars(totals.reduce((all, cost) => all + cost, 0)),
				)}
				height={size.height}
				onPointerDown={pick}
				onPointerLeave={() => setAt(undefined)}
				onPointerMove={pick}
				role="img"
				width={size.width}
			>
				{Array.from({ length: LINES + 1 }, (_, line) => (
					<g key={line}>
						<line
							className="uplan-grid"
							x1={AXIS}
							x2={size.width}
							y1={y(step * line)}
							y2={y(step * line)}
						/>
						{line === 0 ? null : (
							<text
								className="uplan-tick"
								dominantBaseline="middle"
								textAnchor="end"
								x={AXIS - 8}
								y={y(step * line)}
							>
								{axisDollars(Number((step * line).toPrecision(6)))}
							</text>
						)}
					</g>
				))}
				{first * slot > 110 && history.since !== null ? (
					<g>
						<line
							className="uplan-since"
							x1={AXIS + first * slot}
							x2={AXIS + first * slot}
							y1={TOP}
							y2={base}
						/>
						<text
							className="uplan-tick"
							textAnchor="end"
							x={AXIS + first * slot - 8}
							y={TOP + 14}
						>
							{t("countingFrom", dayName(history.since))}
						</text>
					</g>
				) : null}
				{at === undefined ? null : (
					<rect
						className="uplan-hover"
						height={base - TOP}
						rx={4}
						width={slot}
						x={AXIS + slot * at}
						y={TOP}
					/>
				)}
				{days.map((day, index) => {
					let from = 0;
					const top = y(totals[index] ?? 0);
					const clip = `${id}-${index}`;
					return (
						<g key={day}>
							{base - top > 0.4 ? (
								<>
									<clipPath id={clip}>
										<rect
											height={base - top + 8}
											rx={Math.min(4, bar / 3)}
											width={bar}
											x={center(index) - bar / 2}
											y={top}
										/>
									</clipPath>
									<g clipPath={`url(#${clip})`}>
										{families.map(({ family, dailyCost }) => {
											const cost = dailyCost[index] ?? 0;
											if (cost <= 0) return null;
											const upper = y(from + cost);
											const height = y(from) - upper;
											from += cost;
											return (
												<rect
													className="uplan-fill"
													data-family={family}
													height={height}
													key={family}
													width={bar}
													x={center(index) - bar / 2}
													y={upper}
												/>
											);
										})}
									</g>
								</>
							) : null}
							{(days.length - 1 - index) % every === 0 ? (
								<text
									className="uplan-tick"
									textAnchor="middle"
									x={Math.min(center(index), size.width - 20)}
									y={base + 18}
								>
									{dayName(day)}
								</text>
							) : null}
						</g>
					);
				})}
			</svg>
			{at === undefined || shown === undefined ? null : (
				<div
					className="uplan-tip"
					data-usage-tip=""
					style={{
						insetInlineStart: Math.max(
							0,
							Math.min(center(at) - 92, size.width - 184),
						),
					}}
				>
					<b>
						{dayName(shown)}
						<span>{dollars(totals[at] ?? 0)}</span>
					</b>
					{families.map(({ family, dailyCost }) =>
						(dailyCost[at] ?? 0) > 0 ? (
							<span key={family}>
								<i className="uplan-dot" data-family={family} />
								{family === "other" ? t("familyOther") : FAMILY_NAMES[family]}
								<span>{dollars(dailyCost[at] ?? 0)}</span>
							</span>
						) : null,
					)}
					{(totals[at] ?? 0) > 0 ? null : <span>{t("noCost")}</span>}
				</div>
			)}
		</div>
	);
}

/** The chart's numbers as a table, newest day first; the days before the ledger began are left out. */
export function DailyTable({ history }: { readonly history: UsageHistory }) {
	const { t } = useMessages(messages);
	const { days, families } = history;
	const measured = days
		.map((day, index) => ({ day, index }))
		.slice(days.length - history.measuredDays)
		.reverse();
	return (
		<div className="uplan-table">
			<table>
				<thead>
					<tr>
						<th scope="col">{t("dayColumn")}</th>
						{families.map(({ family }) => (
							<th key={family} scope="col">
								{family === "other" ? t("familyOther") : FAMILY_NAMES[family]}
							</th>
						))}
						<th scope="col">{t("total")}</th>
					</tr>
				</thead>
				<tbody>
					{measured.map(({ day, index }) => (
						<tr key={day}>
							<th scope="row">{dayName(day)}</th>
							{families.map(({ family, dailyCost }) => (
								<td key={family}>{dollars(dailyCost[index] ?? 0)}</td>
							))}
							<td>{dollars(costOn(families, index))}</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}
