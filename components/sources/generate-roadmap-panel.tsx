"use client";

import { RefreshCwIcon } from "lucide-react";
import {
	deepAllowed,
	estimateCalls,
	goalSize,
	SOURCE_LIMITS,
	type LearningSource,
	type RoadmapMode,
} from "@/src/core";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { SegmentedTabs, type SegmentedTabOption } from "../ui/segmented-tabs";
import { RoadmapFocusField } from "./roadmap-focus-field";

export function formatModeEstimate(sources: LearningSource[], mode: RoadmapMode): string {
	const size = goalSize(sources);
	const effectiveMode: RoadmapMode = mode === "deep" && !deepAllowed(sources) ? "skim" : mode;
	const calls = estimateCalls(sources, effectiveMode);
	const pageLabel = `${size.passages.toLocaleString("en-US")} ${size.passages === 1 ? "page" : "pages"}`;
	const callLabel = effectiveMode === "skim"
		? "1 model call"
		: `~${calls.toLocaleString("en-US")} model ${calls === 1 ? "call" : "calls"}`;
	return `${pageLabel} · ${callLabel}`;
}

export function GenerateRoadmapPanel({
	sources,
	focusValue,
	savedFocus,
	hasRoadmap,
	mode,
	disabled,
	embedded = false,
	onModeChange,
	onFocusChange,
	onSaveFocus,
	onGenerate,
}: {
	sources: LearningSource[];
	focusValue: string;
	savedFocus: string;
	hasRoadmap: boolean;
	mode: RoadmapMode;
	disabled: boolean;
	embedded?: boolean;
	onModeChange: (mode: RoadmapMode) => void;
	onFocusChange: (focus: string) => void;
	onSaveFocus: () => void;
	onGenerate: (mode: RoadmapMode) => void;
}) {
	const canDeep = deepAllowed(sources);
	const effectiveMode: RoadmapMode = mode === "deep" && !canDeep ? "skim" : mode;

	const modeOptions: readonly SegmentedTabOption<RoadmapMode>[] = [
		{ value: "skim", label: "Skim", disabled },
		{ value: "deep", label: "Deep read", disabled: disabled || !canDeep },
	];

	return (
		<div
			className={cn(
				"space-y-4",
				!embedded && "rounded-xl border border-border/80 bg-card/40 p-4",
			)}
		>
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex flex-wrap items-center gap-3">
					<SegmentedTabs
						label="Roadmap generation mode"
						size="xs"
						value={effectiveMode}
						options={modeOptions}
						onChange={onModeChange}
					/>
					<span className="font-ui text-xs tabular-nums text-muted-foreground">
						{formatModeEstimate(sources, effectiveMode)}
					</span>
				</div>
				<Button
					type="button"
					size="sm"
					variant={hasRoadmap ? "outline" : "default"}
					disabled={disabled || !sources.length}
					onMouseDown={(event) => event.preventDefault()}
					onClick={() => onGenerate(effectiveMode)}
				>
					{hasRoadmap && <RefreshCwIcon aria-hidden="true" className="size-3.5" />}
					{hasRoadmap ? "Regenerate" : "Generate roadmap"}
				</Button>
			</div>

			{!canDeep && (
				<p className="font-ui text-xs text-muted-foreground">
					Deep read is disabled above {SOURCE_LIMITS.deepMaxPassages.toLocaleString("en-US")} pages.
				</p>
			)}

			<RoadmapFocusField
				value={focusValue}
				savedValue={savedFocus}
				disabled={disabled}
				locked={false}
				onChange={onFocusChange}
				onSave={onSaveFocus}
			/>
		</div>
	);
}
