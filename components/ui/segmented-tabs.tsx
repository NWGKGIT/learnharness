"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface SegmentedTabOption<T extends string> {
	value: T;
	label: ReactNode;
	badge?: ReactNode;
	disabled?: boolean;
}

export function SegmentedTabs<T extends string>({
	label,
	options,
	value,
	onChange,
	size = "sm",
	className,
}: {
	label: string;
	options: readonly SegmentedTabOption<T>[];
	value: T;
	onChange: (next: T) => void;
	size?: "xs" | "sm";
	className?: string;
}) {
	return (
		<div
			role="tablist"
			aria-label={label}
			className={cn(
				"inline-flex shrink-0 items-center gap-0.5 rounded-md border border-border/70 bg-background p-0.5 font-ui",
				className,
			)}
		>
			{options.map((option, index) => {
				const selected = option.value === value;
				return (
					<button
						key={option.value}
						type="button"
						role="tab"
						aria-selected={selected}
						tabIndex={selected ? 0 : -1}
						disabled={option.disabled}
						onClick={() => onChange(option.value)}
						onKeyDown={(event) => {
							if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
							event.preventDefault();
							const enabled = options.filter((item) => !item.disabled);
							const current = enabled.findIndex((item) => item.value === value);
							if (current < 0) return;
							const dir = event.key === "ArrowRight" ? 1 : -1;
							const target = enabled[(current + dir + enabled.length) % enabled.length]!;
							onChange(target.value);
							const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)');
							const targetIdx = options.indexOf(target);
							if (buttons && targetIdx >= 0) {
								const el = Array.from(buttons).find((_, i) => enabled[i]?.value === target.value);
								el?.focus();
							}
							void index;
						}}
						className={cn(
							"inline-flex items-center gap-1.5 rounded-sm transition-colors disabled:opacity-40",
							size === "xs" ? "h-6 px-2 text-[11px]" : "h-7 px-2.5 text-xs",
							selected
								? "bg-accent text-foreground"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						{option.label}
						{option.badge}
					</button>
				);
			})}
		</div>
	);
}
