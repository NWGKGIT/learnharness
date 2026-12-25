import { test } from "node:test";
import assert from "node:assert/strict";
import {
	blocksToMarkdown,
	extractNoteOutline,
	plainNoteExcerpt,
	type NoteBlock,
	type NoteContent,
} from "../src/core/notes.ts";
import { NotesStore } from "../src/store/notes.ts";
import { notesAction } from "../src/server/notes.ts";

const baseContent: NoteContent = {
	title: "Memory Barriers",
	body: "## Overview\n\nAcquire and release semantics order memory operations.",
	concepts: ["Memory Ordering", "Acquire-Release"],
	links: [{ from: "Memory Ordering", to: "Acquire-Release" }],
	conflicts: [],
};

test("createPage creates a local note with history and respects optimistic revision", () => {
	const store = new NotesStore(":memory:");
	try {
		const created = store.createPage(
			{ ...baseContent, pinned: true, tags: [" Systems ", "systems", "Concurrency"] },
			0,
		);
		assert.equal(store.pages().length, 1);
		assert.equal(created.title, "Memory Barriers");
		assert.equal(created.pinned, true);
		assert.deepEqual(created.tags, ["Systems", "Concurrency"]);
		assert.deepEqual(created.origins, []);
		assert.equal(store.history()[0]!.reason, "Created note");
		assert.equal(store.history()[0]!.before, null);
		assert.equal(store.history()[0]!.after?.id, created.id);

		assert.throws(
			() => store.createPage({ ...baseContent, title: "Stale" }, 0),
			/Notes changed/,
		);
	} finally {
		store.close();
	}
});

test("updateMeta toggles pinned and tags cleanly while preserving existing note content", () => {
	const store = new NotesStore(":memory:");
	try {
		const page = store.createPage(baseContent, 0);
		assert.equal(page.pinned, undefined);
		assert.equal(page.tags, undefined);

		const pinned = store.updateMeta(page.id, { pinned: true }, store.revision());
		assert.equal(pinned.pinned, true);
		assert.equal(pinned.body, baseContent.body);
		assert.equal(store.history()[0]!.reason, "Pinned note");

		const tagged = store.updateMeta(
			page.id,
			{ tags: [" low-level ", "Low-Level", "cpu"] },
			store.revision(),
		);
		assert.equal(tagged.pinned, true);
		assert.deepEqual(tagged.tags, ["low-level", "cpu"]);
		assert.equal(store.history()[0]!.reason, "Updated note tags");

		const unpinned = store.updateMeta(page.id, { pinned: false }, store.revision());
		assert.equal(unpinned.pinned, false);
		assert.deepEqual(unpinned.tags, ["low-level", "cpu"]);
	} finally {
		store.close();
	}
});

test("bulkDelete atomically deletes multiple pages with recoverable history entries", () => {
	const store = new NotesStore(":memory:");
	try {
		const a = store.createPage({ ...baseContent, title: "Note A" }, store.revision());
		const b = store.createPage({ ...baseContent, title: "Note B" }, store.revision());
		const c = store.createPage({ ...baseContent, title: "Note C" }, store.revision());

		// Atomic rollback if any ID is missing.
		assert.throws(() => store.bulkDelete([a.id, "nonexistent"], store.revision()), /Note not found/);
		assert.equal(store.pages().length, 3);

		store.bulkDelete([a.id, b.id], store.revision());
		assert.deepEqual(store.pages().map((p) => p.id), [c.id]);

		const deletions = store.history().filter((h) => h.after === null);
		assert.equal(deletions.length, 2);
		// Recover one deleted note from history.
		store.undo(deletions[0]!.id, store.revision());
		assert.equal(store.pages().length, 2);
	} finally {
		store.close();
	}
});

test("edit preserves interactive blocks when explicitly provided and syncs cleanly", () => {
	const store = new NotesStore(":memory:");
	try {
		const initialBlocks: NoteBlock[] = [
			{ type: "heading", level: "2", text: "Acquire Semantics" },
			{ type: "prose", text: "Prevents later reads from moving before the load." },
			{ type: "code", language: "cpp", code: "x.load(std::memory_order_acquire);" },
			{ type: "callout", title: "Caveat", text: "Pairs with a release store." },
			{ type: "disclosure", title: "Hardware note", text: "x86 TSO provides acquire/release naturally." },
			{ type: "question", question: "Does acquire block earlier stores?", answer: "No, it prevents later accesses from moving earlier." },
		];
		const page = store.createPage(
			{ ...baseContent, blocks: initialBlocks, body: blocksToMarkdown(initialBlocks) },
			0,
		);

		const updatedBlocks: NoteBlock[] = [
			...initialBlocks.slice(0, 2),
			{ type: "prose", text: "Updated explanation of acquire semantics." },
		];
		const syncedBody = blocksToMarkdown(updatedBlocks);
		store.edit(
			page.id,
			{ ...baseContent, body: syncedBody, blocks: updatedBlocks },
			store.revision(),
		);

		const reloaded = store.page(page.id)!;
		assert.deepEqual(reloaded.blocks, updatedBlocks);
		assert.equal(reloaded.body, syncedBody);
	} finally {
		store.close();
	}
});

test("blocksToMarkdown, plainNoteExcerpt, and extractNoteOutline produce clean output", () => {
	const blocks: NoteBlock[] = [
		{ type: "heading", level: "2", text: "Fences" },
		{ type: "prose", text: "Use `atomic_thread_fence` sparingly." },
		{ type: "code", language: "rust", code: "let x = ```raw```;\nprintln!(\"{}\", x);" },
		{ type: "heading", level: "3", text: "Tradeoffs" },
		{ type: "callout", title: "Tip", text: "Prefer atomic operations over standalone fences." },
		{ type: "disclosure", title: "Details", text: "Fences establish synchronizes-with edges." },
		{ type: "question", question: "Why?", answer: "Clearer intent and better optimization." },
	];
	const md = blocksToMarkdown(blocks);
	assert.match(md, /^## Fences/m);
	assert.match(md, /^````rust/m); // Longer fence when code contains triple backticks
	assert.match(md, /^> \*\*Tip\*\*/m);
	assert.match(md, /\*\*Question:\*\* Why\?/);
	assert.match(md, /\*\*Answer:\*\* Clearer intent/);

	const excerpt = plainNoteExcerpt(md, 140);
	assert.ok(!excerpt.includes("```"));
	assert.ok(!excerpt.includes("##"));
	assert.ok(excerpt.includes("atomic_thread_fence"));

	const blockOutline = extractNoteOutline({ blocks, body: md });
	assert.deepEqual(blockOutline, [
		{ id: "note-heading-0", text: "Fences", level: 2 },
		{ id: "note-heading-1", text: "Tradeoffs", level: 3 },
	]);

	const mdOutline = extractNoteOutline({
		body: "## Intro\n\n```md\n## Not a heading\n```\n\n### Deep Dive\n",
	});
	assert.deepEqual(mdOutline, [
		{ id: "note-heading-0", text: "Intro", level: 2 },
		{ id: "note-heading-1", text: "Deep Dive", level: 3 },
	]);
});

test("notesAction handles create, meta, edit with blocks, and bulkDelete", async () => {
	const store = new NotesStore(":memory:");
	const post = (payload: unknown) =>
		notesAction(
			new Request("http://localhost/api/notes", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(payload),
			}),
			store,
		);

	try {
		const createRes = await post({
			action: "create",
			revision: 0,
			content: { ...baseContent, tags: ["concurrency"] },
		});
		assert.equal(createRes.status, 200);
		const afterCreate = await createRes.json();
		assert.equal(afterCreate.pages.length, 1);
		const firstId = afterCreate.pages[0].id as string;

		const metaRes = await post({
			action: "meta",
			id: firstId,
			revision: afterCreate.revision,
			pinned: true,
			tags: ["concurrency", "locks"],
		});
		assert.equal(metaRes.status, 200);
		const afterMeta = await metaRes.json();
		assert.equal(afterMeta.pages[0].pinned, true);
		assert.deepEqual(afterMeta.pages[0].tags, ["concurrency", "locks"]);

		const blocks: NoteBlock[] = [
			{ type: "heading", level: "2", text: "Summary" },
			{ type: "prose", text: "Block-backed content." },
		];
		const editRes = await post({
			action: "edit",
			id: firstId,
			revision: afterMeta.revision,
			content: {
				...baseContent,
				body: blocksToMarkdown(blocks),
				blocks,
			},
		});
		assert.equal(editRes.status, 200);
		const afterEdit = await editRes.json();
		assert.deepEqual(afterEdit.pages[0].blocks, blocks);
		assert.equal(afterEdit.pages[0].pinned, true); // Preserved across edit

		const secondRes = await post({
			action: "create",
			revision: afterEdit.revision,
			content: { ...baseContent, title: "Second Note" },
		});
		const afterSecond = await secondRes.json();
		assert.equal(afterSecond.pages.length, 2);

		const bulkRes = await post({
			action: "bulkDelete",
			ids: afterSecond.pages.map((p: { id: string }) => p.id),
			revision: afterSecond.revision,
		});
		assert.equal(bulkRes.status, 200);
		const afterBulk = await bulkRes.json();
		assert.equal(afterBulk.pages.length, 0);
		assert.ok(afterBulk.history.length >= 4);
	} finally {
		store.close();
	}
});
