"use client";
import { SetupDialog } from "./settings/programming-languages";
import { useEffect, useRef, useState } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine } from "@codemirror/view";
import {
	defaultKeymap,
	history,
	historyKeymap,
	indentWithTab,
	simplifySelection,
	temporarilySetTabFocusMode,
} from "@codemirror/commands";
import { syntaxHighlighting, defaultHighlightStyle, StreamLanguage } from "@codemirror/language";
import { java } from "@codemirror/lang-java";
import { python } from "@codemirror/lang-python";
import { javascript } from "@codemirror/lang-javascript";
import { go } from "@codemirror/legacy-modes/mode/go";
import type { CodeLayoutMode } from "./lesson-layout";
import type { ExerciseLanguage, ExerciseRun, PublicCodingExercise } from "@/src/core";

function CodeEditor({
	source,
	language,
	onChange,
}: {
	source: string;
	language: ExerciseLanguage;
	onChange: (value: string) => void;
}) {
	const host = useRef<HTMLDivElement>(null);
	const editor = useRef<EditorView | null>(null);
	const change = useRef(onChange);
	change.current = onChange;
	const latest = useRef(source);
	latest.current = source;
	useEffect(() => {
		if (!host.current) return;
		const syntax =
			language === "java"
				? java()
				: language === "python"
					? python()
					: language === "go"
						? StreamLanguage.define(go)
						: javascript({ typescript: language === "typescript" });
		const leaveWithTab = {
			key: "Escape",
			run: (view: EditorView) => {
				simplifySelection(view);
				return temporarilySetTabFocusMode(view);
			},
		};
		const view = new EditorView({
			parent: host.current,
			state: EditorState.create({
				doc: latest.current,
				extensions: [
					lineNumbers(),
					highlightActiveLine(),
					history(),
					keymap.of([leaveWithTab, ...defaultKeymap, ...historyKeymap, indentWithTab]),
					syntax,
					syntaxHighlighting(defaultHighlightStyle),
					EditorView.contentAttributes.of({
						"aria-label": "Exercise source code",
						"aria-describedby": "exercise-editor-keys",
					}),
					EditorView.theme(
						{
							"&": { height: "100%", fontSize: "13px" },
							".cm-scroller": { overflow: "auto" },
							".cm-content": { minHeight: "240px" },
						},
						{ dark: true },
					),
					EditorView.updateListener.of((update) => {
						if (update.docChanged) change.current(update.state.doc.toString());
					}),
				],
			}),
		});
		editor.current = view;
		return () => {
			view.destroy();
			editor.current = null;
		};
	}, [language]);
	useEffect(() => {
		const view = editor.current;
		if (view && view.state.doc.toString() !== source)
			view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: source } });
	}, [source]);
	return <div ref={host} className="min-h-60 flex-1 overflow-hidden rounded border" />;
}

export type ExerciseSubmissionStatus = { text: string; retry?: () => void };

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
	void layoutMode;
	void maximized;
	void onToggleMaximize;
	void companionTabs;
	const [exercise, setExercise] = useState<PublicCodingExercise | null>(null);
	const [loadedExerciseId, setLoadedExerciseId] = useState<string | null>(null);
	const pendingSubmission = useRef<{ id: string; source: string; language: ExerciseLanguage; taskId?: string } | null>(
		null,
	);
	const [delivery, setDelivery] = useState<{ text: string; retry: boolean } | null>(null);
	const sendingAttempt = useRef(false);
	const [blocked, setBlocked] = useState<{ language: ExerciseLanguage; id: string } | null>(null);
	const [setup, setSetup] = useState<ExerciseLanguage | null>(null);
	const [scratch, setScratch] = useState(false);
	const seen = useRef<string | null>(null);
	const url = `/api/lessons/${lessonId}/exercise`;
	const [source, setSource] = useState("");
	const [language, setLanguage] = useState<ExerciseLanguage>("java");
	const [stdin, setStdin] = useState("");
	const [run, setRun] = useState<ExerciseRun | null>(null);
	const [error, setError] = useState("");
	const [starting, setStarting] = useState(false);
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
	const key = task ? `${base}:task:${task.id}` : base;
	const [loadedKey, setLoadedKey] = useState("");
	useEffect(() => {
		if (loadedKey === key) return;
		let active = true;
		let draft;
		try {
			const legacy = JSON.parse(localStorage.getItem(base) ?? "null");
			if (legacy?.exerciseId) {
				const target = base + ":task:" + legacy.exerciseId;
				if (!localStorage.getItem(target)) localStorage.setItem(target, JSON.stringify(legacy));
				localStorage.removeItem(base);
			}
			draft = JSON.parse(localStorage.getItem(key) ?? "null");
		} catch {
			setError("Could not restore the local draft.");
		}
		setSource(draft?.source ?? task?.starter ?? "");
		setStdin(draft?.stdin ?? "");
		setLanguage(task?.language ?? draft?.language ?? "java");
		setLoadedExerciseId(task?.id ?? null);
		setRun(null);
		setLoadedKey(key);
		if (draft?.runId)
			void fetch(`/api/exercises/${draft.runId}`)
				.then((r) => r.json())
				.then((data) => {
					if (active && data.run) setRun((previous) => previous ?? data.run);
				})
				.catch(() => {});
		return () => {
			active = false;
		};
	}, [key, base]);
	useEffect(() => {
		if (loadedKey !== key) return;
		try {
			localStorage.setItem(
				key,
				JSON.stringify({ source, language, stdin, runId: run?.id, exerciseId: loadedExerciseId }),
			);
		} catch {
			setError("Could not save this draft. Copy your code before leaving.");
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
				if (data.run.status !== "running") return;
			} catch (error) {
				if (controller.signal.aborted) return;
				setError(error instanceof Error ? error.message : "Could not check the exercise run");
			}
			timer = setTimeout(() => void poll(), 600);
		}
		timer = setTimeout(() => void poll(), 600);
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
			onSubmissionStatus({ text: "Exercise submission did not reach the tutor. Reopen the workspace to try again." });
			return;
		}
		const text = `My solution for coding task ${pending.taskId ?? "scratch code"}:

\`\`\`${pending.language}
${pending.source}
\`\`\`
Run ${run.id}: ${run.status}. ${!run.results ? "Ungraded practice. Give feedback only." : run.previouslyRevealed ? "Hidden tests were already revealed before this attempt; treat it as assisted" : "Hidden tests were not revealed before this attempt"}.
Results: ${JSON.stringify(run.results ?? { stdout: run.stdout, stderr: run.stderr, exitCode: run.exitCode })}
Passing tests alone does not establish conceptual mastery.`;
		onSubmissionStatus({ text: "Exercise results are ready. Waiting to send them to the tutor…" });
		setDelivery({ text, retry: false });
	}, [run, lessonId, onSubmissionStatus]);
	useEffect(() => {
		if (!delivery || busy || sendingAttempt.current) return;
		sendingAttempt.current = true;
		onSubmissionStatus({ text: "Sending exercise submission to the tutor…" });
		let received = false;
		let done = false;
		const accepted = () => {
			received = true;
			onSubmissionStatus({ text: "Tutor received your exercise submission." });
		};
		const settled = () => {
			if (done) return;
			done = true;
			if (!received)
				onSubmissionStatus({
					text: "Tutor receipt could not be confirmed.",
					retry: () => {
						onSubmissionStatus({ text: "Waiting to retry exercise submission…" });
						setDelivery({ text: delivery.text, retry: true });
					},
				});
			setDelivery(null);
			sendingAttempt.current = false;
		};
		void onSubmit(delivery.text, delivery.retry, accepted, settled).catch(settled);
	}, [busy, delivery, onSubmissionStatus, onSubmit]);
	async function execute(submission = false) {
		setStarting(true);
		setError("");
		if (submission) onSubmissionStatus({ text: "Running exercise submission…" });
		try {
			const response = await fetch("/api/exercises", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					lessonId,
					language,
					source,
					stdin,
					...(task && loadedExerciseId === task.id
						? { exerciseId: task.id, purpose: submission ? "submission" : "examples" }
						: {}),
				}),
			});
			const data = await response.json();
			if (!response.ok) throw new Error(data.error);
			if (submission) pendingSubmission.current = { id: data.run.id, source, language, taskId: task?.taskId };
			setRun(data.run);
		} catch (error) {
			setError(error instanceof Error ? error.message : "Could not start the exercise run");
			if (submission)
				onSubmissionStatus({ text: "Could not start the exercise submission. Reopen the workspace to try again." });
		} finally {
			setStarting(false);
		}
	}
	if (!open) return null;
	return (
		<aside
			id="exercise-workspace"
			aria-label="Code workspace"
			className="flex h-full w-full min-w-0 flex-1 flex-col gap-3 overflow-auto border-l border-border bg-background p-3 text-sm"
		>
			<header className="flex items-center justify-between">
				<strong>Code workspace</strong>
				<button aria-label="Close code workspace" onClick={onClose}>
					Close
				</button>
			</header>
			{blocked && <button onClick={() => setSetup(blocked.language)}>Finish language setup to open the task</button>}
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
			{exercise && (
				<button disabled={running} className="self-start underline" onClick={() => setScratch(!scratch)}>
					{scratch ? "Return to task" : "Open scratch code"}
				</button>
			)}
			{task && (
				<section className="space-y-2 rounded border p-2">
					<strong>{task.title}</strong>
					<p className="whitespace-pre-wrap">{task.instructions}</p>
					{task.tests.length > 0 ? (
						<p className="text-xs text-muted-foreground">Run checks examples. Submit reveals hidden tests.</p>
					) : (
						<p>Ungraded practice</p>
					)}
					{task.tests.map((test) => (
						<details key={test.id} className="text-xs">
							<summary>
								{test.hidden ? "Revealed test" : "Example"}: {test.label}
							</summary>
							<p>Input</p>
							<pre>{test.stdin || "(empty)"}</pre>
							<p>Expected output</p>
							<pre>{test.expected || "(empty)"}</pre>
						</details>
					))}
				</section>
			)}
			<label>
				Language{" "}
				<select
					disabled={running || (!!task && loadedExerciseId === task.id)}
					value={language}
					onChange={(e) => setLanguage(e.target.value as ExerciseLanguage)}
					className="rounded border bg-background p-1"
				>
					{["java", "go", "python", "javascript", "typescript"].map((value) => (
						<option key={value}>{value}</option>
					))}
				</select>
			</label>
			<p className="text-xs text-muted-foreground">
				One source file · standard library ·{" "}
				{language === "java"
					? "Main.java with public static void main"
					: language === "go"
						? "main.go with package main"
						: language === "typescript"
							? "main.ts"
							: language === "python"
								? "main.py"
								: "main.js"}
			</p>
			<CodeEditor key={key} source={source} language={language} onChange={setSource} />
			<p id="exercise-editor-keys" className="text-xs text-muted-foreground">
				Press Esc, then Tab to move out of the editor.
			</p>
			{!task?.tests.length && (
				<label>
					Standard input
					<textarea
						aria-label="Standard input"
						value={stdin}
						onChange={(e) => setStdin(e.target.value)}
						className="mt-1 block w-full rounded border bg-background p-2 font-mono text-[13px]"
					/>
				</label>
			)}
			<div className="flex gap-2">
				<button
					disabled={running || loadedKey !== key || !source.trim()}
					onClick={() => void execute()}
					className="rounded border px-3 py-1 disabled:opacity-40"
				>
					Run
				</button>
				{run?.status === "running" && (
					<button
						onClick={() => {
							void fetch(`/api/exercises/${run.id}`, { method: "DELETE" }).catch((e) => setError(String(e)));
						}}
						className="rounded border px-3 py-1"
					>
						Stop
					</button>
				)}
				<button
					disabled={busy || running || !source.trim() || loadedKey !== key || !!blocked}
					onClick={() => void execute(true)}
					className="rounded border px-3 py-1 disabled:opacity-40"
				>
					Submit answer
				</button>
			</div>
			{error && (
				<p role="alert" className="text-destructive">
					{error}
				</p>
			)}
			{run && (
				<section aria-label="Execution result">
					<p aria-live="polite">
						{run.status === "unavailable"
							? "Runtime unavailable"
							: run.status === "passed"
								? run.results
									? "Tests passed"
									: "Ran successfully"
								: run.status}
						{run.status !== "unavailable" && " · " + run.stage}
					</p>
					<pre className="max-h-56 overflow-auto whitespace-pre-wrap text-[13px]">
						{run.stdout}
						{run.stderr}
					</pre>
					{run.results?.map((result) => (
						<details key={result.id} className="mt-2 rounded border p-2 text-xs">
							<summary>
								{result.passed ? "Passed" : "Failed"}: {result.label}
							</summary>
							<p>Input</p>
							<pre className="whitespace-pre-wrap">{result.stdin}</pre>
							<p>Expected</p>
							<pre className="whitespace-pre-wrap">{result.expected}</pre>
							<p>Actual</p>
							<pre className="whitespace-pre-wrap">
								{result.actual}
								{result.stderr}
							</pre>
						</details>
					))}
				</section>
			)}
		</aside>
	);
}
