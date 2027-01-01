"use client";

import { ChevronRightIcon, MaximizeIcon } from "lucide-react";
import type { PlanNodeStatus, SourceRoadmap } from "@/src/core";
import { cn } from "@/lib/utils";
import {
	GLOW_REACH,
	GRAPH_PAD,
	PlanDiagram,
	PlanLayoutProbe,
	type usePlanLayout,
} from "../plan-block";
import { Button } from "../ui/button";

export function LessonMapSection({
	roadmap,
	roadmapPlan,
	open,
	locked,
	statusOf,
	glowId,
	markerId,
	textCap,
	onToggleOpen,
	onExpand,
	onFocusLesson,
}: {
	roadmap: SourceRoadmap;
	roadmapPlan: ReturnType<typeof usePlanLayout>;
	open: boolean;
	locked: boolean;
	statusOf: (id: string) => PlanNodeStatus;
	glowId: string | null;
	markerId: string;
	textCap: number;
	onToggleOpen: () => void;
	onExpand: () => void;
	onFocusLesson: (lessonId: string) => void;
}) {
	return (
		<section
			aria-label="Lesson map"
			className="rounded-xl border border-border/70 bg-card/30 px-4 py-3"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<button
					type="button"
					aria-expanded={open}
					onClick={onToggleOpen}
					className="inline-flex items-center gap-1.5 font-ui text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
				>
					<ChevronRightIcon
						aria-hidden="true"
						className={cn(
							"size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
							open && "rotate-90 text-foreground",
						)}
					/>
					Lesson map
				</button>

				<div className="flex flex-wrap items-center gap-3">
					{open && locked && (
						<div className="flex items-center gap-3 font-ui text-[11px] text-muted-foreground">
							<span className="inline-flex items-center gap-1.5">
								<span className="size-2 border border-line-strong bg-background" />
								Complete
							</span>
							<span className="inline-flex items-center gap-1.5">
								<span className="size-2 border border-line-strong bg-warning/40" />
								Active
							</span>
							<span className="inline-flex items-center gap-1.5">
								<span className="size-2 border border-border bg-card" />
								Upcoming
							</span>
						</div>
					)}
					<Button
						type="button"
						size="xs"
						variant="ghost"
						onClick={onExpand}
						className="text-muted-foreground hover:text-foreground"
					>
						<MaximizeIcon aria-hidden="true" className="size-3" />
						Expand
					</Button>
				</div>
			</div>

			{open && (
				<div className="relative mt-3 overflow-x-auto py-1">
					<PlanDiagram
						layout={roadmapPlan.layout}
						nodes={roadmap.lessons}
						edges={roadmap.edges}
						statusOf={statusOf}
						glowId={glowId}
						markerId={markerId}
						pad={Math.max(GRAPH_PAD + 16, GLOW_REACH)}
						textCap={textCap}
						nodeLink={(id) => ({ href: `#lesson-${id}`, label: "Focus lesson" })}
						onNodeClick={(href, event) => {
							event.preventDefault();
							onFocusLesson(href.replace(/^#lesson-/, ""));
						}}
					/>
					<PlanLayoutProbe probe={roadmapPlan.probe} />
				</div>
			)}
		</section>
	);
}
