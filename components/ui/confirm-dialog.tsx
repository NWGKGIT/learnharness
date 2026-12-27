"use client";

import { useId, type ReactNode } from "react";
import { HostDialog } from "@/components/host-dialog";
import { Button } from "./button";
import { cn } from "@/lib/utils";

export interface ConfirmDialogProps {
	open: boolean;
	title: string;
	description: ReactNode;
	details?: ReactNode;
	confirmLabel: string;
	cancelLabel?: string;
	destructive?: boolean;
	busy?: boolean;
	error?: string;
	onCancel: () => void;
	onConfirm: () => void;
}

/** Consistent modal confirmation dialog built on HostDialog (matching DeleteSessionDialog). */
export function ConfirmDialog({
	open,
	title,
	description,
	details,
	confirmLabel,
	cancelLabel = "Cancel",
	destructive = false,
	busy = false,
	error,
	onCancel,
	onConfirm,
}: ConfirmDialogProps) {
	const titleId = useId();
	const descId = useId();
	return (
		<HostDialog
			open={open}
			onClose={() => {
				if (!busy) onCancel();
			}}
			aria-labelledby={titleId}
			aria-describedby={descId}
			backdropProps={{
				className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4",
			}}
			frame={
				<div className="settings-dialog-pop w-full max-w-md rounded-xl border border-border bg-background p-5 text-foreground shadow-lg" />
			}
		>
			<div className="space-y-3">
				<h2
					id={titleId}
					className={cn(
						"font-ui text-sm font-semibold",
						destructive ? "text-error" : "text-foreground",
					)}
				>
					{title}
				</h2>
				<div id={descId} className="font-prose text-sm leading-relaxed text-muted-foreground">
					{description}
				</div>
				{details && (
					<div className="rounded-lg border border-border/70 bg-card px-3 py-2.5 text-xs text-muted-foreground">
						{details}
					</div>
				)}
				{error && (
					<p role="alert" className="text-xs text-error">
						{error}
					</p>
				)}
				<div className="flex items-center justify-end gap-2 pt-2">
					<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
						{cancelLabel}
					</Button>
					<Button
						type="button"
						size="sm"
						variant={destructive ? "destructive" : "default"}
						disabled={busy}
						onClick={onConfirm}
					>
						{confirmLabel}
					</Button>
				</div>
			</div>
		</HostDialog>
	);
}
