"use client";

import type { LessonSession } from "@/src/core";
import { ThinSelect } from "./settings/controls";

export const learningModes = [
	{ value: "guided", label: "Guided", description: "You can continue with gaps and revisit them later." },
	{ value: "strict", label: "Strict mastery", description: "Meet every objective before moving on." },
] as const;

export function LearningModePicker({ value, onChange, disabled }: {
	value: LessonSession["mode"] | "";
	onChange: (value: LessonSession["mode"]) => void;
	disabled: boolean;
}) {
	return <ThinSelect value={value} options={learningModes} ariaLabel="Learning mode"
		placeholder="Choose learning mode" disabled={disabled} className="h-8 gap-2 rounded-md px-2"
		onChange={next => { if (next) onChange(next); }} />;
}
