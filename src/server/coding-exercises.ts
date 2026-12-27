import { randomUUID } from "node:crypto";
import { codingExerciseSchema, exerciseOutputMatches, type CodingExerciseInput } from "../core/exercise-validation.ts";
import type { CodingExercise, ExerciseRun, PublicCodingExercise } from "../core/exercises.ts";
import { learningWorkspace } from "./learning-workspace.ts";
import { runtimeStatus } from "./runtimes.ts";
import { executeExercise } from "./exercise-runner.ts";

export function publicExercise(exercise: CodingExercise): PublicCodingExercise {
	const { reference: _reference, ...visible } = exercise;
	return { ...visible, tests: exercise.tests.filter((test) => exercise.revealed || !test.hidden) };
}
export function currentCodingExercise(lessonId: string) {
	const exercise = learningWorkspace().currentExercise(lessonId);
	if (exercise?.pendingSetup) return Response.json({ setup: exercise.language, id: exercise.id });
	return Response.json({ exercise: exercise ? publicExercise(exercise) : null });
}
export async function publishCodingExercise(lessonId: string, input: CodingExerciseInput, signal?: AbortSignal) {
	const draft = codingExerciseSchema.parse(input);
	const store = learningWorkspace();
	const session = store.get(lessonId);
	const section = session?.sections[session.sectionIndex];
	if (store.exerciseTask(lessonId, draft.taskId))
		throw new Error("This task ID has already been used. Use a fresh task and ID for reassessment.");
	if (!session || session.phase === "complete") throw new Error("An active lesson is required.");
	if (session.phase === "grill") {
		if (
			!section ||
			!draft.objectiveIds.length ||
			draft.objectiveIds.some((id) => !section.objectives.some((o) => o.id === id))
		)
			throw new Error("Use current section objective IDs.");
		if (!draft.reference.trim() || !draft.tests.some((t) => t.hidden) || !draft.tests.some((t) => !t.hidden))
			throw new Error("Include a reference, examples and hidden cases.");
		if (new Set(draft.tests.map((t) => t.id)).size !== draft.tests.length) throw new Error("Test IDs must be unique.");
	} else {
		draft.reference = "";
		draft.tests = [];
		draft.objectiveIds = [];
	}
	const exercise: CodingExercise = {
		...draft,
		id: randomUUID(),
		lessonId,
		sectionId: section?.id ?? "",
		phase: session.phase,
		revealed: false,
	};
	if ((await runtimeStatus(draft.language).catch(() => null)) !== "Ready") {
		if (store.get(lessonId)?.revision !== session.revision || signal?.aborted) throw new Error("Lesson changed.");
		store.saveExercise({ ...exercise, pendingSetup: true });
		throw new Error(
			"Language setup required. The workspace will resume this saved task after setup. Wait for the learner.",
		);
	}
	return validateExercise(exercise, session.revision, signal);
}
export async function resumeExercise(lessonId: string, request: Request) {
	const store = learningWorkspace();
	const exercise = store.currentExercise(lessonId);
	if (!exercise?.pendingSetup || (await request.json().catch(() => null))?.id !== exercise.id)
		return Response.json({ error: "Task has changed." }, { status: 409 });
	try {
		if ((await runtimeStatus(exercise.language)) !== "Ready")
			return Response.json({ error: "Finish language setup first." }, { status: 409 });
		return Response.json({ exercise: await validateExercise(exercise, store.get(lessonId)!.revision, request.signal) });
	} catch {
		return Response.json(
			{ error: "Task validation failed. Ask the tutor to prepare a new exercise." },
			{ status: 422 },
		);
	}
}
async function validateExercise(exercise: CodingExercise, revision: number, signal?: AbortSignal) {
	const { lessonId } = exercise;
	const store = learningWorkspace();
	for (const test of exercise.tests) {
		const run: ExerciseRun = {
			id: randomUUID(),
			lessonId,
			language: exercise.language,
			source: exercise.reference,
			stdin: test.stdin,
			status: "running",
			stage: "setup",
			stdout: "",
			stderr: "",
			exitCode: null,
			createdAt: new Date().toISOString(),
		};
		const result = await executeExercise(run, signal ?? AbortSignal.timeout(360000), () => {});
		if (result.status !== "passed" || !exerciseOutputMatches(result.stdout, test.expected))
			throw new Error(
				`Reference solution failed case ${test.label}: ${result.status}; expected ${JSON.stringify(test.expected)}, got ${JSON.stringify(result.stdout)}. ${result.stderr}`,
			);
	}
	if (signal?.aborted) throw new Error("Exercise validation cancelled");
	if (
		store.get(lessonId)?.revision !== revision ||
		(exercise.pendingSetup && store.currentExercise(lessonId)?.id !== exercise.id)
	)
		throw new Error("Lesson changed while validating the exercise. Prepare a task for its current state.");
	exercise.pendingSetup = false;
	store.saveExercise(exercise);
	return publicExercise(exercise);
}

export async function executeExerciseCases(
	run: ExerciseRun,
	exercise: CodingExercise,
	signal: AbortSignal,
	update: (run: ExerciseRun) => void,
) {
	const suiteStartedAt = Date.now();
	const cases = exercise.tests.filter((test) => run.purpose === "submission" || !test.hidden);
	const submission = run.purpose === "submission";
	const results: NonNullable<ExerciseRun["results"]> = [];
	run.results = [];

	for (const test of cases) {
		if (signal.aborted) {
			run.status = "cancelled";
			break;
		}
		const result = await executeExercise(
			{ ...run, results: undefined, stdin: test.stdin, status: "running", stdout: "", stderr: "", exitCode: null },
			signal,
			(next) => {
				run.stage = next.stage;
				update({ ...run });
			},
		);
		results.push({
			id: test.id,
			label: test.label,
			stdin: test.stdin,
			expected: test.expected,
			actual: result.stdout,
			passed: result.status === "passed" && exerciseOutputMatches(result.stdout, test.expected),
			stderr: result.stderr,
			durationMs: result.executeDurationMs ?? result.durationMs,
		});
		if (result.compileDurationMs !== undefined && run.compileDurationMs === undefined) {
			run.compileDurationMs = result.compileDurationMs;
		}
		run.exitCode = result.exitCode;
		if (
			["cancelled", "timeout", "unavailable"].includes(result.status) ||
			(result.stage === "compile" && result.status !== "passed")
		) {
			run.status = result.status;
			run.stderr = result.stderr;
			break;
		}
		if (!test.hidden) run.results = [...run.results!, results.at(-1)!];
		update({ ...run });
	}
	run.durationMs = Math.max(0, Date.now() - suiteStartedAt);
	if (run.status === "running")
		run.status = results.length === cases.length && results.every((result) => result.passed) ? "passed" : "failed";
	if (submission && run.status !== "unavailable" && run.status !== "cancelled") {
		learningWorkspace().saveExercise({ ...exercise, revealed: true });
		run.results = results;
	} else if (!submission) run.results = results;
	update({ ...run });
	return run;
}
