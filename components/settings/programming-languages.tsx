"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ExerciseLanguage } from "@/src/core";

type Runtime = { language: ExerciseLanguage; image: string; status?: string; error?: string };
const names = { python: "Python", java: "Java", javascript: "JavaScript", typescript: "TypeScript", go: "Go" };

export function ProgrammingLanguages({ only, onReady }: { only?: ExerciseLanguage; onReady?: () => Promise<void> }) {
	const [rows, setRows] = useState<Runtime[]>([]);
	const [progress, setProgress] = useState("");
	const [error, setError] = useState("");
	const refresh = useCallback(
		async (row?: Runtime) => {
			const install = row?.status === "Install required";
			setProgress(row ? (install ? "Installing…" : "Configuring…") : "Checking Docker…");
			setError("");
			try {
				const response = await fetch(
					"/api/exercises/runtimes",
					row
						? {
								method: "POST",
								headers: { "Content-Type": "application/json" },
								body: JSON.stringify({ language: row.language, install }),
							}
						: {},
				);
				const data = await response.json();
				if (!response.ok) throw new Error(data.error);
				setRows(data);
				if (row && onReady && data.some((item: Runtime) => item.language === only && item.status === "Ready")) {
					setProgress("Preparing exercise…");
					await onReady();
				}
			} catch (e) {
				setError(e instanceof Error ? e.message : "Could not check Docker.");
			} finally {
				setProgress("");
			}
		},
		[only, onReady],
	);
	const initial = useRef(refresh);
	useEffect(() => {
		void initial.current();
	}, []);
	return (
		<div className="space-y-3 text-sm">
			{rows
				.filter((row) => !only || only === row.language)
				.map((row) => (
					<div key={row.language} className="flex items-center justify-between gap-3 border-b py-3">
						<div>
							<strong>{names[row.language]}</strong>
							<p className="font-mono text-xs text-muted-foreground">{row.image}</p>
							<p>{row.error ?? row.status}</p>
						</div>
						{!row.error && (row.status !== "Ready" || onReady) && (
							<button
								disabled={!!progress}
								className="rounded border px-3 py-1"
								onClick={() => {
									if (row.status !== "Ready") void refresh(row);
									else if (onReady) {
										setProgress("Preparing exercise…");
										void onReady()
											.catch((e) => setError(String(e)))
											.finally(() => setProgress(""));
									}
								}}
							>
								{row.status === "Ready" ? "Continue" : row.status === "Install required" ? "Install" : "Configure"}
							</button>
						)}
					</div>
				))}
			{error && (
				<p role="alert" className="break-words text-destructive">
					{error}
				</p>
			)}
			{progress ? (
				<p role="status">{progress}</p>
			) : (
				<button className="underline" onClick={() => void refresh()}>
					Check again
				</button>
			)}
		</div>
	);
}

export function SetupDialog({
	language,
	onReady,
	close,
}: {
	language: ExerciseLanguage;
	onReady: () => Promise<void>;
	close: () => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const node = dialog.current!;
		node.showModal();
		return () => node.close();
	}, []);
	return (
		<dialog
			ref={dialog}
			aria-label="Language setup"
			onCancel={close}
			className="m-auto w-96 max-w-[95vw] rounded-lg border bg-background p-5 text-foreground backdrop:bg-black/40"
		>
			<div className="flex justify-between">
				<strong>Set up {names[language]}</strong>
				<button onClick={close}>Close</button>
			</div>
			<ProgrammingLanguages only={language} onReady={onReady} />
		</dialog>
	);
}
