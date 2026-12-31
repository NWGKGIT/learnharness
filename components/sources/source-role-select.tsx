"use client";

import type { SourceRole } from "@/src/core";
import { SegmentedTabs, type SegmentedTabOption } from "../ui/segmented-tabs";

export const SOURCE_ROLE_LABELS: Record<SourceRole, string> = {
	outline: "Outline",
	material: "Material",
	practice: "Practice",
};

const ROLE_OPTIONS: readonly SegmentedTabOption<SourceRole>[] = [
	{ value: "outline", label: "Outline" },
	{ value: "material", label: "Material" },
	{ value: "practice", label: "Practice" },
];

export function SourceRoleSelect({
	value,
	disabled,
	locked,
	onChange,
}: {
	value: SourceRole;
	disabled: boolean;
	locked: boolean;
	onChange: (role: SourceRole) => void;
}) {
	if (locked) {
		return <span className="font-ui text-xs text-muted-foreground">{SOURCE_ROLE_LABELS[value]}</span>;
	}
	return (
		<SegmentedTabs
			label="Source role"
			size="xs"
			value={value}
			options={ROLE_OPTIONS.map((option) => ({ ...option, disabled }))}
			onChange={(next) => {
				if (next !== value) onChange(next);
			}}
		/>
	);
}
