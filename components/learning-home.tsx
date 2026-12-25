"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightIcon, BookOpenIcon, FlameIcon } from "lucide-react";
import { learningModes, LearningModePicker } from "./learning-mode";
import { DraftShell } from "./new-session";
import { SetupDialog } from "./setup-dialog";
import { useModelSetup, ZeroKeysPill, selectedModelUnavailable, openModelPicker } from "./setup-cta";
import { stashOpeningPrompt } from "./opening-prompt";
import { cn } from "@/lib/utils";
import type { ChatListItem, LessonSession } from "@/src/core";

export function LearningHome({
	initialTopic = "",
	entryPoint = "lesson",
	initialConfigured = false,
}: {
	initialTopic?: string;
	entryPoint?: "lesson" | "grill";
	initialConfigured?: boolean;
}) {
	const router = useRouter();
	const [topic, setTopic] = useState(initialTopic);
	const topicRef = useRef(initialTopic);
	const [mode, setMode] = useState<"" | LessonSession["mode"]>("");
	const [busy, setBusy] = useState(false);
	const starting = useRef(false);
	const created = useRef<{ identity: string; id: string } | null>(null);
	const [error, setError] = useState("");
	const [setupOpen, setSetupOpen] = useState(false);
	const [recentLessons, setRecentLessons] = useState<ChatListItem[]>([]);
	const { catalog, configured, zeroKeys } = useModelSetup(initialConfigured);

	useEffect(() => {
		let active = true;
		void fetch("/api/chats", { cache: "no-store" })
			.then((r) => (r.ok ? r.json() : null))
			.then((data) => {
				if (!active || !Array.isArray(data)) return;
				const items = (data as ChatListItem[]).filter((item) => item.kind !== "practice").slice(0, 3);
				setRecentLessons(items);
			})
			.catch(() => {});
		return () => {
			active = false;
		};
	}, []);

	async function start() {
		const text = topicRef.current.trim();
		if (!text || starting.current) return;
		if (!mode) {
			setError("Choose Guided or Strict mastery before starting.");
			return;
		}
		if (!configured || zeroKeys) {
			setSetupOpen(true);
			return;
		}
		const strong = catalog?.slots.strong?.model;
		if (selectedModelUnavailable(catalog, strong ? `${strong.provider}:${strong.id}` : undefined)) {
			openModelPicker();
			return;
		}
		starting.current = true;
		setBusy(true);
		setError("");
		try {
			const identity = JSON.stringify([text, mode, entryPoint, catalog?.slots.strong]);
			if (created.current?.identity !== identity) {
				const response = await fetch("/api/lessons", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ topic: text, mode, entryPoint }),
				});
				const data = await response.json();
				if (!response.ok) throw new Error(data.error);
				created.current = { identity, id: data.session.id };
			}
			const prompt =
				entryPoint === "grill"
					? `Grill me on ${text}. Prepare a graphical topic outline and assessable objectives, then wait for me to start. Skip the diagnostic and initial explanation.`
					: `I want to learn ${text}. Begin with a brief diagnostic, then a comprehensive lesson.`;
			if (!stashOpeningPrompt(created.current.id, prompt)) {
				throw new Error("Could not save the opening prompt. Your draft is preserved; please retry.");
			}
			router.push(`/chat/${created.current.id}`);
		} catch (e) {
			setError(e instanceof Error ? e.message : "Could not start session");
			starting.current = false;
			setBusy(false);
		}
	}

	const isGrill = entryPoint === "grill";
	const selectedMode = learningModes.find((item) => item.value === mode);

	return (
		<>
			<DraftShell
				busy={busy}
				text={topic}
				onChange={(value) => {
					topicRef.current = value;
					setTopic(value);
				}}
				onSend={() => void start()}
				title={isGrill ? "Grill" : "Learn"}
				description={
					isGrill
						? "Skip straight to an assessment outline and repair gaps as they surface."
						: "Opening check, structured explanation, and mastery grill."
				}
				placeholder={isGrill ? "Topic or system to be grilled on…" : "Topic or concept to learn…"}
				sendEnabled={!!mode}
				beforeComposer={
					<div className="pointer-events-auto mb-2 w-full space-y-2.5">
						<div className="flex flex-wrap items-center gap-2">
							<span className="inline-flex items-center gap-1.5 font-ui text-xs text-muted-foreground">
								{isGrill ? (
									<FlameIcon className="size-3.5 text-warning" aria-hidden="true" />
								) : (
									<BookOpenIcon className="size-3.5 text-foreground" aria-hidden="true" />
								)}
								Advancement
							</span>
							<div role="radiogroup" aria-label="Advancement mode" className="inline-flex items-center gap-1">
								{learningModes.map((option) => {
									const active = mode === option.value;
									return (
										<button
											key={option.value}
											type="button"
											role="radio"
											aria-checked={active}
											disabled={busy}
											onClick={() => {
												setMode(option.value);
												setError("");
											}}
											className={cn(
												"rounded-md border px-2.5 py-1 font-ui text-xs transition-colors",
												active
													? "border-foreground/40 bg-accent text-foreground"
													: "border-border/70 bg-background text-muted-foreground hover:border-border hover:text-foreground",
											)}
										>
											{option.label}
										</button>
									);
								})}
							</div>
							<div className="sr-only">
								<LearningModePicker value={mode} onChange={setMode} disabled={busy} />
							</div>
							{selectedMode ? (
								<span className="font-prose text-xs text-muted-foreground">{selectedMode.description}</span>
							) : (
								topic.trim().length > 0 && (
									<span role="status" className="font-ui text-xs text-warning">
										Select a mode to start
									</span>
								)
							)}
						</div>
						{recentLessons.length > 0 && (
							<div className="flex flex-wrap items-center gap-1.5">
								<span className="font-ui text-[11px] uppercase tracking-wider text-muted-foreground">
									Resume
								</span>
								{recentLessons.map((item) => (
									<Link
										key={item.id}
										href={`/chat/${item.id}`}
										className="inline-flex max-w-56 items-center gap-1 rounded-md border border-border/60 bg-card/60 px-2 py-0.5 font-prose text-xs text-muted-foreground transition-colors hover:border-border hover:text-foreground"
									>
										<span className="truncate">{item.title}</span>
										<ArrowRightIcon className="size-3 shrink-0 opacity-60" aria-hidden="true" />
									</Link>
								))}
							</div>
						)}
						{error && (
							<p role="alert" className="text-xs text-destructive">
								{error}
							</p>
						)}
					</div>
				}
				setupCta={
					zeroKeys ? (
						<ZeroKeysPill inline onOpen={() => setSetupOpen(true)} />
					) : !configured ? (
						<button
							type="button"
							onClick={() => setSetupOpen(true)}
							className="rounded-sm border border-border bg-card px-3 py-1.5 font-ui text-xs text-foreground transition-colors hover:border-muted-foreground/50 hover:bg-accent"
						>
							Set up your models
						</button>
					) : undefined
				}
			/>
			<SetupDialog open={setupOpen} onClose={() => setSetupOpen(false)} onDone={() => setSetupOpen(false)} />
		</>
	);
}
