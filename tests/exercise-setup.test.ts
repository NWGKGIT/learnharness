import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createLessonSession } from "../src/core/learning-session.ts";

test("missing pins, practice recovery, examples, unavailable submission and retry", async (t) => {
	const dir = await mkdtemp(path.join(tmpdir(), "lh-setup-"));
	const env = { path: process.env.PATH, data: process.env.LH_DATA_DIR };
	t.after(async () => {
		process.env.PATH = env.path;
		if (env.data) process.env.LH_DATA_DIR = env.data;
		else delete process.env.LH_DATA_DIR;
		await rm(dir, { recursive: true, force: true });
	});
	process.env.LH_DATA_DIR = dir;
	if (!process.env.LH_RUN_DOCKER_TESTS) {
		await writeFile(
			path.join(dir, "docker"),
			`#!/bin/sh
case "$1" in
image) echo sha256:${"a".repeat(64)} ;;
run) echo hello ;;
esac
`,
			{ mode: 0o755 },
		);
		process.env.PATH = dir + path.delimiter + process.env.PATH;
	}
	const { learningWorkspace } = await import("../src/server/learning-workspace.ts");
	const { currentCodingExercise, publishCodingExercise, resumeExercise } =
		await import("../src/server/coding-exercises.ts");
	const { runtimes } = await import("../src/server/runtimes.ts");
	const { startExercise, exerciseStatus } = await import("../src/server/exercises.ts");
	const store = learningWorkspace();
	t.after(() => store.close());
	const lessonId = "setup";
	let session = createLessonSession(lessonId, "strict");
	store.create(session);
	const source = 'print("hello")';
	const task = {
		taskId: "practice",
		language: "python" as const,
		objectiveIds: [],
		title: "Hello",
		instructions: "Print hello",
		starter: "",
		reference: "",
		tests: [],
	};
	const post = (body: unknown) =>
		new Request("http://localhost/", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
	await assert.rejects(publishCodingExercise(lessonId, task), /setup required/);
	const pending = await currentCodingExercise(lessonId).json();
	assert.equal(pending.setup, "python");
	assert.equal(pending.exercise, undefined);
	assert.equal((await runtimes(post({ language: "other", install: true }))).status, 400);
	const configured = await runtimes(post({ language: "python", install: false }));
	assert.equal(configured.status, 200);
	const practice = (await (await resumeExercise(lessonId, post({ id: pending.id }))).json()).exercise;
	assert.deepEqual(practice.tests, []);
	async function run(exerciseId: string, purpose: string) {
		const response = await startExercise(post({ lessonId, exerciseId, purpose, language: "python", source }));
		assert.equal(response.status, 202);
		let { run } = await response.json();
		for (let n = 0; run.status === "running" && n < 500; n++) {
			await delay(50);
			run = (await exerciseStatus(run.id).json()).run;
		}
		return run;
	}
	assert.equal((await run(practice.id, "submission")).stdout.trim(), "hello");
	session = store.apply(lessonId, session.revision, { type: "finish-diagnostic" });
	session = store.apply(lessonId, session.revision, {
		type: "set-outline",
		sections: [{ id: "s", title: "Output", objectives: [{ id: "o", description: "Write output" }] }],
		edges: [],
	});
	session = store.apply(lessonId, session.revision, { type: "start-explanation" });
	store.apply(lessonId, session.revision, { type: "start-grill" });
	assert.equal(store.currentExercise(lessonId), null);
	const graded = await publishCodingExercise(lessonId, {
		...task,
		taskId: "graded",
		objectiveIds: ["o"],
		reference: source,
		tests: [false, true].map((hidden) => ({
			id: String(hidden),
			label: "Output",
			stdin: "",
			expected: "hello",
			hidden,
		})),
	});
	assert.equal(graded.tests.length, 1);
	assert.equal((await run(graded.id, "examples")).results.length, 1);
	const pins = path.join(dir, "runners.json");
	await rename(pins, pins + ".bak");
	const failed = await run(graded.id, "submission");
	assert.equal(failed.status, "unavailable");
	assert.equal(failed.stage, "setup");
	assert.equal(store.currentExercise(lessonId)?.revealed, false);
	await rename(pins + ".bak", pins);
	const result = await run(graded.id, "submission");
	assert.equal(result.status, "passed");
	assert.equal(result.results.length, 2);
	assert.equal(result.previouslyRevealed, false);
	assert.equal(store.currentExercise(lessonId)?.revealed, true);
});
