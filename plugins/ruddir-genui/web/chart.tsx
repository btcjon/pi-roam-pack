// Bars, lines and donuts in plain SVG and HTML, with their figures in words beside them, so no chart needs its colors
// to be read.

import { isObject, type Json } from "../core/model.ts";
import { textOf } from "../core/values.ts";
import styles from "./ui.module.css";
import type { DrawnProps } from "./ui.tsx";

type Point = { readonly label: string; readonly value: number };
type Series = { readonly label: string; readonly points: readonly Point[] };

const SERIES_MAX = 6;

const pointsOf = (data: Json | undefined): Point[] =>
	(Array.isArray(data) ? data : []).map((item, index) => {
		const [label, value] = isObject(item)
			? [item.label ?? item.name, item.value]
			: Array.isArray(item)
				? item
				: [index + 1, item];
		return { label: textOf(label), value: Number(value) || 0 };
	});

const figure = (value: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);

export function Chart({ get, text }: DrawnProps) {
	const data = get("data");
	const given = get("series");
	const written: Json[] = Array.isArray(given) && given.length > 0 ? given : [{ label: "", data: data ?? [] }];
	const series: Series[] = written
		.slice(0, SERIES_MAX)
		.filter(isObject)
		.map((each) => ({ label: textOf(each.label ?? each.name), points: pointsOf(each.data ?? each.values) }));
	const kind = text("kind");
	const points = series[0]?.points ?? [];
	return (
		<figure className={styles.figureBox} data-chart={kind}>
			{text("title") !== "" && <figcaption className={styles.label}>{text("title")}</figcaption>}
			{kind === "donut" ? (
				<Donut points={points} />
			) : kind === "line" ? (
				<Lines series={series} />
			) : (
				<Bars series={series} />
			)}
			{series.length > 1 && (
				<ul className={styles.legend}>
					{series.map(({ label }, index) => (
						<li key={index}>
							<i data-series={index} />
							{label}
						</li>
					))}
				</ul>
			)}
		</figure>
	);
}

function Bars({ series }: { readonly series: readonly Series[] }) {
	const max = Math.max(...series.flatMap(({ points }) => points.map(({ value }) => Math.abs(value))), 0) || 1;
	return (
		<dl className={styles.bars}>
			{(series[0]?.points ?? []).map(({ label }, at) => (
				<div className={styles.barRow} key={at}>
					<dt>{label}</dt>
					<dd>
						{series.map(({ points }, index) => {
							const value = points[at]?.value ?? 0;
							return (
								<span className={styles.bar} key={index}>
									<span className={styles.barTrack}>
										<i data-series={index} style={{ inlineSize: `${(Math.abs(value) / max) * 100}%` }} />
									</span>
									<b>{figure(value)}</b>
								</span>
							);
						})}
					</dd>
				</div>
			))}
		</dl>
	);
}

function Lines({ series }: { readonly series: readonly Series[] }) {
	const values = series.flatMap(({ points }) => points.map(({ value }) => value));
	const low = Math.min(...values, 0);
	const high = Math.max(...values, low + 1);
	const points = series[0]?.points ?? [];
	const line = (each: readonly Point[]) =>
		each
			.map(
				({ value }, at) =>
					`${(at / Math.max(1, each.length - 1)) * 300},${96 - ((value - low) / (high - low)) * 92}`,
			)
			.join(" ");
	const said = series
		.map(
			({ label, points: each }) =>
				`${label} ${each.map((point) => `${point.label} ${figure(point.value)}`).join(", ")}`,
		)
		.join("; ");
	return (
		<div>
			<div className={styles.axis}>
				<span>{figure(high)}</span>
			</div>
			<svg aria-label={said} className={styles.lines} preserveAspectRatio="none" role="img" viewBox="0 0 300 100">
				{series.map(({ points: each }, index) => (
					<polyline data-series={index} key={index} points={line(each)} vectorEffect="non-scaling-stroke" />
				))}
			</svg>
			<div className={styles.axis}>
				<span>{points[0]?.label}</span>
				<span>{points.length > 1 ? points.at(-1)?.label : ""}</span>
			</div>
		</div>
	);
}

function Donut({ points }: { readonly points: readonly Point[] }) {
	const whole = points.reduce((sum, { value }) => sum + Math.max(0, value), 0) || 1;
	let before = 0;
	return (
		<div className={styles.donutBox}>
			<svg aria-hidden="true" className={styles.donut} viewBox="0 0 36 36">
				{points.map(({ value }, index) => {
					const part = (Math.max(0, value) / whole) * 100;
					const offset = -before;
					before += part;
					return (
						<circle
							cx="18"
							cy="18"
							data-series={index % SERIES_MAX}
							key={index}
							pathLength="100"
							r="14"
							strokeDasharray={`${part} 100`}
							strokeDashoffset={offset}
						/>
					);
				})}
			</svg>
			<ul className={styles.legend}>
				{points.map(({ label, value }, index) => (
					<li key={index}>
						<i data-series={index % SERIES_MAX} />
						{label} <b>{figure(value)}</b>
					</li>
				))}
			</ul>
		</div>
	);
}

export function Spark({ values }: { readonly values: readonly number[] }) {
	const low = Math.min(...values);
	const span = Math.max(...values) - low || 1;
	const points = values
		.map((value, at) => `${(at / (values.length - 1)) * 100},${22 - ((value - low) / span) * 20}`)
		.join(" ");
	return (
		<svg
			aria-label={values.map(figure).join(", ")}
			className={styles.spark}
			preserveAspectRatio="none"
			role="img"
			viewBox="0 0 100 24"
		>
			<polyline data-series={0} points={points} vectorEffect="non-scaling-stroke" />
		</svg>
	);
}
