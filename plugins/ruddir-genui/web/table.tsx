// The table: sorted by its headings, narrowed by its search field, and on a narrow place (a phone at 390px, a split
// pane) one card per row, each cell with its column's name before it.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { Fragment, useId, useState } from "react";
import { isObject, type Json } from "../core/model.ts";
import { textOf } from "../core/values.ts";
import { messages } from "../messages.ts";
import { Spark } from "./chart.tsx";
import { BadgeView, Delta, Inline, listOf, toneOf } from "./parts.tsx";
import { numberIn, rolesOf, rowsShown, type Sort, toneFor } from "./rows.ts";
import styles from "./ui.module.css";
import { type DrawnProps, Part, Parts, useUi } from "./ui.tsx";

/** Cards have no headings to sort by, so many rows get a menu; a few are read at a glance. */
const SORTS_FROM = 6;

export function DataTable({ node, get, text, scope }: DrawnProps) {
	const { t } = useMessages(messages);
	const { byId } = useUi();
	const id = useId();
	const [sort, setSort] = useState<Sort>();
	const [searched, setSearched] = useState("");
	const columns = listOf(get("columns")).map((column) =>
		textOf(isObject(column) ? (column.label ?? column.title ?? column.name) : column),
	);
	const types = listOf(get("types")).map(textOf);
	const all = listOf(get("rows")).map((row) =>
		Array.isArray(row) ? row : isObject(row) ? columns.map((column) => row[column] ?? null) : [row],
	);
	const totalRow = get("total") === true && all.length > 1 ? all.length - 1 : undefined;
	const rows = totalRow === undefined ? all : all.slice(0, totalRow);
	const details = listOf(node.details);
	const filter = get("filter");
	const words = filter === true ? searched : typeof filter === "string" ? filter : "";

	/** A cell's words, as it is searched and sorted by. */
	const wordsOf = (cell: Json | undefined): string => {
		if (!isObject(cell)) return Array.isArray(cell) ? textOf(cell.at(-1)) : textOf(cell);
		const child = typeof cell.child === "string" ? byId.get(cell.child) : cell;
		return textOf(child?.label ?? child?.text ?? child?.value ?? child?.content);
	};
	const isBadge = (cell: Json | undefined): boolean =>
		isObject(cell) &&
		(typeof cell.child === "string" ? byId.get(cell.child)?.component === "Badge" : cell.label !== undefined);
	const wide = columns.map(
		(_name, column) => Math.max(...rows.map((row) => Math.abs(numberIn(row[column]) ?? 0)), 0) || 1,
	);
	const numeric = columns.map(
		(_name, column) =>
			["num", "delta"].includes(types[column] ?? "") ||
			(types[column] === undefined && rows.length > 0 && rows.every((row) => typeof row[column] === "number")),
	);
	const roles = rolesOf(
		columns.map((_name, column) => ({
			badge:
				types[column] === "badge" ||
				(rows.length > 0 &&
					rows.every((row) => row[column] === null || row[column] === "" || isBadge(row[column]))),
			numeric: numeric[column] === true || ["bar", "spark"].includes(types[column] ?? ""),
			longest: Math.max(0, ...rows.map((row) => wordsOf(row[column]).length)),
		})),
	);
	const narrowed = get("filterColumn");
	const shown = rowsShown(
		rows.map((row) => row.map(wordsOf)),
		words,
		sort,
		typeof narrowed === "number" ? narrowed : undefined,
	);

	const cellView = (cell: Json | undefined, column: number) => {
		if (isObject(cell) && typeof cell.child === "string") return <Part id={cell.child} scope={scope} />;
		if (isObject(cell) && cell.label !== undefined)
			return <BadgeView label={textOf(cell.label)} tone={toneOf(cell.tone)} />;
		const said = wordsOf(cell);
		switch (types[column]) {
			case "badge":
				return said === "" ? null : <BadgeView label={said} tone={toneFor(said)} />;
			case "delta":
				return <Delta text={typeof cell === "number" && cell > 0 ? `+${said}` : said} />;
			case "bar": {
				const value = numberIn(cell) ?? 0;
				return (
					<span className={styles.bar}>
						<span className={styles.barTrack}>
							<i
								data-series={0}
								style={{ inlineSize: `${Math.min(100, (Math.abs(value) / wide[column]!) * 100)}%` }}
							/>
						</span>
						<b>{said}</b>
					</span>
				);
			}
			case "spark": {
				const values = listOf(cell).map(Number).filter(Number.isFinite);
				return values.length > 1 ? <Spark values={values} /> : <Inline text={said} />;
			}
			default:
				return <Inline text={said} />;
		}
	};
	const rowView = (row: readonly Json[], key: string, total: boolean) => (
		<tr data-total={total || undefined} key={key} role="row">
			{columns.map((name, column) => (
				<td
					data-empty={(row[column] ?? "") === "" || undefined}
					data-num={numeric[column] || undefined}
					data-role={roles[column]}
					key={column}
					role="cell"
				>
					{/* The column's name before the cell, shown where the headings aren't. */}
					<span aria-hidden="true" className={styles.cellLabel}>
						{name}
					</span>
					<div className={styles.cell}>{cellView(row[column], column)}</div>
				</td>
			))}
		</tr>
	);
	return (
		<div className={styles.tableBox} data-genui-table="">
			<div className={styles.tableTools} data-search={filter === true || undefined}>
				{filter === true && (
					<input
						aria-label={t("search")}
						className={styles.input}
						onChange={(event) => setSearched(event.target.value)}
						placeholder={t("search")}
						type="search"
						value={searched}
					/>
				)}
				{rows.length >= SORTS_FROM && (
					<label className={styles.sortBy}>
						<span>{t("sortBy")}</span>
						<select
							className={styles.input}
							onChange={({ target: { value } }) => {
								const [column, way] = value.split("/");
								setSort(value === "" ? undefined : { column: Number(column), down: way === "down" });
							}}
							value={sort === undefined ? "" : `${sort.column}/${sort.down ? "down" : "up"}`}
						>
							<option value="">{t("unsorted")}</option>
							{columns.map((name, column) => (
								<Fragment key={column}>
									<option value={`${column}/up`}>{name} ↑</option>
									<option value={`${column}/down`}>{name} ↓</option>
								</Fragment>
							))}
						</select>
					</label>
				)}
			</div>
			<div className={styles.tableScroll}>
				{/* Drawn as cards, a table loses its roles in the browser: they are written out. */}
				<table
					aria-label={text("title") || undefined}
					className={styles.table}
					data-wrap={get("wrap") === true || undefined}
					id={id}
					role="table"
				>
					<thead role="rowgroup">
						<tr role="row">
							{columns.map((name, column) => {
								const way = sort?.column === column ? (sort.down ? "descending" : "ascending") : undefined;
								return (
									<th
										aria-sort={way}
										data-num={numeric[column] || undefined}
										key={column}
										role="columnheader"
										scope="col"
									>
										<button
											onClick={() =>
												setSort(
													way === undefined
														? { column, down: false }
														: way === "ascending"
															? { column, down: true }
															: undefined,
												)
											}
											type="button"
										>
											{name}
											<span aria-hidden="true">
												{way === undefined ? "" : way === "ascending" ? " ↑" : " ↓"}
											</span>
										</button>
									</th>
								);
							})}
						</tr>
					</thead>
					<tbody role="rowgroup">
						{shown.map((at) => (
							<Fragment key={at}>
								{rowView(rows[at]!, String(at), false)}
								{Array.isArray(details[at]) && (
									<tr className={styles.detailRow} role="row">
										<td colSpan={columns.length} role="cell">
											<details className={styles.fold}>
												<summary aria-label={t("rowOf", wordsOf(rows[at]![0]))} className={styles.summary}>
													{t("details")}
												</summary>
												<div className={styles.foldBody}>
													<Parts of={details[at]} scope={scope} />
												</div>
											</details>
										</td>
									</tr>
								)}
							</Fragment>
						))}
						{totalRow !== undefined && rowView(all[totalRow]!, "total", true)}
					</tbody>
				</table>
				{shown.length === 0 && <p className={styles.hint}>{t("noRows")}</p>}
			</div>
		</div>
	);
}
