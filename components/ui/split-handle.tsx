"use client";

import { useRef } from "react";
import { cn } from "@/lib/utils";

export interface SplitHandleProps {
	orientation: "vertical" | "horizontal";
	label: string;
	value: number;
	min: number;
	max: number;
	step?: number;
	/** Invert drag delta when resizing from the leading edge (e.g. a right-side panel). */
	invert?: boolean;
	onResize: (next: number) => void;
	onReset?: () => void;
	className?: string;
}

/** Accessible drag + keyboard splitter matching RightPanelRegion's visual grammar. */
export function SplitHandle({
	orientation,
	label,
	value,
	min,
	max,
	step = 24,
	invert = false,
	onResize,
	onReset,
	className,
}: SplitHandleProps) {
	const drag = useRef<{ pointerId: number; origin: number; startValue: number } | null>(null);
	const vertical = orientation === "vertical";
	const clamp = (next: number) => Math.max(min, Math.min(max, Math.round(next)));

	return (
		<div
			role="separator"
			aria-label={label}
			aria-orientation={orientation}
			aria-valuemin={Math.round(min)}
			aria-valuemax={Math.round(max)}
			aria-valuenow={Math.round(value)}
			tabIndex={0}
			onDoubleClick={() => onReset?.()}
			onPointerDown={(event) => {
				if (event.button !== 0) return;
				event.preventDefault();
				drag.current = {
					pointerId: event.pointerId,
					origin: vertical ? event.clientX : event.clientY,
					startValue: value,
				};
				event.currentTarget.setPointerCapture(event.pointerId);
			}}
			onPointerMove={(event) => {
				const start = drag.current;
				if (!start || start.pointerId !== event.pointerId) return;
				const current = vertical ? event.clientX : event.clientY;
				const delta = (current - start.origin) * (invert ? -1 : 1);
				onResize(clamp(start.startValue + delta));
			}}
			onPointerUp={(event) => {
				if (drag.current?.pointerId === event.pointerId) drag.current = null;
			}}
			onPointerCancel={(event) => {
				if (drag.current?.pointerId === event.pointerId) drag.current = null;
			}}
			onLostPointerCapture={(event) => {
				if (drag.current?.pointerId === event.pointerId) drag.current = null;
			}}
			onKeyDown={(event) => {
				const dec = vertical ? (invert ? "ArrowRight" : "ArrowLeft") : (invert ? "ArrowDown" : "ArrowUp");
				const inc = vertical ? (invert ? "ArrowLeft" : "ArrowRight") : (invert ? "ArrowUp" : "ArrowDown");
				if (event.key === dec) {
					event.preventDefault();
					onResize(clamp(value - step));
				} else if (event.key === inc) {
					event.preventDefault();
					onResize(clamp(value + step));
				} else if (event.key === "Home") {
					event.preventDefault();
					onResize(min);
				} else if (event.key === "End") {
					event.preventDefault();
					onResize(max);
				} else if (event.key === "0" && onReset) {
					event.preventDefault();
					onReset();
				}
			}}
			className={cn(
				"lh-no-drag group relative z-20 shrink-0 touch-none select-none transition-colors",
				vertical ? "w-1.5 cursor-col-resize" : "h-1.5 cursor-row-resize",
				"hover:bg-(--lh-accent)/30 focus-visible:bg-(--lh-accent)/40",
				className,
			)}
		>
			<span
				aria-hidden="true"
				className={cn(
					"pointer-events-none absolute bg-border transition-colors group-hover:bg-foreground/40 group-focus-visible:bg-foreground/60",
					vertical ? "inset-y-0 left-1/2 w-px -translate-x-1/2" : "inset-x-0 top-1/2 h-px -translate-y-1/2",
				)}
			/>
		</div>
	);
}
