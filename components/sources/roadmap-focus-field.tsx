"use client";

import { useId } from "react";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

const MAX_FOCUS_CHARS = 2000;

export function RoadmapFocusField({
	value,
	savedValue,
	disabled,
	locked,
	onChange,
	onSave,
}: {
	value: string;
	savedValue: string;
	disabled: boolean;
	locked: boolean;
	onChange: (next: string) => void;
	onSave: () => void;
}) {
	const id = useId();

	if (locked) {
		if (!savedValue.trim()) return null;
		return (
			<div className="space-y-1">
				<span className="font-ui text-xs font-medium text-muted-foreground">Focus</span>
				<p className="font-prose text-sm text-pretty text-foreground/90">{savedValue}</p>
			</div>
		);
	}

	const dirty = value.trim() !== savedValue.trim();

	return (
		<div className="space-y-1.5">
			<div className="flex items-center justify-between gap-2">
				<label htmlFor={id} className="font-ui text-xs font-medium text-muted-foreground">
					Focus
				</label>
				<div className="flex items-center gap-2">
					{value.length > 1600 && (
						<span className="font-ui text-[11px] tabular-nums text-muted-foreground">
							{value.length}/{MAX_FOCUS_CHARS}
						</span>
					)}
					{dirty && (
						<Button
							type="button"
							size="xs"
							variant="ghost"
							disabled={disabled}
							onMouseDown={(event) => event.preventDefault()}
							onClick={onSave}
						>
							Save
						</Button>
					)}
				</div>
			</div>
			<Textarea
				id={id}
				value={value}
				disabled={disabled}
				maxLength={MAX_FOCUS_CHARS}
				rows={2}
				placeholder="What do you want from this? What to skip?"
				onChange={(event) => onChange(event.target.value)}
				onBlur={() => {
					if (dirty && !disabled) onSave();
				}}
				className="min-h-[3.5rem] bg-background font-prose text-sm"
			/>
		</div>
	);
}
