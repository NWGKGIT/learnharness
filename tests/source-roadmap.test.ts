import assert from "node:assert/strict";
import { test } from "node:test";
import { createFauxCore, fauxAssistantMessage, fauxToolCall, type FauxResponseStep, type ToolCall } from "@earendil-works/pi-ai";
import type { PiEngine } from "../src/agent/models.ts";
import { generateSourceRoadmap } from "../src/agent/source-roadmap.ts";
import { SOURCE_INDEX_VERSION, type IndexedTopic, type SourceIndexCache } from "../src/agent/source-roadmap-deep.ts";
import type { LearningSource, RoadmapJobProgress, SourceGoal } from "../src/core/source-library.ts";

function fauxEngine(steps: FauxResponseStep[]): PiEngine {
	const faux = createFauxCore({});
	faux.setResponses(steps);
	return { model: faux.getModel(), streamFn: faux.streamSimple };
}

function toolReply(name: string, input: unknown) {
	return fauxAssistantMessage(
		[fauxToolCall(name, input as ToolCall["arguments"], { id: `${name}-call` })],
		{ stopReason: "toolUse" },
	);
}

function makeSource(id: string, name: string, pages: string[], role?: LearningSource["role"]): LearningSource {
	return {
		id,
		name,
		kind: "file",
		role,
		createdAt: "2027-01-01T00:00:00.000Z",
		passages: pages.map((text, i) => ({
			id: `${id}:${i + 1}`,
			text,
			page: i + 1,
			location: `Page ${i + 1} · characters 1–${text.length}`,
		})),
	};
}

function makeGoal(sources: LearningSource[], focus?: string): SourceGoal {
	return {
		id: "goal-1",
		title: "C++ Programming II",
		revision: 1,
		sources,
		roadmap: null,
		lockedAt: null,
		status: "ready",
		message: "",
		lessonIds: {},
		...(focus ? { focus } : {}),
	};
}

function memoryCache(): SourceIndexCache & { map: Map<string, IndexedTopic[]> } {
	const map = new Map<string, IndexedTopic[]>();
	return {
		map,
		get: (sourceId, version) => map.get(`${sourceId}:v${version}`),
		set: (sourceId, version, topics) => { map.set(`${sourceId}:v${version}`, topics); },
	};
}

test("skim mode makes one model call with outline + focus + short refs and expands passage IDs", async () => {
	const outline = makeSource("out", "Course outline 2026.pdf", ["Week 1: Functions\nWeek 2: Pointers"], "outline");
	const ch = makeSource("ch1", "Chapter_Two_Pointers.pdf", ["Basic pointers\nA pointer stores an address.", "Basic pointers cont\u2019d\nint* p = &x;"], "material");
	const lab = makeSource("lab1", "Worksheet_pointer.pdf", ["Exercise 1\nSwap two ints using pointers."], "practice");
	const goal = makeGoal([outline, ch, lab], "Skip appendices; focus on pointer arithmetic.");

	let calls = 0;
	let capturedPrompt = "";
	let capturedSystem = "";
	const progress: RoadmapJobProgress[] = [];

	const engine = fauxEngine([
		(context) => {
			calls++;
			capturedSystem = context.systemPrompt || String(context.messages[0]?.content ?? "");
			const allContent = context.messages.map((m) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n");
			capturedPrompt = allContent;
			return toolReply("submit_roadmap", {
				lessons: [
					{
						id: "pointers",
						title: "Pointers basics",
						summary: "Use pointers and references in C++.",
						objectives: ["Declare and dereference pointers", "Swap values via pointers"],
						refs: ["S2", "S3"],
					},
				],
				edges: [],
			});
		},
	]);

	const roadmap = await generateSourceRoadmap(goal, engine, {
		mode: "skim",
		onProgress: (p) => progress.push(p),
	});

	assert.equal(calls, 1);
	assert.match(capturedSystem, /course outline/i);
	assert.match(capturedSystem, /focus note/i);
	assert.match(capturedPrompt, /Skip appendices; focus on pointer arithmetic\./);
	assert.match(capturedPrompt, /Week 2: Pointers/);
	assert.match(capturedPrompt, /S2 \(p1-2\): Basic pointers/);
	assert.deepEqual(roadmap.lessons[0]!.passageIds, ["ch1:1", "ch1:2", "lab1:1"]);
	assert.deepEqual(progress, [{ mode: "skim", phase: "roadmap", done: 0, total: 1 }]);
});

test("deep mode indexes non-outline sources in parallel with short aliases and reuses cache on rerun", async () => {
	const outline = makeSource("out", "Course outline.pdf", ["Week 1: Functions\nWeek 2: Pointers\nWeek 3: Files"], "outline");
	const s1 = makeSource("s1", "Chapter_1_Functions.pdf", ["Functions basics", "Pass by reference"], "material");
	const s2 = makeSource("s2", "Chapter_2_Pointers.pdf", ["Pointer syntax", "Pointer arithmetic"], "material");
	const s3 = makeSource("s3", "Chapter_3_Files.pdf", ["ifstream and ofstream"], "material");
	const s4 = makeSource("s4", "Worksheet_pointers.pdf", ["Lab: swap two numbers"], "practice");
	const goal = makeGoal([outline, s1, s2, s3, s4]);
	const cache = memoryCache();
	const progress: RoadmapJobProgress[] = [];

	let active = 0;
	let peakConcurrency = 0;
	let indexCalls = 0;
	let roadmapCalls = 0;

	const makeStep = (): FauxResponseStep => async (context) => {
		const prompt = context.messages
			.map((m) => typeof m.content === "string" ? m.content : m.content.map((b) => "text" in b ? b.text : "").join("\n"))
			.join("\n");
		const isRoadmap = prompt.includes("Submit submit_roadmap.");
		if (isRoadmap) {
			roadmapCalls++;
			return toolReply("submit_roadmap", {
				lessons: [
					{
						id: "funcs",
						title: "Functions",
						summary: "Define and invoke functions.",
						objectives: ["Pass by value vs reference"],
						refs: ["O1", "T1"],
					},
					{
						id: "ptrs",
						title: "Pointers",
						summary: "Work with memory addresses.",
						objectives: ["Dereference pointers"],
						refs: ["T2", "T4"],
					},
				],
				edges: [{ from: "funcs", to: "ptrs" }],
			});
		}
		indexCalls++;
		active++;
		peakConcurrency = Math.max(peakConcurrency, active);
		await new Promise((r) => setTimeout(r, 15));
		active--;
		// Verify short aliases P1 are used instead of UUIDs.
		assert.match(prompt, /"ref":"P1"/);
		return toolReply("index_material", {
			topics: [{ topic: "Core concept", detail: "Key mechanics from this source.", refs: ["P1"] }],
		});
	};

	const engine1 = fauxEngine([makeStep(), makeStep(), makeStep(), makeStep(), makeStep()]);
	const roadmap1 = await generateSourceRoadmap(goal, engine1, {
		mode: "deep",
		cache,
		onProgress: (p) => progress.push(p),
	});

	assert.equal(indexCalls, 4); // outline skipped, 4 non-outline sources indexed
	assert.equal(roadmapCalls, 1);
	assert.equal(peakConcurrency, 3); // 3-wide worker pool
	assert.equal(cache.map.size, 4);
	assert.ok(cache.get("s1", SOURCE_INDEX_VERSION));
	assert.deepEqual(roadmap1.lessons[0]!.passageIds, ["out:1", "s1:1"]);
	assert.deepEqual(roadmap1.lessons[1]!.passageIds, ["s2:1", "s4:1"]);
	assert.equal(progress[0]!.phase, "indexing");
	assert.equal(progress.at(-1)!.phase, "roadmap");

	// Second run with the same cache: 0 indexing calls, only 1 roadmap call.
	indexCalls = 0;
	roadmapCalls = 0;
	const engine2 = fauxEngine([makeStep()]);
	const roadmap2 = await generateSourceRoadmap(goal, engine2, { mode: "deep", cache });
	assert.equal(indexCalls, 0);
	assert.equal(roadmapCalls, 1);
	assert.equal(roadmap2.lessons.length, 2);
});

test("invalid short ref is rejected at validation and model can retry cleanly", async () => {
	const ch = makeSource("ch1", "Notes.pdf", ["Pointers overview"], "material");
	const goal = makeGoal([ch]);
	let attempts = 0;

	const engine = fauxEngine([
		() => {
			attempts++;
			return toolReply("submit_roadmap", {
				lessons: [{ id: "l1", title: "Pointers", summary: "Summary", objectives: ["Obj"], refs: ["S999"] }],
				edges: [],
			});
		},
		() => {
			attempts++;
			return toolReply("submit_roadmap", {
				lessons: [{ id: "l1", title: "Pointers", summary: "Summary", objectives: ["Obj"], refs: ["S1"] }],
				edges: [],
			});
		},
	]);

	const roadmap = await generateSourceRoadmap(goal, engine, { mode: "skim" });
	assert.equal(attempts, 2);
	assert.deepEqual(roadmap.lessons[0]!.passageIds, ["ch1:1"]);
});

test("aborting signal cancels generation with AbortError and refuses deep mode above passage cap", async () => {
	const ch = makeSource("ch1", "Notes.pdf", ["Pointers overview"], "material");
	const goal = makeGoal([ch]);
	const controller = new AbortController();
	controller.abort();

	const engine = fauxEngine([]);
	await assert.rejects(
		() => generateSourceRoadmap(goal, engine, { mode: "skim", signal: controller.signal }),
		(error: unknown) => error instanceof Error && error.name === "AbortError",
	);

	const huge = makeSource("big", "Giant.pdf", Array.from({ length: 2001 }, (_, i) => `Page ${i + 1}`), "material");
	await assert.rejects(
		() => generateSourceRoadmap(makeGoal([huge]), engine, { mode: "deep" }),
		/Deep read is limited to 2,000 pages/,
	);
});
