import type { RoadmapJobProgress } from "../core/source-library.ts";

export interface ActiveRoadmapJob {
	controller: AbortController;
	progress: RoadmapJobProgress;
	cancelled: boolean;
}

const JOB_REGISTRY_KEY = Symbol.for("lh.source-roadmap-jobs");
const globalState = globalThis as typeof globalThis & { [JOB_REGISTRY_KEY]?: Map<string, ActiveRoadmapJob> };

function registry(): Map<string, ActiveRoadmapJob> {
	return (globalState[JOB_REGISTRY_KEY] ??= new Map<string, ActiveRoadmapJob>());
}

export function hasRoadmapJob(goalId: string): boolean {
	return registry().has(goalId);
}

export function getRoadmapJobProgress(goalId: string): RoadmapJobProgress | undefined {
	const job = registry().get(goalId);
	return job && !job.cancelled ? { ...job.progress } : undefined;
}

export function startRoadmapJob(goalId: string, initial: RoadmapJobProgress): ActiveRoadmapJob {
	const existing = registry().get(goalId);
	if (existing) {
		existing.cancelled = true;
		existing.controller.abort();
	}
	const job: ActiveRoadmapJob = {
		controller: new AbortController(),
		progress: { ...initial },
		cancelled: false,
	};
	registry().set(goalId, job);
	return job;
}

export function updateRoadmapJobProgress(goalId: string, job: ActiveRoadmapJob, progress: RoadmapJobProgress): void {
	if (registry().get(goalId) !== job || job.cancelled) return;
	job.progress = { ...progress };
}

export function cancelRoadmapJob(goalId: string): boolean {
	const job = registry().get(goalId);
	if (!job) return false;
	job.cancelled = true;
	job.controller.abort();
	registry().delete(goalId);
	return true;
}

export function finishRoadmapJob(goalId: string, job: ActiveRoadmapJob): void {
	if (registry().get(goalId) === job) registry().delete(goalId);
}
