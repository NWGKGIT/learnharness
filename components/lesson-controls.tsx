"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2Icon, CircleAlertIcon } from "lucide-react";
import { Button } from "./ui/button";
import { Hint } from "./ui/hint";
import { learningModes } from "./learning-mode";
import { summarizeLessonProgress } from "./lesson-navigation";
import type { LessonSession, LessonAction } from "@/src/core";

const labels: Record<LessonSession["phase"], string> = {
	"quick-check": "Quick check",
	outline: "Lesson outline",
	explanation: "Explanation",
	grill: "Grill",
	"review-gaps": "Review gaps",
	complete: "Complete",
};

async function readLesson(chatId: string): Promise<LessonSession> {
	const response = await fetch(`/api/lessons/${chatId}`, { cache: "no-store" });
	if (!response.ok) throw new Error("Could not load lesson progress");
	return (await response.json()).session;
}

export function useLessonControls(chatId: string | null, busy: boolean, onContinue: (text: string) => void) {
	const [record, setSession] = useState<LessonSession | null>(null);
	const session = record?.id === chatId ? record : null;
	const [error, setError] = useState("");
	const [saving, setSaving] = useState(false);
	function applySession(next: LessonSession) {
		setSession((current) => (current?.id === next.id && current.revision >= next.revision ? current : next));
	}
	useEffect(() => {
		if (!chatId) return;
		let active = true;
		const refresh = async () => {
			try {
				const next = await readLesson(chatId);
				if (active) applySession(next);
			} catch (e) {
				if (active) setError(String(e));
			}
		};
		void refresh();
		const timer = busy ? setInterval(() => void refresh(), 1500) : undefined;
		return () => {
			active = false;
			clearInterval(timer);
		};
	}, [chatId, busy]);
	async function act(action: LessonAction, text: string) {
		if (!chatId || !session || saving || busy) return;
		setSaving(true);
		setError("");
		try {
			const response = await fetch(`/api/lessons/${chatId}`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ revision: session.revision, action }),
			});
			const data = await response.json();
			if (response.status === 409) {
				const next = await readLesson(chatId);
				applySession(next);
				setError(
					next.revision !== session.revision
						? "Lesson progress changed. Choose an action for the current phase."
						: data.error,
				);
				return;
			}
			if (!response.ok) throw new Error(data.error);
			applySession(data.session);
			onContinue(text);
		} catch (e) {
			setError(e instanceof Error ? e.message : "Could not update lesson");
		} finally {
			setSaving(false);
		}
	}
	return { session, error, disabled: busy || saving, act };
}

export function LessonControls({ session, error, disabled, act }: ReturnType<typeof useLessonControls>) {
	const summary = useMemo(() => (session ? summarizeLessonProgress(session) : null), [session]);
	if (!session) return error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null;
	const { phase, sections, sectionIndex, entryPoint } = session;
	const mode = learningModes.find((item) => item.value === session.mode)!;
	const outline = phase === "outline";
	const progress = !outline && phase !== "complete" && sections.length > 0;
	const grill =
		phase === "explanation" ||
		phase === "review-gaps" ||
		(outline && entryPoint === "grill" && sections.length > 0);
	const currentSection = progress ? sections[sectionIndex] : undefined;
	const hasActions =
		phase === "quick-check" ||
		(outline && sections.length > 0 && entryPoint !== "grill") ||
		(phase === "review-gaps" && session.mode === "guided") ||
		grill;

	return (
		<section
			aria-label="Lesson progress"
			className={
				hasActions
					? outline
						? "mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 font-prose text-sm"
						: "my-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 border-y border-border/60 py-3 font-ui text-xs"
					: "my-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border/40 pt-3 font-ui text-xs"
			}
		>
			<div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
				<span aria-live="polite" className="font-medium text-foreground">
					{outline && sections.length
						? `${sections.length} section${sections.length === 1 ? "" : "s"}`
						: labels[phase]}
					{progress && ` · Section ${sectionIndex + 1} of ${sections.length}`}
				</span>
				{currentSection && (
					<span className="truncate font-prose text-xs text-muted-foreground">
						{currentSection.title}
					</span>
				)}
				{summary && summary.total > 0 && (
					<span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
						{summary.demonstrated > 0 && (
							<span className="inline-flex items-center gap-1 text-success">
								<CheckCircle2Icon className="size-3" aria-hidden="true" />
								{summary.demonstrated}/{summary.total} mastered
							</span>
						)}
						{summary.gaps > 0 && (
							<span className="inline-flex items-center gap-1 text-warning">
								<CircleAlertIcon className="size-3" aria-hidden="true" />
								{summary.gaps} {summary.gaps === 1 ? "gap" : "gaps"}
							</span>
						)}
					</span>
				)}
				<Hint label={mode.description} side="top">
					<span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
						{mode.label}
					</span>
				</Hint>
				{phase === "complete" && (
					<Link
						className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
						href={entryPoint === "grill" ? "/grill" : "/learn"}
					>
						New {entryPoint === "grill" ? "grill" : "lesson"}
					</Link>
				)}
			</div>
			{outline && sections.length > 0 && <p className="text-sm text-muted-foreground">Ask for changes in chat, or lock these objectives to {entryPoint === "grill" ? "start the grill" : "begin the lesson"}.</p>}
			{hasActions && (
				<div className="flex flex-wrap items-center gap-2">
					{phase === "quick-check" && (
						<Button
							size="sm"
							variant="outline"
							disabled={disabled}
							onClick={() =>
								void act(
									{ type: "finish-diagnostic" },
									"Skip the remaining opening check and prepare my lesson outline.",
								)
							}
						>
							Skip quick check
						</Button>
					)}
					{outline && sections.length > 0 && entryPoint !== "grill" && (
						<Button
							size="sm"
							disabled={disabled}
							onClick={() =>
								void act({ type: "start-explanation" }, "Explain the first section comprehensively.")
							}
						>
							Lock objectives
						</Button>
					)}
					{phase === "review-gaps" && session.mode === "guided" && (
						<Button
							size="sm"
							variant="outline"
							disabled={disabled}
							onClick={() =>
								void act(
									{ type: "continue-with-gaps" },
									entryPoint === "grill"
										? "Continue with these gaps recorded; grill the next section if there is one."
										: "Continue with these gaps recorded; explain the next section if there is one.",
								)
							}
						>
							Continue with gaps
						</Button>
					)}
					{grill && (
						<Button
							size="sm"
							disabled={disabled}
							onClick={() =>
								void act(
									{ type: "start-grill" },
									"I am ready. Start the grill for this section, focusing on any remaining gaps.",
								)
							}
						>
							{outline ? "Lock objectives" : phase === "review-gaps" ? "Retest" : "Start grill"}
						</Button>
					)}
				</div>
			)}
			{error && (
				<p role="alert" className="w-full text-destructive">
					{error}
				</p>
			)}
		</section>
	);
}
