"use client";

import type { ComponentProps } from "react";
import { ChevronDownIcon } from "lucide-react";

/** The core and controlled plugin pickers share the very same trigger renderer. */
export function ModelPickerPill({ children, ...props }: ComponentProps<"button">) {
	return <button type="button" {...props}
		className="group flex items-center gap-1.5 rounded-full border bg-card/85 px-2.5 py-1 font-ui text-xs shadow-lg backdrop-blur transition-colors hover:border-border hover:bg-muted">
		<span className="text-card-foreground">{children}</span>
		<ChevronDownIcon aria-hidden="true" strokeWidth={1.85} className="size-3 shrink-0 text-muted-foreground transition-transform duration-150 group-aria-expanded:rotate-180" />
	</button>;
}
