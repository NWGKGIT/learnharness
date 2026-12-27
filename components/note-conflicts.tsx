"use client";

import { useId, useRef, useState } from "react";
import { AlertTriangleIcon, CheckIcon, SparklesIcon } from "lucide-react";
import type { NoteConflict } from "@/src/core";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function NoteConflictChoice({
	conflict,
	busy,
	onAccept,
}: {
	conflict: NoteConflict;
	busy: boolean;
	onAccept: (optionId: string) => Promise<boolean>;
}) {
	const [selected, setSelected] = useState<string | null>(conflict.recommendedOptionId);
	const [status, setStatus] = useState<string>("");
	const groupLabelId = useId();
	const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

	const handleSelectKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
		const len = conflict.options.length;
		let nextIndex: number | null = null;
		if (event.key === "ArrowRight" || event.key === "ArrowDown") nextIndex = (index + 1) % len;
		else if (event.key === "ArrowLeft" || event.key === "ArrowUp") nextIndex = (index - 1 + len) % len;
		else if (event.key === "Home") nextIndex = 0;
		else if (event.key === "End") nextIndex = len - 1;
		if (nextIndex === null) return;
		event.preventDefault();
		const target = conflict.options[nextIndex];
		if (!target) return;
		setSelected(target.id);
		buttonRefs.current[nextIndex]?.focus();
	};

	const handleAccept = async () => {
		if (!selected || busy) return;
		setStatus("Updating note with your chosen claim…");
		const ok = await onAccept(selected);
		setStatus(ok ? "Conflict resolved." : "Could not resolve conflict. Try again.");
	};

	return (
		<section
			aria-labelledby={groupLabelId}
			className="space-y-3.5 rounded-xl border border-warning/35 bg-card/60 p-4"
		>
			<div className="flex items-start gap-2.5">
				<AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
				<div className="min-w-0 flex-1 space-y-1">
					<h3 id={groupLabelId} className="font-ui text-xs font-medium text-foreground">
						Conflicting claims
					</h3>
					<p className="font-prose text-sm leading-relaxed text-foreground/90">{conflict.summary}</p>
				</div>
			</div>

			<div
				role="radiogroup"
				aria-labelledby={groupLabelId}
				className="grid gap-2.5 sm:grid-cols-2"
			>
				{conflict.options.map((option, index) => {
					const isSelected = selected === option.id;
					const isRecommended = conflict.recommendedOptionId === option.id;
					const tabIndex = isSelected || (selected === null && index === 0) ? 0 : -1;
					return (
						<button
							key={option.id}
							ref={(el) => {
								buttonRefs.current[index] = el;
							}}
							type="button"
							role="radio"
							aria-checked={isSelected}
							tabIndex={tabIndex}
							disabled={busy}
							onClick={() => setSelected(option.id)}
							onKeyDown={(event) => handleSelectKeyDown(event, index)}
							className={cn(
								"group flex flex-col gap-2 rounded-lg border p-3.5 text-left transition-colors disabled:opacity-50",
								isSelected
									? "border-foreground/50 bg-accent/60 text-foreground"
									: "border-border/70 bg-background/70 text-foreground/85 hover:border-border hover:bg-accent/30",
							)}
						>
							<span className="flex w-full items-center justify-between gap-2">
								<span
									aria-hidden="true"
									className={cn(
										"flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors",
										isSelected
											? "border-foreground bg-foreground text-background"
											: "border-muted-foreground/50 bg-transparent group-hover:border-foreground/60",
									)}
								>
									{isSelected && <CheckIcon className="size-2.5 stroke-[3]" />}
								</span>
								{isRecommended && (
									<span className="inline-flex items-center gap-1 rounded-sm bg-accent px-1.5 py-0.5 font-ui text-[11px] text-foreground">
										<SparklesIcon aria-hidden="true" className="size-2.5 text-muted-foreground" />
										Recommended
									</span>
								)}
							</span>
							<span className="font-prose text-sm leading-relaxed">{option.claim}</span>
						</button>
					);
				})}
			</div>

			{conflict.recommendation ? (
				<p className="font-prose text-xs leading-relaxed text-muted-foreground">
					{conflict.recommendation}
				</p>
			) : !conflict.recommendedOptionId ? (
				<p className="font-ui text-xs text-muted-foreground">
					No recommendation — choose the claim you want to keep.
				</p>
			) : null}

			<div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
				<span role="status" className="font-ui text-xs text-muted-foreground">
					{status}
				</span>
				<Button
					type="button"
					size="sm"
					disabled={!selected || busy}
					onClick={() => void handleAccept()}
				>
					{busy ? "Updating note…" : "Accept selected"}
				</Button>
			</div>
		</section>
	);
}
