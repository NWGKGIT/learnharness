"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronRightIcon } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./collapsible";
import { cn } from "@/lib/utils";

export interface DisclosureProps {
	title: ReactNode;
	meta?: ReactNode;
	trailing?: ReactNode;
	children: ReactNode;
	open?: boolean;
	defaultOpen?: boolean;
	onOpenChange?: (open: boolean) => void;
	variant?: "plain" | "subtle" | "row";
	className?: string;
	triggerClassName?: string;
	contentClassName?: string;
	id?: string;
}

/** Accessible, theme-aware disclosure replacing raw browser <details> triangles. */
export function Disclosure({
	title,
	meta,
	trailing,
	children,
	open: controlledOpen,
	defaultOpen = false,
	onOpenChange,
	variant = "subtle",
	className,
	triggerClassName,
	contentClassName,
	id,
}: DisclosureProps) {
	const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
	const isControlled = controlledOpen !== undefined;
	const open = isControlled ? controlledOpen : uncontrolledOpen;
	const contentId = useId();
	const setOpen = (next: boolean) => {
		if (!isControlled) setUncontrolledOpen(next);
		onOpenChange?.(next);
	};
	return (
		<Collapsible
			id={id}
			open={open}
			onOpenChange={setOpen}
			className={cn(
				variant === "subtle" && "rounded-lg border border-border/70 bg-card/40",
				variant === "row" && "border-b border-border/60",
				className,
			)}
		>
			<div className="flex items-center gap-2">
				<CollapsibleTrigger asChild>
					<button
						type="button"
						aria-expanded={open}
						aria-controls={contentId}
						className={cn(
							"group flex min-w-0 flex-1 items-center gap-2 text-left transition-colors focus-visible:bg-accent/60",
							variant === "subtle" && "rounded-lg px-3 py-2.5 text-sm hover:bg-accent/50",
							variant === "row" && "py-2.5 text-sm hover:text-foreground",
							variant === "plain" && "rounded-md py-1.5 text-xs text-muted-foreground hover:text-foreground",
							triggerClassName,
						)}
					>
						<ChevronRightIcon
							aria-hidden="true"
							className={cn(
								"size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
								open && "rotate-90 text-foreground",
							)}
						/>
						<span className="min-w-0 flex-1 truncate">{title}</span>
						{meta && <span className="shrink-0 font-ui text-xs text-muted-foreground">{meta}</span>}
					</button>
				</CollapsibleTrigger>
				{trailing && <div className="flex shrink-0 items-center gap-1 pr-2">{trailing}</div>}
			</div>
			<CollapsibleContent
				id={contentId}
				className={cn(
					variant === "subtle" && "border-t border-border/50 px-3 py-3",
					variant === "row" && "pb-3 pl-5.5",
					variant === "plain" && "pt-2 pl-5.5",
					contentClassName,
				)}
			>
				{children}
			</CollapsibleContent>
		</Collapsible>
	);
}
