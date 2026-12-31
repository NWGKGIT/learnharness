import { z } from "zod";
import { createTree } from "./plan-tree.ts";
import { weakObjectives, type LessonPhase, type LessonSession } from "./learning-session.ts";
import type { RoadmapMode, SourceHeading, SourceRole } from "./source-structure.ts";

export interface SourcePassage { id: string; text: string; location: string; page?: number }
export interface LearningSource {
	id: string; name: string; kind: "text" | "file" | "url"; url?: string; passages: SourcePassage[]; createdAt: string;
	/** How the roadmap uses this source; missing = guessed from the name. */
	role?: SourceRole;
	/** PDF bookmarks resolved to pages (missing on sources ingested before bookmarks were read). */
	headings?: SourceHeading[];
}
const text = z.string().trim().min(1).max(4000);
export const MAX_LESSON_PASSAGES = 200;
export const sourceRoadmapSchema = z.object({
	lessons: z.array(z.object({ id: z.string().min(1).max(100), title: text, summary: text, objectives: z.array(text).min(1).max(20), passageIds: z.array(z.string()).min(1).max(MAX_LESSON_PASSAGES) }).strict()).min(1).max(100),
	edges: z.array(z.object({ from: z.string(), to: z.string() }).strict()).max(300),
}).strict();
export type SourceRoadmap = z.infer<typeof sourceRoadmapSchema>;

export type RoadmapLessonStatus = "not-started" | "in-progress" | "review-gaps" | "complete" | "unavailable";
export interface RoadmapLessonProgress {
	lessonId: string;
	chatId?: string;
	status: RoadmapLessonStatus;
	phase?: LessonPhase;
	masteredObjectives: number;
	totalObjectives: number;
	gapsCount: number;
	canContinue: boolean;
	canRestart: boolean;
}

export interface SourceGoal {
	id: string;
	title: string;
	revision: number;
	sources: LearningSource[];
	roadmap: SourceRoadmap | null;
	lockedAt: string | null;
	status: "ready" | "generating" | "failed";
	message: string;
	lessonIds: Record<string, string>;
	pinned?: boolean;
	archived?: boolean;
	/** The learner's priorities for the roadmap (what they want, what to skip). */
	focus?: string;
}

/** A running roadmap generation, exposed live in the snapshot (never persisted). */
export interface RoadmapJobProgress { mode: RoadmapMode; phase: "indexing" | "roadmap"; done: number; total: number }

export interface SourceGoalSnapshot extends SourceGoal {
	job?: RoadmapJobProgress;
	restartLessonIds: string[];
	lessonProgress: Record<string, RoadmapLessonProgress>;
}

export interface LessonMaterial { goalId: string; goal: string; lesson: SourceRoadmap["lessons"][number]; passages: Array<SourcePassage & { source: string }> }

export function validateSourceRoadmap(roadmap: SourceRoadmap, sources: LearningSource[]) {
	sourceRoadmapSchema.parse(roadmap);
	createTree(roadmap.lessons, roadmap.edges);
	const ids = new Set(sources.flatMap((source) => source.passages.map((p) => p.id)));
	for (const lesson of roadmap.lessons) for (const id of lesson.passageIds) if (!ids.has(id)) throw new Error(`Unknown source passage: ${id}`);
}

export function deriveRoadmapLessonProgress(
	lesson: SourceRoadmap["lessons"][number],
	session: LessonSession | null,
	chatId: string | undefined,
	hadPreviousLink: boolean,
): RoadmapLessonProgress {
	if (session && chatId) {
		const allObjectives = session.sections.flatMap((section) => section.objectives);
		const totalObjectives = allObjectives.length > 0 ? allObjectives.length : lesson.objectives.length;
		let masteredObjectives = 0;
		const gapIds = new Set<string>();
		for (const objective of allObjectives) {
			const latest = session.evidence.findLast((entry) => entry.objectiveId === objective.id);
			if (latest && latest.verdict === "demonstrated" && !latest.assisted) {
				masteredObjectives++;
			} else if (latest) {
				gapIds.add(objective.id);
			}
		}
		if (session.phase === "review-gaps") {
			for (const objective of weakObjectives(session)) {
				gapIds.add(objective.id);
			}
		}
		const gapsCount = gapIds.size;
		let status: RoadmapLessonStatus;
		if (session.phase === "complete") {
			status = "complete";
		} else if (session.phase === "review-gaps" || gapsCount > 0) {
			status = "review-gaps";
		} else {
			status = "in-progress";
		}
		return {
			lessonId: lesson.id,
			chatId,
			status,
			phase: session.phase,
			masteredObjectives,
			totalObjectives,
			gapsCount,
			canContinue: true,
			canRestart: false,
		};
	}
	return {
		lessonId: lesson.id,
		status: "not-started",
		masteredObjectives: 0,
		totalObjectives: lesson.objectives.length,
		gapsCount: 0,
		canContinue: false,
		canRestart: hadPreviousLink,
	};
}

export function nextRecommendedLesson(
	roadmap: SourceRoadmap | null,
	lessonProgress: Record<string, RoadmapLessonProgress> | undefined,
): SourceRoadmap["lessons"][number] | null {
	if (!roadmap || !roadmap.lessons.length) return null;
	const progressOf = (id: string) => lessonProgress?.[id];
	const review = roadmap.lessons.find((lesson) => progressOf(lesson.id)?.status === "review-gaps");
	if (review) return review;
	const active = roadmap.lessons.find((lesson) => progressOf(lesson.id)?.status === "in-progress");
	if (active) return active;
	const prereqs = new Map<string, string[]>();
	for (const edge of roadmap.edges) {
		const list = prereqs.get(edge.to) ?? [];
		list.push(edge.from);
		prereqs.set(edge.to, list);
	}
	const ready = roadmap.lessons.find((lesson) => {
		const status = progressOf(lesson.id)?.status ?? "not-started";
		if (status === "complete") return false;
		const deps = prereqs.get(lesson.id) ?? [];
		return deps.every((dep) => progressOf(dep)?.status === "complete");
	});
	if (ready) return ready;
	return roadmap.lessons.find((lesson) => progressOf(lesson.id)?.status !== "complete") ?? null;
}
