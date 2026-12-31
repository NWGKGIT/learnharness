"use client";

import { RefreshCwIcon } from "lucide-react";
import type { RoadmapJobProgress } from "@/src/core";
import { Button } from "../ui/button";

export function formatGenerationProgress(job?: RoadmapJobProgress): string {
	if (!job) return "Building roadmap…";
	if (job.phase === "indexing") {
		return `Indexing sources · ${job.done} / ${job.total}`;
	}
	return job.mode === "skim" ? "Skimming materials and building roadmap…" : "Building roadmap…";
}

export function GenerationProgress({
	job,
	cancelling,
	onCancel,
}: {
	job?: RoadmapJobProgress;
	cancelling: boolean;
	onCancel: () => void;
}) {
	return (
		<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card/60 px-4 py-3.5">
			<div className="flex items-center gap-3">
				<RefreshCwIcon aria-hidden="true" className="size-4 animate-spin text-muted-foreground" />
				<p className="font-prose text-sm tabular-nums text-foreground">
					{formatGenerationProgress(job)}
				</p>
			</div>
			<Button
				type="button"
				size="sm"
				variant="outline"
				disabled={cancelling}
				onClick={onCancel}
			>
				{cancelling ? "Cancelling…" : "Cancel"}
			</Button>
		</div>
	);
}
