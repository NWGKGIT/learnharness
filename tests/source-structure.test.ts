import assert from "node:assert/strict";
import { test } from "node:test";
import type { LearningSource } from "../src/core/source-library.ts";
import {
	buildMaterialMap,
	deepBatches,
	estimateCalls,
	guessSourceRole,
	normalizeLabel,
	outlineText,
	passagePage,
	recommendedMode,
	renderMaterialMap,
	sourceLimitProblem,
	SOURCE_LIMITS,
} from "../src/core/source-structure.ts";

function pdf(id: string, name: string, pages: string[], headings?: Array<{ title: string; page: number }>): LearningSource {
	return {
		id, name, kind: "file", createdAt: "2027-01-01T00:00:00.000Z", headings,
		passages: pages.map((text, i) => ({ id: `${id}:${i + 1}`, text, location: `Page ${i + 1} · characters 1–${text.length}` })),
	};
}

test("role guess reads course-material filenames", () => {
	assert.equal(guessSourceRole("Course outline 2026.pdf"), "outline");
	assert.equal(guessSourceRole("syllabus.md"), "outline");
	assert.equal(guessSourceRole("Computer_Programming_Mid_Exam-v4.pdf"), "practice");
	assert.equal(guessSourceRole("Lab Exercise _6.pdf"), "practice");
	assert.equal(guessSourceRole("Worksheet_pointer.pdf"), "practice");
	assert.equal(guessSourceRole("Chapter_Two_Pointers.pdf"), "material");
	assert.equal(guessSourceRole("Labyrinth algorithms.pdf"), "material");
});

test("label normalization collapses continuation slides only", () => {
	assert.equal(normalizeLabel("Basic concept of pointers cont\u2019d (2)"), normalizeLabel("Basic concept of pointers"));
	assert.equal(normalizeLabel("Dereference pointers (cont.)"), "dereference pointers");
	assert.notEqual(normalizeLabel("Chapter 2"), normalizeLabel("Chapter 3"));
});

test("passage pages come from the field or the legacy location", () => {
	assert.equal(passagePage({ id: "a", text: "", location: "Page 12 · characters 1–4" }), 12);
	assert.equal(passagePage({ id: "a", text: "", location: "x", page: 3 }), 3);
	assert.equal(passagePage({ id: "a", text: "", location: "notes.md · characters 1–4" }), undefined);
});

test("material map collapses bookmarked slides into topic sections with short refs", () => {
	const deck = pdf("deck", "Chapter_Two_Pointers.pdf",
		["Chapter Two", "Basic concept of pointers\nA pointer holds an address.", "More basics", "Declaring pointers\nint* p;", "Slide body"],
		[{ title: "Chapter Two", page: 1 }, { title: "Basic concept of pointers", page: 2 }, { title: "Basic concept of pointers cont\u2019d", page: 3 }, { title: "Declaring pointers", page: 4 }, { title: "Slide 5", page: 5 }]);
	const outline = pdf("outline", "Course outline 2026.pdf", ["Week 1 Functions\nWeek 2 Pointers"]);
	const map = buildMaterialMap([outline, deck]);
	const sections = map.sources[1]!.sections;
	assert.deepEqual(sections.map((s) => [s.ref, s.title, s.pages]), [
		["S2", "Chapter Two", [1, 1]],
		["S3", "Basic concept of pointers", [2, 3]],
		["S4", "Declaring pointers", [4, 4]],
		["S5", "Slide body", [5, 5]],
	]);
	assert.deepEqual(map.refs.get("S3"), ["deck:2", "deck:3"]);
	assert.equal(sections[1]!.preview, "A pointer holds an address.");
	assert.deepEqual(map.refs.get("S1"), ["outline:1"]);
	assert.match(renderMaterialMap(map), /S3 \(p2-3\): Basic concept of pointers — A pointer/);
	assert.match(outlineText([outline, deck]), /Week 2 Pointers/);
});

test("pages without bookmarks are labelled by their first line, text by Markdown headings", () => {
	const plain = pdf("w", "Worksheet.pdf", ["Question 1\nWrite a function", "Question 1\ncontinued", "Question 2\nPointers"]);
	assert.deepEqual(buildMaterialMap([plain]).sources[0]!.sections.map((s) => s.title), ["Question 1", "Question 2"]);
	const notes: LearningSource = { id: "n", name: "notes.md", kind: "file", createdAt: "", passages: [
		{ id: "n:1", text: "# Streams\nifstream reads", location: "notes.md · characters 1–2400" },
		{ id: "n:2", text: "more about streams", location: "notes.md · characters 2401–4800" },
		{ id: "n:3", text: "## Binary files\nwrite()", location: "notes.md · characters 4801–7200" },
	] };
	const sections = buildMaterialMap([notes]).sources[0]!.sections;
	assert.deepEqual(sections.map((s) => [s.title, s.passageIds]), [["Streams", ["n:1", "n:2"]], ["Binary files", ["n:3"]]]);
});

test("mode, estimate, batching and limits follow the size budget", () => {
	const small = pdf("s", "notes.pdf", ["a".repeat(1000), "b".repeat(1000)]);
	const big = pdf("b", "book.pdf", Array.from({ length: 80 }, () => "c".repeat(2400)));
	assert.equal(recommendedMode([small]), "deep");
	assert.equal(recommendedMode([big]), "skim");
	assert.equal(deepBatches(big.passages).length, 5);
	assert.equal(estimateCalls([small, big], "skim"), 1);
	assert.equal(estimateCalls([small, big], "deep"), 1 + 1 + deepBatches(big.passages).length);
	assert.equal(estimateCalls([small, big], "deep", new Set(["b"])), 2);
	assert.equal(sourceLimitProblem([small]), null);
	const many = Array.from({ length: SOURCE_LIMITS.maxSources }, (_, i) => pdf(`m${i}`, "x.pdf", ["x"]));
	assert.match(sourceLimitProblem(many, small) ?? "", /up to 60 sources/);
});
