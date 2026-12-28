import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";

it("the README names every title the phone gives an alert, and no other", async () => {
	const at = (path: string) => readFile(new URL(path, import.meta.url), "utf8");
	const swift = await at("../../../modules/pi-alerts/ios/Shared/PiAlertContent.swift");
	const titles = swift
		.split("\n")
		.filter((line) => line.includes("content.title ="))
		.flatMap((line) => [...line.matchAll(/"([^"]+)"/g)].map(([, title]) => title!));
	const table = (await at("../README.md")).split("\n").filter((line) => line.startsWith("| ")).slice(2);
	const named = table.map((line) => /"([^"]+)"/.exec(line.split(" | ")[1]!)![1]!).filter((title) => title !== "Something needs you.");
	assert.equal(titles.length, 4);
	assert.deepEqual([...new Set(named)].sort(), [...titles].sort());
});
