"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2Icon, CircleAlertIcon, CircleDotIcon, CircleIcon, XIcon } from "lucide-react";
import type { LessonSession } from "@/src/core";
import { LessonPlan } from "./lesson-plan";
import { Button } from "./ui/button";
import { Disclosure } from "./ui/disclosure";
import { cn } from "@/lib/utils";
import { SplitHandle } from "./ui/split-handle";
import { LESSON_DRAWER_WIDTH, type LessonDrawerMode } from "./lesson-layout";

const phaseLabels: Record<LessonSession["phase"], string> = {
	"quick-check": "Quick check",
	outline: "Outline",
	explanation: "Explanation",
	grill: "Grill",
	"review-gaps": "Review gaps",
	complete: "Complete",
};

interface PhaseEntry {
	revision: number;
	phase: LessonSession["phase"];
	section: string;
}

export function summarizeLessonProgress(session: LessonSession) {
	let total = 0;
	let demonstrated = 0;
	let gaps = 0;
	for (const section of session.sections) {
		for (const objective of section.objectives) {
			total++;
			const latest = session.evidence.findLast((item) => item.objectiveId === objective.id);
			if (!latest) continue;
			if (latest.verdict === "demonstrated" && !latest.assisted) demonstrated++;
			else gaps++;
		}
	}
	return { total, demonstrated, gaps, pending: Math.max(0, total - demonstrated - gaps) };
}

/**
 * Collapsible Lesson Map & Objectives panel (replaces the rigid xl-only 240px rail).
 * Renders inline when space allows and as an overlay drawer on narrower/coding layouts,
 * so widening the window never reduces usable space (B03, M04–M08).
 */
export function LessonNavigation({
	session,
	mode = "inline",
	width = LESSON_DRAWER_WIDTH, maxWidth, onResize,
	onOpenPlan,
	onClose,
}: {
	session: LessonSession;
	mode?: LessonDrawerMode;
	width?: number;
	maxWidth: number;
	onResize: (width: number) => void;
	onOpenPlan: () => void;
	onClose?: () => void;
}) {
	const [history, setHistory] = useState<PhaseEntry[]>([]);
	const [error, setError] = useState("");
	useEffect(() => {
		if (mode === "closed") return;
		let active = true;
		void fetch(`/api/lessons/${session.id}`)
			.then(async (response) => {
				if (!response.ok) throw new Error("Phase history unavailable");
				const data = await response.json();
				if (active) {
					setHistory(data.phaseHistory ?? []);
					setError("");
				}
			})
			.catch(() => {
				if (active) setError("Phase history unavailable");
			});
		return () => {
			active = false;
		};
	}, [mode, session.id, session.revision]);

	useEffect(() => {
		if (mode !== "overlay" || !onClose) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				onClose();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [mode, onClose]);

	const summary = useMemo(() => summarizeLessonProgress(session), [session]);
	const compactHistory = useMemo(() => {
		// Collapse consecutive identical phase+section entries so history stays scannable (M06).
		const items: PhaseEntry[] = [];
		for (const entry of history) {
			const prev = items.at(-1);
			if (prev && prev.phase === entry.phase && prev.section === entry.section) {
				items[items.length - 1] = entry;
			} else {
				items.push(entry);
			}
		}
		return items;
	}, [history]);

	if (mode === "closed") return null;

	const currentSection = session.sections[session.sectionIndex];

	const body = (
		<aside
			aria-label="Lesson map and objectives"
			style={{ width: `${width}px` }}
			className={cn(
				"relative flex h-full shrink-0 flex-col border-r border-border bg-background text-sm",
				mode === "overlay" && "shadow-xl",
			)}
		>
			<SplitHandle orientation="vertical" label="Resize lesson map" min={240} max={maxWidth} value={width}
				className="absolute inset-y-0 right-0" onResize={onResize} onReset={() => onResize(LESSON_DRAWER_WIDTH)} />
			<div className="flex h-15 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
				<div className="min-w-0">
					<h2 className="truncate font-ui text-xs font-medium uppercase tracking-wider text-foreground">
						Lesson map
					</h2>
					<p className="truncate font-ui text-[11px] text-muted-foreground">
						{phaseLabels[session.phase]}
						{summary.total > 0 && ` · ${summary.demonstrated}/${summary.total} mastered`}
					</p>
				</div>
				{onClose && (
					<Button
						type="button"
						size="icon-xs"
						variant="ghost"
						aria-label="Close lesson map"
						onClick={onClose}
					>
						<XIcon className="size-3.5" aria-hidden="true" />
					</Button>
				)}
			</div>

			<div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4">
				{session.sections.length > 0 ? (
					<section aria-label="Section map">
						<LessonPlan session={session} onOpen={onOpenPlan} />
					</section>
				) : (
					<p className="font-prose text-xs leading-relaxed text-muted-foreground">
						Your section map appears after the opening check.
					</p>
				)}

				{currentSection && (
					<section aria-label="Current objectives" className="space-y-2.5 border-t border-border/60 pt-4">
						<div className="flex items-baseline justify-between gap-2">
							<h3 className="font-prose text-sm font-semibold text-foreground">
								{currentSection.title}
							</h3>
							<span className="shrink-0 font-ui text-[11px] text-muted-foreground tabular-nums">
								{session.sectionIndex + 1}/{session.sections.length}
							</span>
						</div>
						<ul className="space-y-2.5">
							{currentSection.objectives.map((objective) => {
								const evidence = session.evidence.findLast((item) => item.objectiveId === objective.id);
								const state = !evidence
									? "pending"
									: evidence.assisted
										? "retest"
										: evidence.verdict === "demonstrated"
											? "mastered"
											: "gap";
								const label =
									state === "mastered"
										? "Mastered"
										: state === "retest"
											? "Retest unassisted"
											: state === "gap"
												? "Needs review"
												: "Not assessed";
								return (
									<li key={objective.id} className="flex items-start gap-2">
										{state === "mastered" ? (
											<CheckCircle2Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-success" />
										) : state === "gap" || state === "retest" ? (
											<CircleAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
										) : (
											<CircleIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60" />
										)}
										<div className="min-w-0 flex-1">
											<p className="font-prose text-xs leading-snug text-foreground">
												{objective.description}
											</p>
											<span
												className={cn(
													"font-ui text-[11px]",
													state === "mastered"
														? "text-success"
														: state === "gap" || state === "retest"
															? "text-warning"
															: "text-muted-foreground",
												)}
											>
												{label}
											</span>
										</div>
									</li>
								);
							})}
						</ul>
					</section>
				)}

				{session.sections.length > 1 && (
					<section aria-label="All sections" className="space-y-1.5 border-t border-border/60 pt-4">
						<h3 className="font-ui text-[11px] uppercase tracking-wider text-muted-foreground">
							Sections
						</h3>
						<ol className="space-y-1">
							{session.sections.map((sec, idx) => {
								const done = session.phase === "complete" || idx < session.sectionIndex;
								const current = session.phase !== "complete" && idx === session.sectionIndex;
								return (
									<li
										key={sec.id}
										className={cn(
											"flex items-center gap-2 rounded-md px-2 py-1 text-xs",
											current ? "bg-accent/70 text-foreground" : "text-muted-foreground",
										)}
									>
										{done ? (
											<CheckCircle2Icon aria-hidden="true" className="size-3 shrink-0 text-success" />
										) : current ? (
											<CircleDotIcon aria-hidden="true" className="size-3 shrink-0 text-foreground" />
										) : (
											<CircleIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground/50" />
										)}
										<span className="min-w-0 flex-1 truncate font-prose">{sec.title}</span>
									</li>
								);
							})}
						</ol>
					</section>
				)}

				<div className="border-t border-border/60 pt-3">
					<Disclosure
						variant="plain"
						title="Timeline"
						meta={compactHistory.length ? `${compactHistory.length}` : undefined}
					>
						{error ? (
							<p className="font-ui text-xs text-muted-foreground">{error}</p>
						) : compactHistory.length === 0 ? (
							<p className="font-ui text-xs text-muted-foreground">No phase transitions yet.</p>
						) : (
							<ol className="space-y-2">
								{compactHistory.map((entry, index) => {
									const isCurrent = index === compactHistory.length - 1;
									return (
										<li
											key={entry.revision}
											className={cn(
												"flex items-baseline justify-between gap-2 font-ui text-[11px]",
												isCurrent ? "text-foreground" : "text-muted-foreground",
											)}
										>
											<span className="truncate">
												{phaseLabels[entry.phase]}
												{entry.section ? ` · ${entry.section}` : ""}
											</span>
											{isCurrent && <span className="shrink-0 text-muted-foreground">now</span>}
										</li>
									);
								})}
							</ol>
						)}
					</Disclosure>
				</div>
			</div>
		</aside>
	);

	if (mode === "overlay") {
		return (
			<div className="absolute inset-0 z-30 flex">
				{body}
				<button
					type="button"
					aria-label="Close lesson map"
					onClick={onClose}
					className="flex-1 bg-background/50 backdrop-blur-[1px]"
				/>
			</div>
		);
	}

	return body;
}
