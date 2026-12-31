import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createLessonSession, transitionLesson } from "../src/core/learning-session.ts";
import {
	deriveRoadmapLessonProgress,
	nextRecommendedLesson,
	validateSourceRoadmap,
	type SourceRoadmap,
} from "../src/core/source-library.ts";
import { SourceLibraryStore } from "../src/store/source-library.ts";

const dataDir = mkdtempSync(join(tmpdir(), "lh-source-redesign-"));
process.env.LH_DATA_DIR = dataDir;
process.env.LH_AUTH_FILE = join(dataDir, "auth.json");
process.env.OPENROUTER_API_KEY = "isolated-presence-only";

after(() => {
	rmSync(dataDir, { recursive: true, force: true });
});

function postAction(body: Record<string, unknown>) {
	return new Request("http://localhost/api/source-library", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}

test("pure lesson progress derivation and nextRecommendedLesson ordering", () => {
	const lessons: SourceRoadmap["lessons"] = [
		{ id: "l1", title: "Basics", summary: "Intro", objectives: ["Obj A", "Obj B"], passageIds: ["p1"] },
		{ id: "l2", title: "Routing", summary: "Routes", objectives: ["Obj C", "Obj D"], passageIds: ["p1"] },
		{ id: "l3", title: "Security", summary: "TLS", objectives: ["Obj E"], passageIds: ["p1"] },
	];
	const roadmap: SourceRoadmap = {
		lessons,
		edges: [
			{ from: "l1", to: "l2" },
			{ from: "l2", to: "l3" },
		],
	};

	const notStarted = deriveRoadmapLessonProgress(lessons[0]!, null, undefined, false);
	assert.equal(notStarted.status, "not-started");
	assert.equal(notStarted.totalObjectives, 2);
	assert.equal(notStarted.masteredObjectives, 0);
	assert.equal(notStarted.gapsCount, 0);
	assert.equal(notStarted.canContinue, false);
	assert.equal(notStarted.canRestart, false);

	const deletedRestart = deriveRoadmapLessonProgress(lessons[0]!, null, undefined, true);
	assert.equal(deletedRestart.status, "not-started");
	assert.equal(deletedRestart.canContinue, false);
	assert.equal(deletedRestart.canRestart, true);

	// Advance a real session through outline -> explanation -> grill -> review-gaps -> complete
	let s1 = createLessonSession("chat-1", "guided");
	s1 = transitionLesson(s1, { type: "finish-diagnostic" });
	s1 = transitionLesson(s1, {
		type: "set-outline",
		sections: [
			{
				id: "sec-1",
				title: "Foundations",
				objectives: [
					{ id: "o1", description: "Define A" },
					{ id: "o2", description: "Define B" },
				],
			},
		],
	});
	s1 = transitionLesson(s1, { type: "start-explanation" });
	const inProgress = deriveRoadmapLessonProgress(lessons[0]!, s1, "chat-1", true);
	assert.equal(inProgress.status, "in-progress");
	assert.equal(inProgress.phase, "explanation");
	assert.equal(inProgress.masteredObjectives, 0);
	assert.equal(inProgress.totalObjectives, 2);
	assert.equal(inProgress.gapsCount, 0);
	assert.equal(inProgress.canContinue, true);

	s1 = transitionLesson(s1, { type: "start-grill" });
	s1 = transitionLesson(s1, {
		type: "assess",
		evidence: { id: "e1", objectiveId: "o1", taskId: "t1", verdict: "demonstrated", reason: "Clear", assisted: false },
	});
	s1 = transitionLesson(s1, {
		type: "assess",
		evidence: { id: "e2", objectiveId: "o2", taskId: "t2", verdict: "gap", reason: "Missed key detail", assisted: false },
	});
	s1 = transitionLesson(s1, { type: "finish-grill" });
	assert.equal(s1.phase, "review-gaps");
	const reviewGaps = deriveRoadmapLessonProgress(lessons[0]!, s1, "chat-1", true);
	assert.equal(reviewGaps.status, "review-gaps");
	assert.equal(reviewGaps.masteredObjectives, 1);
	assert.equal(reviewGaps.totalObjectives, 2);
	assert.equal(reviewGaps.gapsCount, 1);

	// Assisted demonstration should NOT count as mastered
	s1 = transitionLesson(s1, { type: "start-grill" });
	s1 = transitionLesson(s1, {
		type: "assess",
		evidence: { id: "e3", objectiveId: "o2", taskId: "t3", verdict: "demonstrated", reason: "With hint", assisted: true },
	});
	const assisted = deriveRoadmapLessonProgress(lessons[0]!, s1, "chat-1", true);
	assert.equal(assisted.masteredObjectives, 1);
	assert.equal(assisted.gapsCount, 1);
	assert.equal(assisted.status, "review-gaps");

	// Fresh unassisted demonstration completes the lesson
	s1 = transitionLesson(s1, {
		type: "assess",
		evidence: { id: "e4", objectiveId: "o2", taskId: "t4", verdict: "demonstrated", reason: "Solid", assisted: false },
	});
	s1 = transitionLesson(s1, { type: "finish-grill" });
	assert.equal(s1.phase, "complete");
	const complete = deriveRoadmapLessonProgress(lessons[0]!, s1, "chat-1", true);
	assert.equal(complete.status, "complete");
	assert.equal(complete.masteredObjectives, 2);
	assert.equal(complete.totalObjectives, 2);
	assert.equal(complete.gapsCount, 0);

	// Next recommended lesson follows priority: review-gaps > in-progress > prereq-ready not-started
	assert.equal(nextRecommendedLesson(roadmap, { l1: complete, l2: notStarted, l3: notStarted })?.id, "l2");
	assert.equal(nextRecommendedLesson(roadmap, { l1: complete, l2: { ...inProgress, lessonId: "l2" }, l3: { ...reviewGaps, lessonId: "l3" } })?.id, "l3");
	assert.equal(
		nextRecommendedLesson(roadmap, {
			l1: complete,
			l2: { ...complete, lessonId: "l2" },
			l3: { ...complete, lessonId: "l3" },
		}),
		null,
	);
});

test("store rename, updateMeta, duplicate (with originals), and delete", () => {
	const storeDir = mkdtempSync(join(tmpdir(), "lh-source-store-"));
	try {
		const store = new SourceLibraryStore(join(storeDir, "source-library.sqlite"));
		const created = store.create("Distributed Systems");
		const originalBytes = new TextEncoder().encode("Raft consensus notes");
		store.saveOriginal("src-1", originalBytes);
		const locked = store.save(
			{
				...created,
				lockedAt: new Date().toISOString(),
				sources: [
					{
						id: "src-1",
						name: "Raft.md",
						kind: "file",
						createdAt: new Date().toISOString(),
						passages: [{ id: "src-1:1", location: "Raft.md · characters 1–20", text: "Raft consensus notes" }],
					},
				],
				roadmap: {
					lessons: [
						{
							id: "raft",
							title: "Raft Leader Election",
							summary: "Understand leader election.",
							objectives: ["Explain terms", "Explain vote safety"],
							passageIds: ["src-1:1"],
						},
					],
					edges: [],
				},
				lessonIds: { raft: "existing-chat-id" },
			},
			created.revision,
		);

		const renamed = store.rename(locked.id, "  Distributed Systems 101  ", locked.revision);
		assert.equal(renamed.title, "Distributed Systems 101");
		assert.equal(renamed.lockedAt, locked.lockedAt);

		const metaUpdated = store.updateMeta(renamed.id, { pinned: true, archived: true }, renamed.revision);
		assert.equal(metaUpdated.pinned, true);
		assert.equal(metaUpdated.archived, true);

		const duplicate = store.duplicate(metaUpdated.id);
		assert.notEqual(duplicate.id, metaUpdated.id);
		assert.equal(duplicate.title, "Distributed Systems 101 (copy)");
		assert.equal(duplicate.lockedAt, null);
		assert.deepEqual(duplicate.lessonIds, {});
		assert.equal(duplicate.sources.length, 1);
		assert.notEqual(duplicate.sources[0]!.id, "src-1");
		assert.notEqual(duplicate.sources[0]!.passages[0]!.id, "src-1:1");
		assert.ok(duplicate.roadmap);
		assert.equal(duplicate.roadmap.lessons[0]!.passageIds[0], duplicate.sources[0]!.passages[0]!.id);
		validateSourceRoadmap(duplicate.roadmap, duplicate.sources);

		// Originals blob is copied independently under the duplicated source id
		const dupOriginal = store.getOriginal(duplicate.sources[0]!.id);
		assert.ok(dupOriginal);
		assert.deepEqual(Array.from(dupOriginal), Array.from(originalBytes));

		// Deleting the original goal removes its own originals blob without affecting the duplicate
		store.delete(metaUpdated.id, metaUpdated.revision);
		assert.throws(() => store.get(metaUpdated.id), /not found/i);
		assert.equal(store.getOriginal("src-1"), undefined);
		assert.deepEqual(Array.from(store.getOriginal(duplicate.sources[0]!.id)!), Array.from(originalBytes));
	} finally {
		rmSync(storeDir, { recursive: true, force: true });
	}
});

test("server snapshot computes real lessonProgress and enforces lock invariants across lifecycle actions", async () => {
	const { sourceLibraryAction, sourceLibrarySnapshot, lessonSourceMaterial } = await import("../src/server/source-library.ts");
	const { writeSettings } = await import("../src/store/settings.ts");
	const { chatStore } = await import("../src/store/chats.ts");
	const { learningWorkspace } = await import("../src/server/learning-workspace.ts");

	const slot = { model: { provider: "openrouter", id: "z-ai/glm-5.3-flash" } };
	writeSettings({ version: 1, models: { strong: slot, cheap: slot, vision: slot } });

	// Create goal via API and seed a locked 4-lesson roadmap directly in the backing DB
	const createdRes = await sourceLibraryAction(postAction({ action: "create", title: "Compilers" }));
	assert.equal(createdRes.status, 200);
	const { selected: goalId } = await createdRes.json();

	const directStore = new SourceLibraryStore(join(dataDir, "source-library.sqlite"));
	const base = directStore.get(goalId);
	const passage = { id: "comp:1", location: "Ch 1", text: "Lexers turn text into tokens." };
	directStore.saveOriginal("comp", new TextEncoder().encode(passage.text));
	const lessons: SourceRoadmap["lessons"] = [
		{ id: "lex", title: "Lexing", summary: "Tokenize input.", objectives: ["Tokenize"], passageIds: [passage.id] },
		{ id: "parse", title: "Parsing", summary: "Build AST.", objectives: ["Build AST", "Handle precedence"], passageIds: [passage.id] },
		{ id: "sem", title: "Semantics", summary: "Resolve scopes.", objectives: ["Bind symbols", "Check scopes"], passageIds: [passage.id] },
		{ id: "typecheck", title: "Type checking", summary: "Check types.", objectives: ["Infer types"], passageIds: [passage.id] },
		{ id: "codegen", title: "Codegen", summary: "Emit IR.", objectives: ["Emit IR"], passageIds: [passage.id] },
	];
	const locked = directStore.save(
		{
			...base,
			lockedAt: new Date().toISOString(),
			sources: [{ id: "comp", name: "Dragon Notes", kind: "text", createdAt: new Date().toISOString(), passages: [passage] }],
			roadmap: {
				lessons,
				edges: [
					{ from: "lex", to: "parse" },
					{ from: "parse", to: "sem" },
					{ from: "sem", to: "typecheck" },
					{ from: "typecheck", to: "codegen" },
				],
			},
		},
		base.revision,
	);

	// Lock invariants: add, remove, setRole, setFocus, generate, cancel, lock MUST be rejected on locked goals
	for (const blocked of [
		{ action: "add", id: goalId, revision: locked.revision, text: "More text" },
		{ action: "remove", id: goalId, revision: locked.revision, sourceId: "comp" },
		{ action: "setRole", id: goalId, revision: locked.revision, sourceId: "comp", role: "outline" },
		{ action: "setFocus", id: goalId, revision: locked.revision, focus: "Focus on parsing" },
		{ action: "generate", id: goalId, revision: locked.revision },
		{ action: "cancel", id: goalId, revision: locked.revision },
		{ action: "lock", id: goalId, revision: locked.revision },
	]) {
		const res = await sourceLibraryAction(postAction(blocked));
		assert.equal(res.status, 400, `Expected 400 for locked action ${blocked.action}`);
	}

	// Start 4 lessons: lex (complete), parse (review-gaps), sem (in-progress), typecheck (deleted -> restart), leave codegen unstarted
	let currentRev = directStore.get(goalId).revision;
	const startLesson = async (lessonId: string) => {
		const res = await sourceLibraryAction(postAction({ action: "start", id: goalId, revision: currentRev, lessonId, mode: "guided" }));
		assert.equal(res.status, 200);
		const json = await res.json();
		currentRev = directStore.get(goalId).revision;
		return json.chatId as string;
	};

	const lexChat = await startLesson("lex");
	const parseChat = await startLesson("parse");
	const semChat = await startLesson("sem");
	const typeChat = await startLesson("typecheck");

	// Mutate lesson sessions in learningWorkspace to test every status
	const ws = learningWorkspace();
	const runActions = (chatId: string, actions: Parameters<typeof transitionLesson>[1][]) => {
		for (const action of actions) {
			const rev = ws.get(chatId)!.revision;
			ws.apply(chatId, rev, action);
		}
	};

	// lex -> complete
	runActions(lexChat, [
		{ type: "finish-diagnostic" },
		{ type: "set-outline", sections: [{ id: "s1", title: "Tokens", objectives: [{ id: "o1", description: "Tokenize" }] }] },
		{ type: "start-explanation" },
		{ type: "start-grill" },
		{ type: "assess", evidence: { id: "ev1", objectiveId: "o1", taskId: "t1", verdict: "demonstrated", reason: "Correct", assisted: false } },
		{ type: "finish-grill" },
	]);

	// parse -> review-gaps (1 mastered, 1 gap)
	runActions(parseChat, [
		{ type: "finish-diagnostic" },
		{
			type: "set-outline",
			sections: [
				{
					id: "s1",
					title: "AST",
					objectives: [
						{ id: "o1", description: "Build AST" },
						{ id: "o2", description: "Precedence" },
					],
				},
			],
		},
		{ type: "start-explanation" },
		{ type: "start-grill" },
		{ type: "assess", evidence: { id: "ev1", objectiveId: "o1", taskId: "t1", verdict: "demonstrated", reason: "Good", assisted: false } },
		{ type: "assess", evidence: { id: "ev2", objectiveId: "o2", taskId: "t2", verdict: "gap", reason: "Needs practice", assisted: false } },
		{ type: "finish-grill" },
	]);

	// sem -> in-progress (1 of 2 objectives mastered during grill, no gaps)
	runActions(semChat, [
		{ type: "finish-diagnostic" },
		{
			type: "set-outline",
			sections: [
				{
					id: "s1",
					title: "Scopes",
					objectives: [
						{ id: "o1", description: "Bind symbols" },
						{ id: "o2", description: "Check scopes" },
					],
				},
			],
		},
		{ type: "start-explanation" },
		{ type: "start-grill" },
		{ type: "assess", evidence: { id: "ev1", objectiveId: "o1", taskId: "t1", verdict: "demonstrated", reason: "Solid", assisted: false } },
	]);

	// typecheck -> delete its chat to verify restart state
	assert.equal(chatStore.deleteChat(typeChat), true);

	// Inspect snapshot
	const snapJson = await sourceLibrarySnapshot().json();
	const goalSnap = snapJson.goals.find((g: { id: string }) => g.id === goalId);
	assert.ok(goalSnap);
	assert.equal(goalSnap.lessonProgress.lex.status, "complete");
	assert.equal(goalSnap.lessonProgress.lex.masteredObjectives, 1);
	assert.equal(goalSnap.lessonProgress.lex.totalObjectives, 1);
	assert.equal(goalSnap.lessonProgress.lex.canContinue, true);

	assert.equal(goalSnap.lessonProgress.parse.status, "review-gaps");
	assert.equal(goalSnap.lessonProgress.parse.masteredObjectives, 1);
	assert.equal(goalSnap.lessonProgress.parse.totalObjectives, 2);
	assert.equal(goalSnap.lessonProgress.parse.gapsCount, 1);
	assert.equal(goalSnap.lessonProgress.parse.canContinue, true);

	assert.equal(goalSnap.lessonProgress.sem.status, "in-progress");
	assert.equal(goalSnap.lessonProgress.sem.phase, "grill");
	assert.equal(goalSnap.lessonProgress.sem.masteredObjectives, 1);
	assert.equal(goalSnap.lessonProgress.sem.totalObjectives, 2);
	assert.equal(goalSnap.lessonProgress.sem.gapsCount, 0);
	assert.equal(goalSnap.lessonProgress.sem.canContinue, true);

	assert.equal(goalSnap.lessonProgress.typecheck.status, "not-started");
	assert.equal(goalSnap.lessonProgress.typecheck.canRestart, true);
	assert.equal(goalSnap.lessonProgress.typecheck.canContinue, false);
	assert.deepEqual(goalSnap.restartLessonIds, ["typecheck"]);

	assert.equal(goalSnap.lessonProgress.codegen.status, "not-started");
	assert.equal(goalSnap.lessonProgress.codegen.canRestart, false);
	assert.equal(goalSnap.lessonProgress.codegen.canContinue, false);

	// Lifecycle actions on LOCKED goal: rename, meta, duplicate, delete all succeed
	const renameRes = await sourceLibraryAction(postAction({ action: "rename", id: goalId, revision: currentRev, title: "Compilers II" }));
	assert.equal(renameRes.status, 200);
	currentRev = directStore.get(goalId).revision;
	assert.equal(directStore.get(goalId).title, "Compilers II");

	const metaRes = await sourceLibraryAction(postAction({ action: "meta", id: goalId, revision: currentRev, pinned: true, archived: false }));
	assert.equal(metaRes.status, 200);
	currentRev = directStore.get(goalId).revision;
	assert.equal(directStore.get(goalId).pinned, true);
	assert.equal(directStore.get(goalId).archived, false);

	const dupRes = await sourceLibraryAction(postAction({ action: "duplicate", id: goalId }));
	assert.equal(dupRes.status, 200);
	const dupJson = await dupRes.json();
	const dupGoal = dupJson.goals.find((g: { id: string }) => g.id === dupJson.selected);
	assert.ok(dupGoal);
	assert.equal(dupGoal.title, "Compilers II (copy)");
	assert.equal(dupGoal.lockedAt, null);
	assert.deepEqual(dupGoal.lessonIds, {});

	// Delete the locked goal: succeeds without breaking existing chats or their lessonSourceMaterial
	const delRes = await sourceLibraryAction(postAction({ action: "delete", id: goalId, revision: currentRev }));
	assert.equal(delRes.status, 200);
	assert.ok(chatStore.getChat(lexChat));
	assert.ok(lessonSourceMaterial(lexChat));
});

test("server setRole, setFocus, cancel, cache cleanup, and source budget limits", async () => {
	const { sourceLibraryAction, sourceLibrarySnapshot } = await import("../src/server/source-library.ts");
	const { startRoadmapJob, hasRoadmapJob } = await import("../src/server/source-roadmap-jobs.ts");
	const { SOURCE_LIMITS } = await import("../src/core/source-structure.ts");

	const created = await (await sourceLibraryAction(postAction({ action: "create", title: "C++" }))).json();
	const goalId = created.selected as string;
	const store = new SourceLibraryStore(join(dataDir, "source-library.sqlite"));

	// Add a source, set focus, seed a draft roadmap + source_index cache
	let rev = store.get(goalId).revision;
	const addRes = await sourceLibraryAction(postAction({ action: "add", id: goalId, revision: rev, name: "Chapter 1.txt", text: "Functions basics." }));
	assert.equal(addRes.status, 200);
	let goal = store.get(goalId);
	const sourceId = goal.sources[0]!.id;
	assert.equal(goal.sources[0]!.role, "material");

	// setFocus stores trimmed note and preserves roadmap
	const draftRoadmap: SourceRoadmap = {
		lessons: [{ id: "l1", title: "Functions", summary: "Basics", objectives: ["Call functions"], passageIds: [goal.sources[0]!.passages[0]!.id] }],
		edges: [],
	};
	goal = store.save({ ...goal, roadmap: draftRoadmap }, goal.revision);
	const focusRes = await sourceLibraryAction(postAction({ action: "setFocus", id: goalId, revision: goal.revision, focus: "  Focus on pointers  " }));
	assert.equal(focusRes.status, 200);
	goal = store.get(goalId);
	assert.equal(goal.focus, "Focus on pointers");
	assert.ok(goal.roadmap);

	// Duplicating preserves focus
	const dup = store.duplicate(goalId);
	assert.equal(dup.focus, "Focus on pointers");

	// setRole updates role and clears draft roadmap
	const roleRes = await sourceLibraryAction(postAction({ action: "setRole", id: goalId, revision: goal.revision, sourceId, role: "outline" }));
	assert.equal(roleRes.status, 200);
	goal = store.get(goalId);
	assert.equal(goal.sources[0]!.role, "outline");
	assert.equal(goal.roadmap, null);

	// source_index cache round-trip + cleanup on remove
	store.saveSourceIndex(sourceId, 1, [{ topic: "Functions", detail: "Basics", passageIds: [goal.sources[0]!.passages[0]!.id] }]);
	assert.equal(store.getSourceIndex(sourceId, 1)?.length, 1);
	const remRes = await sourceLibraryAction(postAction({ action: "remove", id: goalId, revision: goal.revision, sourceId }));
	assert.equal(remRes.status, 200);
	assert.equal(store.getSourceIndex(sourceId, 1), undefined);

	// Active job appears in snapshot and cancel aborts it cleanly
	goal = store.get(goalId);
	goal = store.save({ ...goal, status: "generating", message: "Working…" }, goal.revision);
	const job = startRoadmapJob(goalId, { mode: "deep", phase: "indexing", done: 3, total: 10 });
	const snap = await (await sourceLibrarySnapshot()).json();
	const activeSnap = snap.goals.find((g: { id: string }) => g.id === goalId);
	assert.deepEqual(activeSnap.job, { mode: "deep", phase: "indexing", done: 3, total: 10 });

	const cancelRes = await sourceLibraryAction(postAction({ action: "cancel", id: goalId, revision: goal.revision }));
	assert.equal(cancelRes.status, 200);
	assert.equal(job.cancelled, true);
	assert.equal(job.controller.signal.aborted, true);
	assert.equal(hasRoadmapJob(goalId), false);
	goal = store.get(goalId);
	assert.equal(goal.status, "ready");
	assert.match(goal.message, /cancelled/i);

	// Budget limit: 61st source refused; deep mode above 2000 passages refused
	const fullSources = Array.from({ length: SOURCE_LIMITS.maxSources }, (_, i) => ({
		id: `s-${i}`,
		name: `Doc ${i}.txt`,
		kind: "text" as const,
		createdAt: new Date().toISOString(),
		passages: [{ id: `s-${i}:1`, location: "P1", text: "ok" }],
	}));
	goal = store.save({ ...goal, sources: fullSources }, goal.revision);
	const overCountRes = await sourceLibraryAction(postAction({ action: "add", id: goalId, revision: goal.revision, name: "Extra.txt", text: "too many" }));
	assert.equal(overCountRes.status, 400);
	assert.match((await overCountRes.json()).error, /up to 60 sources/);

	const hugeSource = {
		id: "huge",
		name: "Huge.pdf",
		kind: "file" as const,
		createdAt: new Date().toISOString(),
		passages: Array.from({ length: SOURCE_LIMITS.deepMaxPassages + 1 }, (_, i) => ({ id: `huge:${i + 1}`, location: `Page ${i + 1}`, text: "x" })),
	};
	goal = store.save({ ...goal, sources: [hugeSource] }, goal.revision);
	const overDeepRes = await sourceLibraryAction(postAction({ action: "generate", id: goalId, revision: goal.revision, mode: "deep" }));
	assert.equal(overDeepRes.status, 400);
	assert.match((await overDeepRes.json()).error, /Deep read is limited to 2,000 pages/);
});
