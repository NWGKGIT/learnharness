"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "./ui/button";
import { learningModes } from "./learning-mode";
import type { LessonSession, LessonAction } from "@/src/core";

const labels = { "quick-check": "Quick check", outline: "Lesson outline", explanation: "Explanation", grill: "Grill", "review-gaps": "Review gaps", complete: "Complete" };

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
		setSession(current => current?.id === next.id && current.revision >= next.revision ? current : next);
	}
	useEffect(() => {
		if (!chatId) return;
		let active = true;
		const refresh = async () => {
			try {
				const next = await readLesson(chatId);
				if (active) applySession(next);
			} catch (e) { if (active) setError(String(e)); }
		};
		void refresh();
		const timer = busy ? setInterval(() => void refresh(), 1500) : undefined;
		return () => { active = false; clearInterval(timer); };
	}, [chatId, busy]);
	async function act(action: LessonAction, text: string) {
		if (!chatId || !session || saving || busy) return;
		setSaving(true); setError("");
		try {
			const response = await fetch(`/api/lessons/${chatId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revision: session.revision, action }) });
			const data = await response.json();
			if (response.status === 409) {
				const next = await readLesson(chatId);
				applySession(next);
				setError(next.revision !== session.revision ? "Lesson progress changed. Choose an action for the current phase." : data.error);
				return;
			}
			if (!response.ok) throw new Error(data.error);
			applySession(data.session); onContinue(text);
		} catch (e) { setError(e instanceof Error ? e.message : "Could not update lesson"); }
		finally { setSaving(false); }
	}
	return { session, error, disabled: busy || saving, act };
}

export function LessonControls({ session, error, disabled, act }: ReturnType<typeof useLessonControls>) {
	if (!session) return error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null;
	const { phase, sections, sectionIndex, entryPoint } = session;
	const mode = learningModes.find(item => item.value === session.mode)!;
	const outline = phase === "outline";
	const progress = !outline && phase !== "complete" && sections.length > 0;
	const grill = phase === "explanation" || phase === "review-gaps" || (outline && entryPoint === "grill" && sections.length > 0);
	return <section aria-label="Lesson progress" className="my-3 flex flex-wrap items-start gap-2 font-ui text-sm">
		<details className="mr-auto min-w-0 text-xs text-muted-foreground">
			<summary className="cursor-pointer py-2 hover:text-foreground">
				<span aria-live="polite">{outline && sections.length ? `${sections.length} section${sections.length === 1 ? "" : "s"}` : labels[phase]}
					{progress && ` · Section ${sectionIndex + 1} of ${sections.length}`}</span>
			</summary>
			<p className="max-w-xs pb-2"><strong>{mode.label}</strong> · {mode.description}</p>
			<Link className="underline" href={entryPoint === "grill" ? "/grill" : "/learn"}>Back to {entryPoint === "grill" ? "Grill" : "Learn"}</Link>
		</details>
		{phase === "quick-check" && <Button size="sm" variant="outline" disabled={disabled}
			onClick={() => void act({ type: "finish-diagnostic" }, "Skip the remaining opening check and prepare my lesson outline.")}>Skip quick check</Button>}
		{outline && sections.length > 0 && entryPoint !== "grill" && <Button size="sm" disabled={disabled}
			onClick={() => void act({ type: "start-explanation" }, "Explain the first section comprehensively.")}>Start explanation</Button>}
		{phase === "review-gaps" && session.mode === "guided" && <Button size="sm" variant="outline" disabled={disabled}
			onClick={() => void act({ type: "continue-with-gaps" }, entryPoint === "grill" ? "Continue with these gaps recorded; grill the next section if there is one." : "Continue with these gaps recorded; explain the next section if there is one.")}>Continue with gaps</Button>}
		{grill && <Button size="sm" disabled={disabled}
			onClick={() => void act({ type: "start-grill" }, "I am ready. Start the grill for this section, focusing on any remaining gaps.")}>{phase === "review-gaps" ? "Retest" : "Start grill"}</Button>}
		{error && <p role="alert" className="w-full text-destructive">{error}</p>}
	</section>;
}
