"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	AlertCircleIcon,
	ArrowLeftIcon,
	CheckCircle2Icon,
	CheckIcon,
	ChevronDownIcon,
	ChevronRightIcon,
	ClockIcon,
	CopyIcon,
	FileCode2Icon,
	GitCompareIcon,
	HistoryIcon,
	KeyboardIcon,
	LockIcon,
	Maximize2Icon,
	Minimize2Icon,
	PlayIcon,
	RotateCcwIcon,
	SearchIcon,
	SendIcon,
	SquareIcon,
	TerminalIcon,
	WandSparklesIcon,
	WrapTextIcon,
	XCircleIcon,
	XIcon,
} from "lucide-react";
import { SetupDialog } from "./settings/programming-languages";
import { CodeEditor, type CodeEditorCursor, type CodeEditorHandle } from "./code-editor";
import { HostMarkdown } from "./host-markdown";
import { HostDialog } from "./host-dialog";
import { ThinSelect } from "./settings/controls";
import { Button } from "./ui/button";
import { ConfirmDialog } from "./ui/confirm-dialog";
import { Disclosure } from "./ui/disclosure";
import { Hint } from "./ui/hint";
import { LineDiff } from "./ui/line-diff";
import { SegmentedTabs } from "./ui/segmented-tabs";
import { SplitHandle } from "./ui/split-handle";
import { BrailleSpinner } from "./braille-spinner";
import { cn } from "@/lib/utils";
import { parseCompilerDiagnostics, type ParsedDiagnostic } from "@/lib/code-intelligence/diagnostics";
import type { CodeLayoutMode } from "./lesson-layout";
import type { ExerciseLanguage, ExerciseRun, PublicCodingExercise } from "@/src/core";

export type ExerciseSubmissionStatus = { text: string; retry?: () => void };

const LANGUAGE_META: Record<ExerciseLanguage, { label: string; filename: string }> = {
	java: { label: "Java", filename: "Main.java" },
	go: { label: "Go", filename: "main.go" },
	python: { label: "Python", filename: "main.py" },
	javascript: { label: "JavaScript", filename: "main.js" },
	typescript: { label: "TypeScript", filename: "main.ts" },
};

const LANGUAGE_OPTIONS = (Object.keys(LANGUAGE_META) as ExerciseLanguage[]).map((value) => ({
	value,
	label: LANGUAGE_META[value].label,
}));

const EDITOR_PREFS_KEY = "lh:code-editor-prefs";

interface EditorPrefs {
	fontSize: number;
	lineWrap: boolean;
	resultsHeight: number;
}

const DEFAULT_PREFS: EditorPrefs = { fontSize: 13, lineWrap: false, resultsHeight: 220 };

function readEditorPrefs(): EditorPrefs {
	if (typeof window === "undefined") return DEFAULT_PREFS;
	try {
		const raw = JSON.parse(window.localStorage.getItem(EDITOR_PREFS_KEY) ?? "null");
		if (!raw || typeof raw !== "object") return DEFAULT_PREFS;
		return {
			fontSize: typeof raw.fontSize === "number" ? Math.max(11, Math.min(20, raw.fontSize)) : 13,
			lineWrap: Boolean(raw.lineWrap),
			resultsHeight: typeof raw.resultsHeight === "number" ? Math.max(120, Math.min(460, raw.resultsHeight)) : 220,
		};
	} catch {
		return DEFAULT_PREFS;
	}
}

function writeEditorPrefs(prefs: EditorPrefs): void {
	if (typeof window === "undefined") return;
	try {
		window.localStorage.setItem(EDITOR_PREFS_KEY, JSON.stringify(prefs));
	} catch {
		// Ignore storage errors.
	}
}

function formatDuration(ms?: number): string | null {
	if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
	if (ms < 1000) return `${Math.round(ms)}ms`;
	return `${(ms / 1000).toFixed(2)}s`;
}

function runFingerprint(language: ExerciseLanguage, source: string, stdin: string, taskId: string | null): string {
	return `${language}\0${taskId ?? "scratch"}\0${stdin}\0${source}`;
}

function humanRunHeadline(run: ExerciseRun): { label: string; tone: "success" | "error" | "warning" | "muted" } {
	if (run.status === "running") {
		const stage = run.stage === "compile" ? "Compiling…" : run.stage === "execute" ? "Running…" : "Starting container…";
		return { label: stage, tone: "muted" };
	}
	if (run.status === "unavailable") return { label: "Runtime unavailable", tone: "warning" };
	if (run.status === "cancelled") return { label: "Run cancelled", tone: "muted" };
	if (run.status === "timeout") {
		return {
			label: run.stage === "compile" ? "Compilation timed out" : "Execution timed out",
			tone: "warning",
		};
	}
	if (run.stage === "compile" && run.status === "failed") {
		return { label: "Compilation failed", tone: "error" };
	}
	if (run.results && run.results.length > 0) {
		const passed = run.results.filter((item) => item.passed).length;
		const kind = run.purpose === "submission" ? "tests" : "examples";
		if (run.status === "passed") return { label: `${passed}/${run.results.length} ${kind} passed`, tone: "success" };
		return { label: `${passed}/${run.results.length} ${kind} passed`, tone: "error" };
	}
	if (run.status === "passed") return { label: "Ran cleanly", tone: "success" };
	return { label: run.exitCode !== null ? `Exited with code ${run.exitCode}` : "Execution failed", tone: "error" };
}

export function ExerciseWorkspace({
	lessonId,
	open,
	busy,
	onOpen,
	revision,
	onSubmit,
	onSubmissionStatus,
	onClose,
	layoutMode = "split",
	maximized = false,
	onToggleMaximize,
	companionTabs,
}: {
	lessonId: string;
	open: boolean;
	onOpen: (open: boolean) => void;
	revision?: number;
	busy: boolean;
	onSubmit: (answer: string, retry: boolean, accepted: () => void, settled: () => void) => Promise<boolean>;
	onSubmissionStatus: (status: ExerciseSubmissionStatus) => void;
	onClose: () => void;
	layoutMode?: CodeLayoutMode;
	maximized?: boolean;
	onToggleMaximize?: () => void;
	companionTabs?: { active: "code" | "side"; onSelect: (tab: "code" | "side") => void };
}) {
	const editorRef = useRef<CodeEditorHandle>(null);
	const [exercise, setExercise] = useState<PublicCodingExercise | null>(null);
	const [loadedExerciseId, setLoadedExerciseId] = useState<string | null>(null);
	const pendingSubmission = useRef<{ id: string; source: string; language: ExerciseLanguage; taskId?: string } | null>(
		null,
	);
	const [delivery, setDelivery] = useState<{ text: string; retry: boolean } | null>(null);
	const [localSubmissionNotice, setLocalSubmissionNotice] = useState<ExerciseSubmissionStatus | null>(null);
	const sendingAttempt = useRef(false);
	const [blocked, setBlocked] = useState<{ language: ExerciseLanguage; id: string } | null>(null);
	const [setup, setSetup] = useState<ExerciseLanguage | null>(null);
	const [scratch, setScratch] = useState(false);
	const seen = useRef<string | null>(null);
	const url = `/api/lessons/${lessonId}/exercise`;

	const [preferredLanguage, setPreferredLanguage] = useState<ExerciseLanguage>("java");
	const [source, setSource] = useState("");
	const [language, setLanguage] = useState<ExerciseLanguage>("java");
	const [stdin, setStdin] = useState("");
	const [customInputMode, setCustomInputMode] = useState(false);
	const [run, setRun] = useState<ExerciseRun | null>(null);
	const [runHistory, setRunHistory] = useState<ExerciseRun[]>([]);
	const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);
	const [runFingerprintAtStart, setRunFingerprintAtStart] = useState<string | null>(null);
	const [error, setError] = useState("");
	const [starting, setStarting] = useState(false);
	const [briefOpen, setBriefOpen] = useState(true);
	const [resultsOpen, setResultsOpen] = useState(true);
	const [resultsTab, setResultsTab] = useState<"cases" | "output" | "history">("cases");
	const [prefs, setPrefs] = useState<EditorPrefs>(DEFAULT_PREFS);
	const [cursor, setCursor] = useState<CodeEditorCursor>({ line: 1, col: 1, selectionLength: 0 });
	const [copiedCaseId, setCopiedCaseId] = useState<string | null>(null);
	const [formatNotice, setFormatNotice] = useState("");
	const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
	const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);
	const [starterDiffOpen, setStarterDiffOpen] = useState(false);
	const [saveState, setSaveState] = useState<"saved" | "error">("saved");

	const updatePrefs = useCallback((patch: Partial<EditorPrefs>) => {
		setPrefs((previous) => {
			const next = { ...previous, ...patch };
			writeEditorPrefs(next);
			return next;
		});
	}, []);

	useEffect(() => {
		setPrefs(readEditorPrefs());
		void fetch("/api/settings", { cache: "no-store" })
			.then((r) => (r.ok ? r.json() : null))
			.then((data) => {
				const pref = data?.record?.preferredExerciseLanguage ?? data?.preferredExerciseLanguage;
				if (pref && pref in LANGUAGE_META) setPreferredLanguage(pref as ExerciseLanguage);
			})
			.catch(() => {});
	}, []);

	const reportSubmissionStatus = useCallback(
		(status: ExerciseSubmissionStatus) => {
			setLocalSubmissionNotice(status);
			onSubmissionStatus(status);
		},
		[onSubmissionStatus],
	);

	const running = starting || run?.status === "running" || !!pendingSubmission.current || !!delivery;

	useEffect(() => {
		if (running) return;
		let active = true;
		let timer: ReturnType<typeof setTimeout>;
		async function refresh() {
			try {
				const response = await fetch(url);
				if (!response.ok) throw new Error();
				const data = await response.json();
				if (!active) return;
				const id = data.id ?? data.exercise?.id ?? null;
				setExercise(data.exercise ?? null);
				setBlocked(data.setup ? { id, language: data.setup } : null);
				if (id !== seen.current) {
					seen.current = id;
					setScratch(false);
					setCustomInputMode(false);
					setSetup(data.setup ?? null);
					if (id) onOpen(true);
				}
			} catch {
				if (active) setError("Could not refresh the current task.");
			}
			if (active && busy) timer = setTimeout(refresh, 1500);
		}
		void refresh();
		return () => {
			active = false;
			clearTimeout(timer);
		};
	}, [url, busy, open, revision, running, onOpen]);

	const task = scratch ? null : exercise;
	const base = `lh-exercise-${lessonId}`;
	// Keep exact task draft key for existing profile compatibility; scope scratch drafts per language (J11).
	const key = task ? `${base}:task:${task.id}` : `${base}:scratch:${language}`;
	const [loadedKey, setLoadedKey] = useState("");

	useEffect(() => {
		if (loadedKey === key) return;
		let active = true;
		let draft: { source?: string; stdin?: string; language?: ExerciseLanguage; runId?: string } | null = null;
		try {
			const legacy = JSON.parse(localStorage.getItem(base) ?? "null");
			if (legacy?.exerciseId) {
				const target = `${base}:task:${legacy.exerciseId}`;
				if (!localStorage.getItem(target)) localStorage.setItem(target, JSON.stringify(legacy));
				localStorage.removeItem(base);
			} else if (legacy && !task && !localStorage.getItem(`${base}:scratch:${legacy.language ?? preferredLanguage}`)) {
				localStorage.setItem(`${base}:scratch:${legacy.language ?? preferredLanguage}`, JSON.stringify(legacy));
			}
			draft = JSON.parse(localStorage.getItem(key) ?? "null");
		} catch {
			setError("Could not restore the local draft.");
		}
		const nextLanguage = task?.language ?? draft?.language ?? language ?? preferredLanguage;
		const nextSource = draft?.source ?? task?.starter ?? "";
		const nextStdin = draft?.stdin ?? "";
		setSource(nextSource);
		setStdin(nextStdin);
		if (nextLanguage !== language) setLanguage(nextLanguage);
		setLoadedExerciseId(task?.id ?? null);
		setRun(null);
		setSelectedHistoryId(null);
		setRunFingerprintAtStart(null);
		setLoadedKey(key);
		if (draft?.runId) {
			void fetch(`/api/exercises/${draft.runId}`)
				.then((r) => (r.ok ? r.json() : null))
				.then((data) => {
					if (active && data?.run) {
						setRun((previous) => previous ?? data.run);
						setRunFingerprintAtStart(
							runFingerprint(data.run.language, data.run.source, data.run.stdin, task?.id ?? null),
						);
						setResultsOpen(true);
					}
				})
				.catch(() => {});
		}
		return () => {
			active = false;
		};
	}, [key, base, task, language, preferredLanguage, loadedKey]);

	useEffect(() => {
		if (loadedKey !== key) return;
		try {
			localStorage.setItem(
				key,
				JSON.stringify({ source, language, stdin, runId: run?.id, exerciseId: loadedExerciseId }),
			);
			setSaveState("saved");
		} catch {
			setSaveState("error");
			setError("Could not save this draft locally. Copy your code before leaving.");
		}
	}, [key, loadedKey, source, language, stdin, run?.id, loadedExerciseId]);

	useEffect(() => {
		if (run?.status === "unavailable" && open && !blocked && run.language === language) setSetup(run.language);
	}, [run?.id, run?.status, open, blocked, language]);

	useEffect(() => {
		if (run?.status !== "running") return;
		const runId = run.id;
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout>;
		async function poll() {
			try {
				const response = await fetch(`/api/exercises/${runId}`, { signal: controller.signal });
				if (controller.signal.aborted) return;
				if (response.status === 404) {
					setRun((current) => (current?.id === runId ? { ...current, status: "cancelled" } : current));
					setError("The previous exercise run is no longer available.");
					return;
				}
				const data = await response.json();
				if (!response.ok) throw new Error(data.error);
				if (controller.signal.aborted) return;
				setRun(data.run);
				setError("");
				if (data.run.status !== "running") {
					setRunHistory((prev) => {
						const filtered = prev.filter((item) => item.id !== data.run.id);
						return [data.run, ...filtered].slice(0, 10);
					});
					return;
				}
			} catch (err) {
				if (controller.signal.aborted) return;
				setError(err instanceof Error ? err.message : "Could not check the exercise run");
			}
			timer = setTimeout(() => void poll(), 500);
		}
		timer = setTimeout(() => void poll(), 500);
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [run?.id, run?.status]);

	useEffect(() => {
		const pending = pendingSubmission.current;
		if (!pending || run?.id !== pending.id || run.status === "running") return;
		pendingSubmission.current = null;
		if (run.status === "cancelled" || run.status === "unavailable") {
			reportSubmissionStatus({
				text: "Submission did not reach the tutor. Re-run or submit again when ready.",
			});
			return;
		}
		const text = `My solution for coding task ${pending.taskId ?? "scratch code"}:

\`\`\`${pending.language}
${pending.source}
\`\`\`
Run ${run.id}: ${run.status}. ${!run.results ? "Ungraded practice. Give feedback only." : run.previouslyRevealed ? "Hidden tests were already revealed before this attempt; treat it as assisted" : "Hidden tests were not revealed before this attempt"}.
Results: ${JSON.stringify(run.results ?? { stdout: run.stdout, stderr: run.stderr, exitCode: run.exitCode })}
Passing tests alone does not establish conceptual mastery.`;
		reportSubmissionStatus({ text: "Results ready. Sending submission to tutor…" });
		setDelivery({ text, retry: false });
	}, [run, reportSubmissionStatus]);

	useEffect(() => {
		if (!delivery || busy || sendingAttempt.current) return;
		sendingAttempt.current = true;
		reportSubmissionStatus({ text: "Sending submission to tutor…" });
		let received = false;
		let done = false;
		const accepted = () => {
			received = true;
			reportSubmissionStatus({ text: "Tutor received your submission." });
		};
		const settled = () => {
			if (done) return;
			done = true;
			if (!received) {
				reportSubmissionStatus({
					text: "Could not confirm tutor receipt.",
					retry: () => {
						reportSubmissionStatus({ text: "Retrying submission…" });
						setDelivery({ text: delivery.text, retry: true });
					},
				});
			}
			setDelivery(null);
			sendingAttempt.current = false;
		};
		void onSubmit(delivery.text, delivery.retry, accepted, settled).catch(settled);
	}, [busy, delivery, reportSubmissionStatus, onSubmit]);

	const execute = useCallback(
		async (submission = false, forceCustomStdin = false) => {
			if (running || loadedKey !== key || !source.trim()) return;
			setStarting(true);
			setError("");
			setResultsOpen(true);
			setSelectedHistoryId(null);
			const useGradedTask = !!task && loadedExerciseId === task.id && !forceCustomStdin;
			setResultsTab(useGradedTask && task.tests.length > 0 ? "cases" : "output");
			setRunFingerprintAtStart(runFingerprint(language, source, stdin, useGradedTask ? task.id : null));
			if (submission) reportSubmissionStatus({ text: "Running submission tests…" });
			try {
				const response = await fetch("/api/exercises", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						lessonId,
						language,
						source,
						stdin,
						...(useGradedTask ? { exerciseId: task.id, purpose: submission ? "submission" : "examples" } : {}),
					}),
				});
				const data = await response.json();
				if (!response.ok) throw new Error(data.error);
				if (submission) pendingSubmission.current = { id: data.run.id, source, language, taskId: task?.taskId };
				setRun(data.run);
			} catch (err) {
				setError(err instanceof Error ? err.message : "Could not start the exercise run");
				if (submission) reportSubmissionStatus({ text: "Could not start submission. Try again." });
			} finally {
				setStarting(false);
			}
		},
		[running, loadedKey, key, source, task, loadedExerciseId, language, stdin, lessonId, reportSubmissionStatus],
	);

	const requestSubmit = useCallback(() => {
		if (busy || running || !source.trim() || loadedKey !== key || !!blocked) return;
		if (task && task.tests.length > 0 && !task.revealed) {
			setSubmitConfirmOpen(true);
			return;
		}
		void execute(true, false);
	}, [busy, running, source, loadedKey, key, blocked, task, execute]);

	const activeRun = useMemo(() => {
		if (selectedHistoryId) return runHistory.find((item) => item.id === selectedHistoryId) ?? run;
		return run;
	}, [selectedHistoryId, runHistory, run]);

	const currentFingerprint = runFingerprint(language, source, stdin, task && !customInputMode ? task.id : null);
	const isResultStale =
		!!activeRun &&
		activeRun.status !== "running" &&
		((selectedHistoryId && selectedHistoryId !== run?.id) ||
			(runFingerprintAtStart !== null && runFingerprintAtStart !== currentFingerprint) ||
			(activeRun.source !== source || activeRun.language !== language));

	const diagnostics: ParsedDiagnostic[] = useMemo(() => {
		if (!activeRun || isResultStale) return [];
		const combined = [
			activeRun.stderr,
			...(activeRun.results ?? []).map((item) => item.stderr),
		]
			.filter(Boolean)
			.join("\n");
		if (!combined.trim()) return [];
		const seenDiag = new Set<string>();
		return parseCompilerDiagnostics(activeRun.language, combined).filter((item) => {
			const sig = `${item.line}:${item.col}:${item.message}`;
			if (seenDiag.has(sig)) return false;
			seenDiag.add(sig);
			return true;
		});
	}, [activeRun, isResultStale]);

	const handleFormat = useCallback(async () => {
		await editorRef.current?.format();
		setFormatNotice("Formatted");
		setTimeout(() => setFormatNotice(""), 1600);
	}, []);

	const copyInput = useCallback(async (id: string, text: string) => {
		try {
			await navigator.clipboard.writeText(text);
			setCopiedCaseId(id);
			setTimeout(() => setCopiedCaseId((current) => (current === id ? null : current)), 1800);
		} catch {
			// Ignore clipboard failures in restricted contexts.
		}
	}, []);

	const isModifiedFromStarter = !!task && source !== task.starter;
	const hasTaskTests = !!task && task.tests.length > 0;
	const languageLocked = !!task && loadedExerciseId === task.id;
	const meta = LANGUAGE_META[language];

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
			const key = event.key.toLowerCase();
			if (key === "b" && task) {
				event.preventDefault();
				setBriefOpen((v) => !v);
			} else if (key === "r" && run) {
				event.preventDefault();
				setResultsOpen((v) => !v);
			} else if (key === "s" && exercise && !running) {
				event.preventDefault();
				setScratch((v) => !v);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [open, task, run, exercise, running]);

	if (!open) return null;

	const headline = activeRun ? humanRunHeadline(activeRun) : null;
	const firstFailedId = activeRun?.results?.find((item) => !item.passed)?.id ?? null;

	return (
		<aside
			id="exercise-workspace"
			aria-label="Code workspace"
			className="flex h-full w-full min-w-0 flex-1 flex-col overflow-hidden border-l border-border bg-background text-sm"
		>
			{/* Top header aligned to the app's 60px (h-15) TopBar hairline */}
			<header className="flex h-15 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
				<div className="flex min-w-0 items-center gap-2">
					{layoutMode === "sheet" && (
						<Button
							type="button"
							size="xs"
							variant="ghost"
							aria-label="Back to chat"
							onClick={onClose}
							className="shrink-0"
						>
							<ArrowLeftIcon className="size-3.5" aria-hidden="true" />
							Chat
						</Button>
					)}
					{companionTabs ? (
						<SegmentedTabs
							label="Companion panel"
							size="xs"
							value={companionTabs.active}
							onChange={companionTabs.onSelect}
							options={[
								{ value: "code", label: "Code" },
								{ value: "side", label: "Side question" },
							]}
						/>
					) : (
						<div className="flex min-w-0 items-center gap-1.5">
							<FileCode2Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
							<span className="truncate font-ui text-xs font-medium text-foreground">{meta.filename}</span>
						</div>
					)}
					{exercise && (
						<SegmentedTabs
							label="Workspace buffer"
							size="xs"
							value={scratch ? "scratch" : "task"}
							onChange={(next) => {
								if (!running) setScratch(next === "scratch");
							}}
							options={[
								{ value: "task", label: "Task", disabled: running },
								{ value: "scratch", label: "Scratch", disabled: running },
							]}
						/>
					)}
				</div>
				<div className="flex shrink-0 items-center gap-1">
					{onToggleMaximize && layoutMode !== "sheet" && (
						<Hint label={maximized ? "Restore split view" : "Maximize code workspace"} action="toggle-code-maximize" side="bottom">
							<Button
								type="button"
								size="icon-xs"
								variant="ghost"
								aria-label={maximized ? "Restore split view" : "Maximize code workspace"}
								onClick={onToggleMaximize}
							>
								{maximized ? (
									<Minimize2Icon className="size-3.5" aria-hidden="true" />
								) : (
									<Maximize2Icon className="size-3.5" aria-hidden="true" />
								)}
							</Button>
						</Hint>
					)}
					<Hint label="Close code workspace" side="bottom">
						<Button
							type="button"
							size="icon-xs"
							variant="ghost"
							aria-label="Close code workspace"
							onClick={onClose}
						>
							<XIcon className="size-3.5" aria-hidden="true" />
						</Button>
					</Hint>
				</div>
			</header>

			{/* Blocked runtime setup banner */}
			{blocked && (
				<div className="flex shrink-0 items-center justify-between gap-2 border-b border-warning/40 bg-warning/10 px-3 py-2 text-xs">
					<span className="text-foreground">
						Set up {LANGUAGE_META[blocked.language].label} to open this task.
					</span>
					<Button type="button" size="xs" onClick={() => setSetup(blocked.language)}>
						Set up {LANGUAGE_META[blocked.language].label}
					</Button>
				</div>
			)}

			{/* Inline submission delivery status */}
			{localSubmissionNotice && (
				<div
					role="status"
					className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-card/60 px-3 py-1.5 font-ui text-[11px] text-muted-foreground"
				>
					<span className="truncate">{localSubmissionNotice.text}</span>
					<div className="flex shrink-0 items-center gap-2">
						{localSubmissionNotice.retry && (
							<Button type="button" size="xs" variant="outline" onClick={localSubmissionNotice.retry}>
								Retry
							</Button>
						)}
						<button
							type="button"
							aria-label="Dismiss submission status"
							onClick={() => setLocalSubmissionNotice(null)}
							className="text-muted-foreground hover:text-foreground"
						>
							<XIcon className="size-3" aria-hidden="true" />
						</button>
					</div>
				</div>
			)}

			{/* Independently collapsible task brief (J08, K01, K02) */}
			{task && (
				<section aria-label="Coding task brief" className="shrink-0 border-b border-border/70 bg-card/30">
					<button
						type="button"
						aria-expanded={briefOpen}
						onClick={() => setBriefOpen((open) => !open)}
						className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent/40"
					>
						{briefOpen ? (
							<ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
						) : (
							<ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
						)}
						<span className="min-w-0 flex-1 truncate font-prose text-sm font-semibold text-foreground">
							{task.title}
						</span>
						<span className="shrink-0 font-ui text-[11px] text-muted-foreground">
							{hasTaskTests
								? task.revealed
									? `${task.tests.length} cases`
									: `${task.tests.length} examples · hidden tests`
								: "Practice"}
						</span>
					</button>
					{briefOpen && (
						<div className="max-h-52 space-y-3 overflow-y-auto border-t border-border/50 px-3 py-2.5">
							<div className="lh-prose text-sm text-foreground">
								<HostMarkdown text={task.instructions} />
							</div>
							{hasTaskTests && (
								<div className="space-y-1.5">
									{task.tests.map((test) => (
										<Disclosure
											key={test.id}
											variant="subtle"
											title={
												<span className="font-ui text-xs">
													{test.hidden ? "Revealed" : "Example"} · {test.label}
												</span>
											}
											trailing={
												<>
													<Hint label="Copy input" side="top">
														<Button
															type="button"
															size="icon-xs"
															variant="ghost"
															aria-label={`Copy input for ${test.label}`}
															onClick={() => void copyInput(test.id, test.stdin)}
														>
															{copiedCaseId === test.id ? (
																<CheckIcon className="size-3 text-success" aria-hidden="true" />
															) : (
																<CopyIcon className="size-3" aria-hidden="true" />
															)}
														</Button>
													</Hint>
													<Button
														type="button"
														size="xs"
														variant="ghost"
														className="h-6 px-1.5 font-ui text-[11px]"
														onClick={() => {
															setStdin(test.stdin);
															setCustomInputMode(true);
														}}
													>
														Try input
													</Button>
												</>
											}
										>
											<div className="grid gap-2 sm:grid-cols-2">
												<div>
													<p className="mb-1 font-ui text-[11px] uppercase tracking-wider text-muted-foreground">
														Input
													</p>
													<pre className="max-h-24 overflow-auto rounded bg-background p-2 font-mono text-xs text-foreground">
														{test.stdin || "(empty)"}
													</pre>
												</div>
												<div>
													<p className="mb-1 font-ui text-[11px] uppercase tracking-wider text-muted-foreground">
														Expected
													</p>
													<pre className="max-h-24 overflow-auto rounded bg-background p-2 font-mono text-xs text-foreground">
														{test.expected || "(empty)"}
													</pre>
												</div>
											</div>
										</Disclosure>
									))}
								</div>
							)}
						</div>
					)}
				</section>
			)}

			{/* Compact editor toolbar */}
			<div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-border/60 bg-background px-3 py-1.5">
				<div className="flex items-center gap-1.5">
					<ThinSelect
						value={language}
						options={LANGUAGE_OPTIONS}
						ariaLabel="Programming language"
						disabled={running || languageLocked}
						onChange={(next) => setLanguage(next)}
						className="h-7 px-2"
					/>
					{languageLocked && (
						<Hint label="Language is locked by this task" side="bottom">
							<span className="inline-flex items-center text-muted-foreground" aria-label="Language locked by task">
								<LockIcon className="size-3" aria-hidden="true" />
							</span>
						</Hint>
					)}
					{formatNotice && (
						<span role="status" className="font-ui text-[11px] text-success">
							{formatNotice}
						</span>
					)}
				</div>

				<div className="flex items-center gap-0.5">
					<Hint label="Format code (Shift+Alt+F)" side="bottom">
						<Button
							type="button"
							size="icon-xs"
							variant="ghost"
							aria-label="Format code"
							disabled={running}
							onClick={() => void handleFormat()}
						>
							<WandSparklesIcon className="size-3.5" aria-hidden="true" />
						</Button>
					</Hint>
					<Hint label="Find and replace (Ctrl+F)" side="bottom">
						<Button
							type="button"
							size="icon-xs"
							variant="ghost"
							aria-label="Find and replace"
							onClick={() => editorRef.current?.openSearch()}
						>
							<SearchIcon className="size-3.5" aria-hidden="true" />
						</Button>
					</Hint>
					<Hint label={prefs.lineWrap ? "Disable line wrap" : "Enable line wrap"} side="bottom">
						<Button
							type="button"
							size="icon-xs"
							variant="ghost"
							aria-label="Toggle line wrap"
							aria-pressed={prefs.lineWrap}
							onClick={() => updatePrefs({ lineWrap: !prefs.lineWrap })}
							className={prefs.lineWrap ? "bg-accent text-foreground" : "text-muted-foreground"}
						>
							<WrapTextIcon className="size-3.5" aria-hidden="true" />
						</Button>
					</Hint>
					<div className="mx-0.5 flex items-center rounded border border-border/60 font-ui text-[11px]">
						<button
							type="button"
							aria-label="Decrease editor font size"
							disabled={prefs.fontSize <= 11}
							onClick={() => updatePrefs({ fontSize: Math.max(11, prefs.fontSize - 1) })}
							className="px-1.5 py-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"
						>
							−
						</button>
						<span className="px-1 tabular-nums text-muted-foreground">{prefs.fontSize}</span>
						<button
							type="button"
							aria-label="Increase editor font size"
							disabled={prefs.fontSize >= 20}
							onClick={() => updatePrefs({ fontSize: Math.min(20, prefs.fontSize + 1) })}
							className="px-1.5 py-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"
						>
							+
						</button>
					</div>
					{task && isModifiedFromStarter && (
						<>
							<Hint label="Compare with starter code" side="bottom">
								<Button
									type="button"
									size="icon-xs"
									variant="ghost"
									aria-label="Compare with starter code"
									onClick={() => setStarterDiffOpen(true)}
								>
									<GitCompareIcon className="size-3.5" aria-hidden="true" />
								</Button>
							</Hint>
							<Hint label="Reset to starter code" side="bottom">
								<Button
									type="button"
									size="icon-xs"
									variant="ghost"
									aria-label="Reset to starter code"
									disabled={running}
									onClick={() => setResetConfirmOpen(true)}
								>
									<RotateCcwIcon className="size-3.5" aria-hidden="true" />
								</Button>
							</Hint>
						</>
					)}
				</div>
			</div>

			{/* Full-height CodeMirror 6 editor */}
			<div className="relative flex min-h-40 flex-1 flex-col overflow-hidden">
				<CodeEditor
					ref={editorRef}
					key={key}
					source={source}
					language={language}
					onChange={setSource}
					diagnostics={diagnostics}
					fontSize={prefs.fontSize}
					lineWrap={prefs.lineWrap}
					readOnly={running}
					className="h-full min-h-0 flex-1 rounded-none border-0"
					ariaLabel="Exercise source code"
					ariaDescribedBy="exercise-editor-status"
					onCursorChange={setCursor}
					onFormat={handleFormat}
					onRun={() => void execute(false, customInputMode)}
					onSubmit={requestSubmit}
				/>
			</div>

			{/* Custom stdin drawer (always visible for practice/scratch; toggleable on graded tasks without revealing hidden tests) */}
			{(!hasTaskTests || customInputMode) && (
				<div className="shrink-0 border-t border-border/60 bg-card/30 px-3 py-2">
					<div className="mb-1 flex items-center justify-between gap-2">
						<label htmlFor={`stdin-${lessonId}`} className="font-ui text-[11px] uppercase tracking-wider text-muted-foreground">
							{hasTaskTests ? "Custom input (leaves graded draft intact)" : "Standard input"}
						</label>
						{hasTaskTests && (
							<button
								type="button"
								onClick={() => setCustomInputMode(false)}
								className="font-ui text-[11px] text-muted-foreground hover:text-foreground"
							>
								Back to examples
							</button>
						)}
					</div>
					<textarea
						id={`stdin-${lessonId}`}
						aria-label="Standard input"
						rows={2}
						value={stdin}
						onChange={(event) => setStdin(event.target.value)}
						placeholder="Enter input passed to stdin…"
						className="w-full resize-y rounded-md border border-border/70 bg-background px-2.5 py-1.5 font-mono text-xs text-foreground placeholder:text-muted-foreground/60"
					/>
				</div>
			)}

			{/* Compact IDE status strip + sticky Run / Stop / Submit action bar */}
			<div className="shrink-0 border-t border-border bg-card/40 px-3 py-2">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex flex-wrap items-center gap-1.5">
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={running || loadedKey !== key || !source.trim()}
							onClick={() => void execute(false, customInputMode)}
						>
							<PlayIcon className="size-3.5" aria-hidden="true" />
							{hasTaskTests && !customInputMode ? "Run examples" : "Run"}
						</Button>
						{hasTaskTests && (
							<Hint label="Try custom stdin without revealing hidden tests" side="top">
								<Button
									type="button"
									size="sm"
									variant="ghost"
									aria-pressed={customInputMode}
									disabled={running}
									onClick={() => setCustomInputMode((value) => !value)}
									className={customInputMode ? "bg-accent text-foreground" : "text-muted-foreground"}
								>
									<TerminalIcon className="size-3.5" aria-hidden="true" />
									<span className="hidden sm:inline">Custom</span>
								</Button>
							</Hint>
						)}
						{run?.status === "running" && (
							<Button
								type="button"
								size="sm"
								variant="destructive"
								onClick={() => {
									void fetch(`/api/exercises/${run.id}`, { method: "DELETE" }).catch((err) =>
										setError(String(err)),
									);
								}}
							>
								<SquareIcon className="size-3" aria-hidden="true" />
								Stop
							</Button>
						)}
					</div>

					<Button
						type="button"
						size="sm"
						variant="default"
						disabled={busy || running || !source.trim() || loadedKey !== key || !!blocked}
						onClick={requestSubmit}
					>
						<SendIcon className="size-3.5" aria-hidden="true" />
						Submit answer
					</Button>
				</div>

				<div
					id="exercise-editor-status"
					className="mt-1.5 flex items-center justify-between gap-2 font-ui text-[11px] text-muted-foreground"
				>
					<span className="truncate tabular-nums">
						Ln {cursor.line}, Col {cursor.col}
						{cursor.selectionLength > 0 ? ` (${cursor.selectionLength} sel)` : ""}
						{" · "}
						{saveState === "error" ? "Draft unsaved" : isModifiedFromStarter ? "Modified · Saved locally" : "Saved"}
						{diagnostics.length > 0 && (
							<span className="ml-2 text-error">
								· {diagnostics.length} {diagnostics.length === 1 ? "diagnostic" : "diagnostics"}
							</span>
						)}
					</span>
					<Hint
						label="Ctrl+Space: complete · Ctrl/⌘+Enter: run · Ctrl/⌘+Shift+Enter: submit · Shift+Alt+F: format · Alt+B/R/S: brief/results/scratch · ?: all shortcuts"
						side="top"
					>
						<span className="inline-flex shrink-0 items-center gap-1 text-muted-foreground/80">
							<KeyboardIcon className="size-3" aria-hidden="true" />
							<span>Shortcuts</span>
						</span>
					</Hint>
				</div>
			</div>

			{error && (
				<div role="alert" className="shrink-0 border-t border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
					{error}
				</div>
			)}

			{/* Resizable Execution Results Panel (K03–K08) */}
			{activeRun && (
				<>
					{resultsOpen && (
						<SplitHandle
							orientation="horizontal"
							invert
							label="Resize execution output"
							value={prefs.resultsHeight}
							min={120}
							max={420}
							onResize={(next) => updatePrefs({ resultsHeight: next })}
							onReset={() => updatePrefs({ resultsHeight: DEFAULT_PREFS.resultsHeight })}
						/>
					)}
					<section
						aria-label="Execution result"
						style={resultsOpen ? { height: `${prefs.resultsHeight}px` } : undefined}
						className="flex shrink-0 flex-col overflow-hidden border-t border-border bg-background"
					>
						<div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-card/40 px-3 py-1.5 font-ui text-xs">
							<button
								type="button"
								aria-expanded={resultsOpen}
								onClick={() => setResultsOpen((value) => !value)}
								className="flex min-w-0 items-center gap-1.5 text-left"
							>
								{resultsOpen ? (
									<ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
								) : (
									<ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
								)}
								{activeRun.status === "running" ? (
									<BrailleSpinner label={headline?.label ?? "Running"} />
								) : headline?.tone === "success" ? (
									<CheckCircle2Icon className="size-3.5 shrink-0 text-success" aria-hidden="true" />
								) : headline?.tone === "warning" ? (
									<AlertCircleIcon className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
								) : headline?.tone === "error" ? (
									<XCircleIcon className="size-3.5 shrink-0 text-error" aria-hidden="true" />
								) : (
									<ClockIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
								)}
								<span
									aria-live="polite"
									className={cn(
										"truncate font-medium",
										headline?.tone === "success" && "text-success",
										headline?.tone === "error" && "text-error",
										headline?.tone === "warning" && "text-warning",
										headline?.tone === "muted" && "text-muted-foreground",
									)}
								>
									{headline?.label}
								</span>
								{formatDuration(activeRun.durationMs) && (
									<span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
										{formatDuration(activeRun.durationMs)}
									</span>
								)}
								{isResultStale && (
									<span className="shrink-0 rounded bg-warning/15 px-1.5 py-0.5 text-[10px] text-warning">
										Outdated
									</span>
								)}
							</button>

							<div className="flex items-center gap-1.5">
								{activeRun.status === "unavailable" && (
									<Button type="button" size="xs" variant="outline" onClick={() => setSetup(activeRun.language)}>
										Set up {LANGUAGE_META[activeRun.language].label}
									</Button>
								)}
								{resultsOpen && (
									<SegmentedTabs
										label="Result view"
										size="xs"
										value={resultsTab}
										onChange={setResultsTab}
										options={[
											...(activeRun.results && activeRun.results.length > 0
												? [{ value: "cases" as const, label: `Cases (${activeRun.results.length})` }]
												: []),
											{ value: "output" as const, label: "Output" },
											...(runHistory.length > 1
												? [{ value: "history" as const, label: `Runs (${runHistory.length})` }]
												: []),
										]}
									/>
								)}
							</div>
						</div>

						{resultsOpen && (
							<div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3 text-xs">
								{/* Clickable compiler diagnostics (K06) */}
								{diagnostics.length > 0 && (
									<div className="space-y-1">
										<p className="font-ui text-[11px] uppercase tracking-wider text-muted-foreground">
											Diagnostics
										</p>
										<ul className="space-y-1">
											{diagnostics.map((item, idx) => (
												<li key={`${item.line}:${item.col}:${idx}`}>
													<button
														type="button"
														onClick={() => editorRef.current?.jumpTo(item.line, item.col)}
														className="flex w-full items-start gap-2 rounded-md border border-error/30 bg-error/8 px-2.5 py-1.5 text-left font-mono text-xs transition-colors hover:bg-error/15"
													>
														<span className="shrink-0 tabular-nums text-error">
															L{item.line}:{item.col}
														</span>
														<span className="min-w-0 flex-1 break-words text-foreground">
															{item.message}
														</span>
													</button>
												</li>
											))}
										</ul>
									</div>
								)}

								{/* Cases tab with expected-vs-actual LineDiff */}
								{resultsTab === "cases" && activeRun.results && activeRun.results.length > 0 && (
									<div className="space-y-2">
										{activeRun.results.map((result) => (
											<Disclosure
												key={result.id}
												variant="subtle"
												defaultOpen={result.id === firstFailedId}
												title={
													<span className="inline-flex items-center gap-1.5 font-ui text-xs">
														{result.passed ? (
															<CheckCircle2Icon className="size-3.5 text-success" aria-hidden="true" />
														) : (
															<XCircleIcon className="size-3.5 text-error" aria-hidden="true" />
														)}
														<span className={result.passed ? "text-foreground" : "text-error"}>
															{result.label}
														</span>
													</span>
												}
												meta={formatDuration(result.durationMs) ?? (result.passed ? "Passed" : "Failed")}
											>
												<div className="space-y-2.5">
													<div>
														<p className="mb-1 font-ui text-[11px] uppercase tracking-wider text-muted-foreground">
															Input
														</p>
														<pre className="max-h-24 overflow-auto rounded bg-background p-2 font-mono text-xs text-foreground">
															{result.stdin || "(empty)"}
														</pre>
													</div>
													{result.passed ? (
														<div>
															<p className="mb-1 font-ui text-[11px] uppercase tracking-wider text-muted-foreground">
																Output
															</p>
															<pre className="max-h-28 overflow-auto rounded bg-background p-2 font-mono text-xs text-foreground">
																{result.actual || "(empty)"}
															</pre>
														</div>
													) : (
														<LineDiff
															before={result.expected}
															after={result.actual}
															beforeLabel="Expected"
															afterLabel="Actual"
															showWhitespace
															maxHeightClass="max-h-40"
														/>
													)}
													{result.stderr && (
														<div>
															<p className="mb-1 font-ui text-[11px] uppercase tracking-wider text-error">
																Standard error
															</p>
															<pre className="max-h-32 overflow-auto rounded border border-error/30 bg-background p-2 font-mono text-xs text-error">
																{result.stderr}
															</pre>
														</div>
													)}
												</div>
											</Disclosure>
										))}
									</div>
								)}

								{/* Output tab with separated stdout and stderr */}
								{(resultsTab === "output" || !activeRun.results?.length) && resultsTab !== "history" && (
									<div className="space-y-2.5">
										{activeRun.stdout && (
											<div>
												<p className="mb-1 font-ui text-[11px] uppercase tracking-wider text-muted-foreground">
													Standard output
												</p>
												<pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-card/40 p-2.5 font-mono text-xs text-foreground">
													{activeRun.stdout}
												</pre>
											</div>
										)}
										{activeRun.stderr && (
											<div>
												<p className="mb-1 font-ui text-[11px] uppercase tracking-wider text-error">
													Standard error
												</p>
												<pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border border-error/30 bg-error/6 p-2.5 font-mono text-xs text-error">
													{activeRun.stderr}
												</pre>
											</div>
										)}
										{!activeRun.stdout && !activeRun.stderr && activeRun.status !== "running" && (
											<p className="font-ui text-xs text-muted-foreground">No output produced.</p>
										)}
									</div>
								)}

								{/* Session attempt history tab (K07) */}
								{resultsTab === "history" && (
									<ul className="space-y-1">
										{runHistory.map((item) => {
											const h = humanRunHeadline(item);
											const selected = activeRun.id === item.id;
											return (
												<li key={item.id}>
													<button
														type="button"
														onClick={() => {
															setSelectedHistoryId(item.id);
															setResultsTab(item.results?.length ? "cases" : "output");
														}}
														className={cn(
															"flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left font-ui text-xs transition-colors",
															selected
																? "border-foreground/30 bg-accent text-foreground"
																: "border-border/60 bg-card/30 text-muted-foreground hover:text-foreground",
														)}
													>
														<span className="flex items-center gap-1.5 truncate">
															<HistoryIcon className="size-3 shrink-0" aria-hidden="true" />
															<span className="truncate">{h.label}</span>
														</span>
														<span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
															{formatDuration(item.durationMs) ?? ""} ·{" "}
															{new Date(item.createdAt).toLocaleTimeString([], {
																hour: "2-digit",
																minute: "2-digit",
																second: "2-digit",
															})}
														</span>
													</button>
												</li>
											);
										})}
									</ul>
								)}
							</div>
						)}
					</section>
				</>
			)}

			{/* Setup dialog (HostDialog-based, from Slice 8) */}
			{setup && (
				<SetupDialog
					language={setup}
					close={() => setSetup(null)}
					onReady={async () => {
						if (blocked) {
							const response = await fetch(url, {
								method: "POST",
								headers: { "Content-Type": "application/json" },
								body: JSON.stringify({ id: blocked.id }),
							});
							const data = await response.json();
							if (!response.ok) throw new Error(data.error);
							setExercise(data.exercise);
							setBlocked(null);
							setScratch(false);
						} else {
							setRun(null);
						}
						setSetup(null);
					}}
				/>
			)}

			{/* Reset-to-starter confirmation (J12) */}
			<ConfirmDialog
				open={resetConfirmOpen}
				title="Reset code to starter?"
				description="This replaces your current edits with the task’s starter template. Undo history will remain available until you leave."
				confirmLabel="Reset to starter"
				destructive
				onCancel={() => setResetConfirmOpen(false)}
				onConfirm={() => {
					if (task) setSource(task.starter);
					setResetConfirmOpen(false);
				}}
			/>

			{/* First hidden-test reveal confirmation (K09) */}
			<ConfirmDialog
				open={submitConfirmOpen}
				title="Submit and reveal hidden tests?"
				description="Submitting runs your solution against both example and hidden test cases, reveals the hidden cases afterward, and sends the verified results to your tutor."
				confirmLabel="Submit answer"
				onCancel={() => setSubmitConfirmOpen(false)}
				onConfirm={() => {
					setSubmitConfirmOpen(false);
					void execute(true, false);
				}}
			/>

			{/* Compare against starter dialog (J12) */}
			{task && (
				<HostDialog
					open={starterDiffOpen}
					onClose={() => setStarterDiffOpen(false)}
					aria-label="Compare with starter code"
					backdropProps={{ className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4" }}
					frame={
						<div className="settings-dialog-pop flex max-h-[80vh] w-full max-w-2xl flex-col rounded-xl border border-border bg-background p-4 text-foreground shadow-lg" />
					}
				>
					<div className="mb-3 flex items-center justify-between gap-2">
						<h2 className="font-ui text-sm font-semibold">Changes from starter</h2>
						<Button
							type="button"
							size="icon-xs"
							variant="ghost"
							aria-label="Close diff"
							onClick={() => setStarterDiffOpen(false)}
						>
							<XIcon className="size-3.5" aria-hidden="true" />
						</Button>
					</div>
					<LineDiff
						before={task.starter}
						after={source}
						beforeLabel="Starter"
						afterLabel="Your draft"
						maxHeightClass="max-h-[60vh]"
					/>
				</HostDialog>
			)}
		</aside>
	);
}
