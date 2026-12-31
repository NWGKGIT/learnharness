import assert from "node:assert/strict";
import { test } from "node:test";
import { extractPdfHeadings, ingestSource, joinPdfTextItems, type PdfTextLike } from "../src/server/source-ingestion.ts";

test("joinPdfTextItems keeps letter-spaced glyphs joined while preserving word gaps and newlines", () => {
	// Fixture modeled on pdfjs output from a Word-exported PDF ("Course Title Computer Programming II").
	const items: PdfTextLike[] = [
		{ str: "C", transform: [11, 0, 0, 11, 82.8, 689], width: 7.9, height: 11, hasEOL: false },
		{ str: "ourse", transform: [11, 0, 0, 11, 90.7, 689], width: 25.6, height: 11, hasEOL: false },
		{ str: " ", transform: [11, 0, 0, 11, 116.3, 689], width: 2.8, height: 0, hasEOL: false },
		{ str: "T", transform: [11, 0, 0, 11, 119.1, 689], width: 7.3, height: 11, hasEOL: false },
		{ str: "i", transform: [11, 0, 0, 11, 126.4, 689], width: 3.0, height: 11, hasEOL: false },
		{ str: "t", transform: [11, 0, 0, 11, 129.5, 689], width: 3.7, height: 11, hasEOL: false },
		{ str: "l", transform: [11, 0, 0, 11, 133.2, 689], width: 3.0, height: 11, hasEOL: false },
		{ str: "e", transform: [11, 0, 0, 11, 136.3, 689], width: 4.9, height: 11, hasEOL: false },
		// Gap without explicit space item (table cell / column jump):
		{ str: "Computer", transform: [11, 0, 0, 11, 174.9, 689], width: 48, height: 11, hasEOL: false },
		{ str: "Programming", transform: [11, 0, 0, 11, 228.0, 689], width: 65, height: 11, hasEOL: true },
		{ str: "Module", transform: [11, 0, 0, 11, 82.8, 669.4], width: 35, height: 11, hasEOL: false },
		{ str: "Title", transform: [11, 0, 0, 11, 124.0, 669.4], width: 22, height: 11, hasEOL: false },
	];
	assert.equal(joinPdfTextItems(items), "Course Title Computer Programming\nModule Title");
});

test("joinPdfTextItems starts a new line when y shifts without hasEOL", () => {
	const items: PdfTextLike[] = [
		{ str: "Line one", transform: [12, 0, 0, 12, 50, 700], width: 50, height: 12, hasEOL: false },
		{ str: "Line two", transform: [12, 0, 0, 12, 50, 680], width: 50, height: 12, hasEOL: false },
	];
	assert.equal(joinPdfTextItems(items), "Line one\nLine two");
});

test("ingestSource guesses role from filename and extractPdfHeadings returns [] for non-PDFs", async () => {
	const outline = await ingestSource({ text: "Week 1: Functions\nWeek 2: Pointers", name: "Course outline.txt" });
	assert.equal(outline.source.role, "outline");
	const lab = await ingestSource({ text: "Exercise 1: write swap()", name: "Lab Exercise 2.txt" });
	assert.equal(lab.source.role, "practice");
	const notes = await ingestSource({ text: "Pointers hold memory addresses.", name: "Pointers.md" });
	assert.equal(notes.source.role, "material");
	assert.deepEqual(await extractPdfHeadings(new TextEncoder().encode("not a pdf")), []);
});
