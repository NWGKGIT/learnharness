export type ExerciseLanguage = "java" | "go" | "python" | "javascript" | "typescript";
export interface ExerciseCase { id: string; label: string; stdin: string; expected: string; hidden: boolean }
export interface CodingExercise {
	id: string; lessonId: string; sectionId: string; taskId: string; objectiveIds: string[];
	language: ExerciseLanguage; title: string; instructions: string; starter: string;
	phase?: import("./learning-session.ts").LessonPhase; pendingSetup?: boolean; reference: string; tests: ExerciseCase[]; revealed: boolean;
}
export type PublicCodingExercise = Omit<CodingExercise, "reference">;
export interface ExerciseCaseResult {
	id: string;
	label: string;
	stdin: string;
	expected: string;
	actual: string;
	passed: boolean;
	stderr: string;
	durationMs?: number;
}
export interface ExerciseRun {
	id: string;
	lessonId: string;
	language: ExerciseLanguage;
	source: string;
	stdin: string;
	status: "running" | "passed" | "failed" | "cancelled" | "timeout" | "unavailable";
	stage: "setup" | "compile" | "execute";
	stdout: string;
	stderr: string;
	exitCode: number | null;
	createdAt: string;
	durationMs?: number;
	compileDurationMs?: number;
	executeDurationMs?: number;
	exerciseId?: string;
	previouslyRevealed?: boolean;
	purpose?: "examples" | "submission";
	results?: ExerciseCaseResult[];
}
