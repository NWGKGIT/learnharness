"use client";

import { useMemo } from "react";
import { cn } from "@/lib/utils";

export type DiffRowKind = "context" | "add" | "remove";

export interface DiffRow {
	kind: DiffRowKind;
	text: string;
	beforeLine?: number;
	afterLine?: number;
}

const MAX_LCS_CELLS = 200_000;

/** Computes a clean line-level diff using LCS with a safe fallback for very large files. */
export function computeLineDiff(before: string, after: string): DiffRow[] {
	if (before === after) {
		if (!before) return [];
		return before.split("\n").map((text, index) => ({
			kind: "context",
			text,
			beforeLine: index + 1,
			afterLine: index + 1,
		}));
	}
	const a = before === "" ? [] : before.split("\n");
	const b = after === "" ? [] : after.split("\n");

	// Trim common prefix and suffix to keep LCS tight and fast.
	let prefix = 0;
	while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
	let suffix = 0;
	while (
		suffix < a.length - prefix &&
		suffix < b.length - prefix &&
		a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
	) {
		suffix++;
	}

	const aMid = a.slice(prefix, a.length - suffix);
	const bMid = b.slice(prefix, b.length - suffix);

	const rows: DiffRow[] = [];
	for (let i = 0; i < prefix; i++) {
		rows.push({ kind: "context", text: a[i]!, beforeLine: i + 1, afterLine: i + 1 });
	}

	if (aMid.length * bMid.length <= MAX_LCS_CELLS) {
		const m = aMid.length;
		const n = bMid.length;
		const dp = new Uint32Array((m + 1) * (n + 1));
		const stride = n + 1;
		for (let i = m - 1; i >= 0; i--) {
			for (let j = n - 1; j >= 0; j--) {
				dp[i * stride + j] =
					aMid[i] === bMid[j]
						? dp[(i + 1) * stride + (j + 1)]! + 1
						: Math.max(dp[(i + 1) * stride + j]!, dp[i * stride + (j + 1)]!);
			}
		}
		let i = 0;
		let j = 0;
		while (i < m && j < n) {
			if (aMid[i] === bMid[j]) {
				rows.push({ kind: "context", text: aMid[i]!, beforeLine: prefix + i + 1, afterLine: prefix + j + 1 });
				i++;
				j++;
			} else if (dp[(i + 1) * stride + j]! >= dp[i * stride + (j + 1)]!) {
				rows.push({ kind: "remove", text: aMid[i]!, beforeLine: prefix + i + 1 });
				i++;
			} else {
				rows.push({ kind: "add", text: bMid[j]!, afterLine: prefix + j + 1 });
				j++;
			}
		}
		while (i < m) {
			rows.push({ kind: "remove", text: aMid[i]!, beforeLine: prefix + i + 1 });
			i++;
		}
		while (j < n) {
			rows.push({ kind: "add", text: bMid[j]!, afterLine: prefix + j + 1 });
			j++;
		}
	} else {
		for (let i = 0; i < aMid.length; i++) {
			rows.push({ kind: "remove", text: aMid[i]!, beforeLine: prefix + i + 1 });
		}
		for (let j = 0; j < bMid.length; j++) {
			rows.push({ kind: "add", text: bMid[j]!, afterLine: prefix + j + 1 });
		}
	}

	for (let k = 0; k < suffix; k++) {
		const ai = a.length - suffix + k;
		const bi = b.length - suffix + k;
		rows.push({ kind: "context", text: a[ai]!, beforeLine: ai + 1, afterLine: bi + 1 });
	}
	return rows;
}

function visualizeWhitespace(text: string): string {
	return text.replace(/\t/g, "→   ").replace(/ +$/g, (spaces) => "·".repeat(spaces.length));
}

export interface LineDiffProps {
	before: string;
	after: string;
	beforeLabel?: string;
	afterLabel?: string;
	showWhitespace?: boolean;
	maxHeightClass?: string;
	className?: string;
}

export function LineDiff({
	before,
	after,
	beforeLabel = "Before",
	afterLabel = "After",
	showWhitespace = false,
	maxHeightClass = "max-h-72",
	className,
}: LineDiffProps) {
	const rows = useMemo(() => computeLineDiff(before, after), [before, after]);
	const stats = useMemo(() => {
		let added = 0;
		let removed = 0;
		for (const row of rows) {
			if (row.kind === "add") added++;
			else if (row.kind === "remove") removed++;
		}
		return { added, removed };
	}, [rows]);
	const trailingNewlineDiff =
		showWhitespace && before.endsWith("\n") !== after.endsWith("\n");

	return (
		<div className={cn("overflow-hidden rounded-lg border border-border/70 bg-background font-mono text-xs", className)}>
			<div className="flex items-center justify-between gap-3 border-b border-border/60 bg-card/60 px-3 py-1.5 font-ui text-[11px] text-muted-foreground">
				<span className="truncate">
					{beforeLabel} → {afterLabel}
				</span>
				<span className="flex shrink-0 items-center gap-2 tabular-nums">
					{stats.added > 0 && <span className="text-success">+{stats.added}</span>}
					{stats.removed > 0 && <span className="text-error">−{stats.removed}</span>}
					{stats.added === 0 && stats.removed === 0 && !trailingNewlineDiff && <span>No line differences</span>}
				</span>
			</div>
			<div className={cn("overflow-auto py-1", maxHeightClass)}>
				{rows.length === 0 ? (
					<p className="px-3 py-2 font-ui text-xs text-muted-foreground">(empty)</p>
				) : (
					rows.map((row, index) => (
						<div
							key={index}
							className={cn(
								"flex whitespace-pre-wrap break-all px-2 py-0.5 leading-5",
								row.kind === "add" && "bg-success/12 text-foreground",
								row.kind === "remove" && "bg-error/12 text-foreground",
								row.kind === "context" && "text-muted-foreground",
							)}
						>
							<span className="w-7 shrink-0 select-none pr-2 text-right text-[11px] text-muted-foreground/60 tabular-nums">
								{row.beforeLine ?? ""}
							</span>
							<span className="w-7 shrink-0 select-none pr-2 text-right text-[11px] text-muted-foreground/60 tabular-nums">
								{row.afterLine ?? ""}
							</span>
							<span
								aria-hidden="true"
								className={cn(
									"w-4 shrink-0 select-none text-center",
									row.kind === "add" && "text-success",
									row.kind === "remove" && "text-error",
								)}
							>
								{row.kind === "add" ? "+" : row.kind === "remove" ? "−" : " "}
							</span>
							<span className="min-w-0 flex-1">
								{showWhitespace ? visualizeWhitespace(row.text) || "∅" : row.text || " "}
							</span>
						</div>
					))
				)}
				{trailingNewlineDiff && (
					<div className="border-t border-border/50 px-3 py-1.5 font-ui text-[11px] text-warning">
						Trailing newline differs ({beforeLabel}: {before.endsWith("\n") ? "yes ↵" : "none"}, {afterLabel}:{" "}
						{after.endsWith("\n") ? "yes ↵" : "none"})
					</div>
				)}
			</div>
		</div>
	);
}
