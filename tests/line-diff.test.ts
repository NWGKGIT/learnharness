import test from "node:test";
import assert from "node:assert/strict";
import { computeLineDiff } from "../components/ui/line-diff.tsx";

test("computeLineDiff identifies additions, removals, and context lines", () => {
	const diff = computeLineDiff("a\nb\nc", "a\nx\nc\nd");
	assert.deepEqual(
		diff.map((row) => [row.kind, row.text]),
		[
			["context", "a"],
			["remove", "b"],
			["add", "x"],
			["context", "c"],
			["add", "d"],
		],
	);
});

test("computeLineDiff handles empty inputs and identical content", () => {
	assert.deepEqual(computeLineDiff("", ""), []);
	assert.deepEqual(
		computeLineDiff("", "hello\nworld").map((row) => row.kind),
		["add", "add"],
	);
	assert.deepEqual(
		computeLineDiff("same\nlines", "same\nlines").map((row) => row.kind),
		["context", "context"],
	);
});
