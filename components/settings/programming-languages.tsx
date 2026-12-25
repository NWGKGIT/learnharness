"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AlertTriangleIcon, CheckCircle2Icon, RefreshCwIcon, XIcon } from "lucide-react";
import { EXERCISE_LANGUAGES, type ExerciseLanguage } from "@/src/core";
import { HostDialog } from "@/components/host-dialog";
import { BrailleSpinner } from "@/components/braille-spinner";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import { SettingsGroup, SettingsRow, ThinSelect } from "./controls.tsx";

export type RuntimeState =
	| "ready"
	| "available-locally"
	| "install-required"
	| "stale-pin"
	| "invalid-config"
	| "docker-unavailable";

export type DockerErrorKind =
	| "not-installed"
	| "daemon-stopped"
	| "permission-denied"
	| "unknown";

export type RuntimeAction = "configure" | "install" | "verify" | "repair";

export interface RuntimeVerification {
	ok: boolean;
	version?: string;
	durationMs: number;
	error?: string;
	checkedAt: string;
}

export interface RuntimeRow {
	language: ExerciseLanguage;
	image: string;
	status?: string;
	error?: string;
	state?: RuntimeState;
	dockerAvailable?: boolean;
	dockerError?: string;
	dockerErrorKind?: DockerErrorKind;
	rawError?: string;
	pinnedDigest?: string | null;
	localDigest?: string | null;
	imageSizeBytes?: number | null;
	buildRequired?: boolean;
	verified?: RuntimeVerification;
}

const LANGUAGE_LABELS: Record<ExerciseLanguage, string> = {
	java: "Java",
	go: "Go",
	python: "Python",
	javascript: "JavaScript",
	typescript: "TypeScript",
};

const PREFERRED_OPTIONS: readonly { value: "auto" | ExerciseLanguage; label: string }[] = [
	{ value: "auto", label: "Auto" },
	...EXERCISE_LANGUAGES.map((lang) => ({ value: lang, label: LANGUAGE_LABELS[lang] })),
];

function deriveState(row: RuntimeRow): RuntimeState {
	if (row.state) return row.state;
	if (row.dockerAvailable === false) return "docker-unavailable";
	if (row.error) return "invalid-config";
	if (row.status === "Ready") return "ready";
	if (row.status === "Available locally") return "available-locally";
	return "install-required";
}

function stateBadgeMeta(state: RuntimeState): { label: string; className: string } {
	switch (state) {
		case "ready":
			return {
				label: "Ready",
				className: "border-success/30 bg-success/15 text-success",
			};
		case "available-locally":
			return {
				label: "Pin local image",
				className: "border-border bg-accent text-foreground",
			};
		case "install-required":
			return {
				label: "Not installed",
				className: "border-border/70 bg-muted text-muted-foreground",
			};
		case "stale-pin":
			return {
				label: "Stale pin",
				className: "border-warning/35 bg-warning/15 text-warning",
			};
		case "invalid-config":
			return {
				label: "Config error",
				className: "border-error/35 bg-error/15 text-error",
			};
		case "docker-unavailable":
			return {
				label: "Docker offline",
				className: "border-border/70 bg-muted text-muted-foreground",
			};
	}
}

function dockerBannerCopy(kind: DockerErrorKind | undefined, fallback?: string): { title: string; guidance: string } {
	switch (kind) {
		case "not-installed":
			return {
				title: "Install Docker",
				guidance: fallback || "Docker is not installed or not on PATH. Install Docker, then refresh.",
			};
		case "daemon-stopped":
			return {
				title: "Start Docker daemon",
				guidance: fallback || "Docker is installed but the daemon is not running. Start Docker, then refresh.",
			};
		case "permission-denied":
			return {
				title: "Docker socket permission denied",
				guidance: fallback || "Your user account cannot access the Docker socket. Grant access to Docker, then refresh.",
			};
		default:
			return {
				title: "Docker unavailable",
				guidance: fallback || "Docker is unavailable. Install or start Docker and check access, then refresh.",
			};
	}
}

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	const units = ["KB", "MB", "GB", "TB"];
	let value = bytes / 1024;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit++;
	}
	return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function busyLabelFor(action: RuntimeAction, buildRequired?: boolean): string {
	switch (action) {
		case "install":
			return buildRequired ? "Building…" : "Installing…";
		case "configure":
			return "Pinning…";
		case "verify":
			return "Verifying…";
		case "repair":
			return "Repairing…";
	}
}

interface BusyOperation {
	label: string;
	controller: AbortController;
}

interface RowError {
	summary: string;
	raw?: string;
}

export function ProgrammingLanguages({
	only,
	onReady,
	preferredLanguage,
	onPreferredLanguageChange,
}: {
	only?: ExerciseLanguage;
	onReady?: () => Promise<void>;
	preferredLanguage?: ExerciseLanguage;
	onPreferredLanguageChange?: (next: ExerciseLanguage | null) => Promise<boolean> | void;
}) {
	const [rows, setRows] = useState<RuntimeRow[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [refreshing, setRefreshing] = useState(false);
	const [loadError, setLoadError] = useState<RowError | null>(null);
	const [busyByLang, setBusyByLang] = useState<Partial<Record<ExerciseLanguage, BusyOperation>>>({});
	const [errorByLang, setErrorByLang] = useState<Partial<Record<ExerciseLanguage, RowError>>>({});
	const [continuingLang, setContinuingLang] = useState<ExerciseLanguage | null>(null);

	// Standalone fallback when rendered outside SettingsDialogBody.
	const [standalonePreferred, setStandalonePreferred] = useState<ExerciseLanguage | undefined>(undefined);
	const [savingPreferred, setSavingPreferred] = useState(false);
	const [preferredError, setPreferredError] = useState<string | null>(null);

	const controllersRef = useRef(new Set<AbortController>());
	useEffect(() => {
		const controllers = controllersRef.current;
		return () => {
			for (const c of controllers) c.abort();
			controllers.clear();
		};
	}, []);

	const effectivePreferred = onPreferredLanguageChange ? preferredLanguage : standalonePreferred;

	useEffect(() => {
		if (only || onPreferredLanguageChange) return;
		let alive = true;
		fetch("/api/settings")
			.then((r) => (r.ok ? r.json() : null))
			.then((body: { settings?: { preferredExerciseLanguage?: ExerciseLanguage } | null } | null) => {
				if (!alive) return;
				setStandalonePreferred(body?.settings?.preferredExerciseLanguage);
			})
			.catch(() => {});
		return () => {
			alive = false;
		};
	}, [only, onPreferredLanguageChange]);

	const handlePreferredChange = useCallback(
		async (value: "auto" | ExerciseLanguage) => {
			const next = value === "auto" ? null : value;
			setPreferredError(null);
			setSavingPreferred(true);
			try {
				if (onPreferredLanguageChange) {
					const ok = await onPreferredLanguageChange(next);
					if (ok === false) setPreferredError("Could not save preferred language.");
				} else {
					const res = await fetch("/api/exercises/runtimes", {
						method: "PATCH",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({ preferredExerciseLanguage: next }),
					});
					const data = (await res.json().catch(() => ({}))) as {
						preferredExerciseLanguage?: ExerciseLanguage | null;
						error?: string;
					};
					if (!res.ok) throw new Error(data.error || "Could not save preferred language.");
					setStandalonePreferred(data.preferredExerciseLanguage ?? undefined);
				}
			} catch (error) {
				setPreferredError(error instanceof Error ? error.message : "Could not save preferred language.");
			} finally {
				setSavingPreferred(false);
			}
		},
		[onPreferredLanguageChange],
	);

	const refresh = useCallback(async () => {
		const controller = new AbortController();
		controllersRef.current.add(controller);
		setRefreshing(true);
		setLoadError(null);
		try {
			const response = await fetch("/api/exercises/runtimes", { signal: controller.signal });
			const data = await response.json().catch(() => null);
			if (!response.ok) {
				throw new Error(data?.error || `Could not check Docker (status ${response.status}).`);
			}
			if (Array.isArray(data)) setRows(data);
		} catch (error) {
			if ((error as { name?: string })?.name === "AbortError") return;
			setLoadError({
				summary: error instanceof Error ? error.message : "Could not check Docker.",
			});
		} finally {
			controllersRef.current.delete(controller);
			setRefreshing(false);
			setLoaded(true);
		}
	}, []);

	const initialRefresh = useRef(refresh);
	useEffect(() => {
		void initialRefresh.current();
	}, []);

	const runAction = useCallback(
		async (row: RuntimeRow, action: RuntimeAction) => {
			const language = row.language;
			const controller = new AbortController();
			controllersRef.current.add(controller);
			setBusyByLang((prev) => ({
				...prev,
				[language]: { label: busyLabelFor(action, row.buildRequired), controller },
			}));
			setErrorByLang((prev) => {
				if (!prev[language]) return prev;
				const next = { ...prev };
				delete next[language];
				return next;
			});
			try {
				const response = await fetch("/api/exercises/runtimes", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ language, action }),
					signal: controller.signal,
				});
				const data = await response.json().catch(() => null);
				if (!response.ok) {
					if (response.status === 499 || data?.cancelled) return;
					setErrorByLang((prev) => ({
						...prev,
						[language]: {
							summary: data?.error || `Action failed (status ${response.status}).`,
							...(typeof data?.rawError === "string" && data.rawError !== data?.error ? { raw: data.rawError } : {}),
						},
					}));
					return;
				}
				if (Array.isArray(data)) {
					setRows(data);
					const updated = data.find((item: RuntimeRow) => item.language === only);
					if (onReady && updated && deriveState(updated) === "ready" && (action === "install" || action === "configure" || action === "repair")) {
						setContinuingLang(language);
						try {
							await onReady();
						} catch (error) {
							setErrorByLang((prev) => ({
								...prev,
								[language]: { summary: error instanceof Error ? error.message : String(error) },
							}));
						} finally {
							setContinuingLang(null);
						}
					}
				}
			} catch (error) {
				if ((error as { name?: string })?.name === "AbortError") return;
				setErrorByLang((prev) => ({
					...prev,
					[language]: { summary: error instanceof Error ? error.message : "Could not reach runtime service." },
				}));
			} finally {
				controllersRef.current.delete(controller);
				setBusyByLang((prev) => {
					if (prev[language]?.controller !== controller) return prev;
					const next = { ...prev };
					delete next[language];
					return next;
				});
			}
		},
		[only, onReady],
	);

	const cancelAction = useCallback((language: ExerciseLanguage) => {
		setBusyByLang((prev) => {
			prev[language]?.controller.abort();
			const next = { ...prev };
			delete next[language];
			return next;
		});
	}, []);

	const handleContinue = useCallback(
		async (language: ExerciseLanguage) => {
			if (!onReady) return;
			setContinuingLang(language);
			setErrorByLang((prev) => {
				if (!prev[language]) return prev;
				const next = { ...prev };
				delete next[language];
				return next;
			});
			try {
				await onReady();
			} catch (error) {
				setErrorByLang((prev) => ({
					...prev,
					[language]: { summary: error instanceof Error ? error.message : String(error) },
				}));
			} finally {
				setContinuingLang(null);
			}
		},
		[onReady],
	);

	const visibleRows = rows.filter((row) => !only || row.language === only);
	const dockerDownRow = visibleRows.find((row) => deriveState(row) === "docker-unavailable");
	const dockerUnavailable = Boolean(dockerDownRow);
	const banner = dockerDownRow
		? dockerBannerCopy(dockerDownRow.dockerErrorKind, dockerDownRow.dockerError ?? dockerDownRow.error)
		: loadError
			? { title: "Docker status unavailable", guidance: loadError.summary }
			: null;

	const runtimesContent = (
		<div className="space-y-3">
			{banner ? (
				<div
					role="alert"
					data-testid="docker-status-banner"
					className="rounded-lg border border-warning/35 bg-warning/10 p-3.5 text-sm"
				>
					<div className="flex items-start justify-between gap-3">
						<div className="flex min-w-0 items-start gap-2.5">
							<AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
							<div className="min-w-0 space-y-1">
								<p className="font-ui text-xs font-semibold text-foreground">{banner.title}</p>
								<p className="font-prose text-xs leading-relaxed text-muted-foreground">{banner.guidance}</p>
							</div>
						</div>
						<Button
							type="button"
							size="xs"
							variant="outline"
							disabled={refreshing}
							data-testid="runtimes-refresh"
							onClick={() => void refresh()}
						>
							{refreshing ? <BrailleSpinner label="Checking Docker" /> : <RefreshCwIcon className="size-3" />}
							Refresh
						</Button>
					</div>
					{dockerDownRow?.rawError && dockerDownRow.rawError !== banner.guidance && (
						<div className="mt-2.5 pl-6.5">
							<Disclosure title="Command output" variant="plain">
								<pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-background/80 p-2 font-mono text-[11px] text-muted-foreground">
									{dockerDownRow.rawError}
								</pre>
							</Disclosure>
						</div>
					)}
				</div>
			) : (
				<div className="flex items-center justify-between gap-2">
					<span className="font-ui text-xs text-muted-foreground" role="status">
						{!loaded ? (
							<span className="inline-flex items-center gap-1.5">
								<BrailleSpinner label="Checking Docker" />
								Checking Docker…
							</span>
						) : (
							"Docker engine connected"
						)}
					</span>
					<Button
						type="button"
						size="xs"
						variant="outline"
						disabled={refreshing}
						data-testid="runtimes-refresh"
						onClick={() => void refresh()}
					>
						{refreshing ? <BrailleSpinner label="Checking Docker" /> : <RefreshCwIcon className="size-3" />}
						Refresh
					</Button>
				</div>
			)}

			{visibleRows.length > 0 && (
				<div className="flex flex-col gap-2">
					{visibleRows.map((row) => {
						const state = deriveState(row);
						const badge = stateBadgeMeta(state);
						const busy = busyByLang[row.language];
						const continuing = continuingLang === row.language;
						const rowError =
							errorByLang[row.language] ??
							(state === "invalid-config" && row.error ? { summary: row.error } : undefined);
						const installLabel = row.buildRequired ? "Build" : "Install";

						return (
							<div
								key={row.language}
								data-testid={`runtime-row-${row.language}`}
								className="rounded-lg border border-border/70 bg-card/40 px-3.5 py-2.5"
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="flex min-w-0 items-center gap-2">
										<span className="font-prose text-(length:--lh-prose-size) font-medium text-foreground">
											{LANGUAGE_LABELS[row.language]}
										</span>
										<span
											data-testid={`runtime-state-${row.language}`}
											className={cn(
												"inline-flex items-center rounded border px-1.5 py-0.5 font-ui text-[11px] font-medium",
												badge.className,
											)}
										>
											{badge.label}
										</span>
									</div>

									<div className="flex shrink-0 items-center gap-1.5">
										{busy ? (
											<>
												<span
													role="status"
													className="inline-flex items-center gap-1.5 font-ui text-xs text-muted-foreground"
												>
													<BrailleSpinner label={busy.label} />
													{busy.label}
												</span>
												<Button
													type="button"
													size="xs"
													variant="ghost"
													onClick={() => cancelAction(row.language)}
												>
													Cancel
												</Button>
											</>
										) : continuing ? (
											<span
												role="status"
												className="inline-flex items-center gap-1.5 font-ui text-xs text-muted-foreground"
											>
												<BrailleSpinner label="Preparing exercise" />
												Preparing…
											</span>
										) : !dockerUnavailable ? (
											<>
												{state === "ready" && (
													<>
														<Button
															type="button"
															size="xs"
															variant="outline"
															onClick={() => void runAction(row, "verify")}
														>
															Verify
														</Button>
														{onReady && (
															<Button
																type="button"
																size="xs"
																variant="default"
																onClick={() => void handleContinue(row.language)}
															>
																Continue
															</Button>
														)}
													</>
												)}
												{state === "available-locally" && (
													<Button
														type="button"
														size="xs"
														variant="default"
														onClick={() => void runAction(row, "configure")}
													>
														Pin image
													</Button>
												)}
												{state === "install-required" && (
													<Button
														type="button"
														size="xs"
														variant="default"
														onClick={() => void runAction(row, "install")}
													>
														{installLabel}
													</Button>
												)}
												{state === "stale-pin" && (
													<>
														<Button
															type="button"
															size="xs"
															variant="default"
															onClick={() => void runAction(row, "repair")}
														>
															Repair
														</Button>
														{!row.localDigest && (
															<Button
																type="button"
																size="xs"
																variant="outline"
																onClick={() => void runAction(row, "install")}
															>
																{installLabel}
															</Button>
														)}
													</>
												)}
												{state === "invalid-config" && (
													<Button
														type="button"
														size="xs"
														variant="default"
														onClick={() => void runAction(row, "repair")}
													>
														Repair
													</Button>
												)}
											</>
										) : null}
									</div>
								</div>

								{row.verified && (
									<div className="mt-1.5" data-testid={`runtime-verified-${row.language}`}>
										{row.verified.ok ? (
											<p className="inline-flex flex-wrap items-center gap-1.5 font-ui text-xs text-muted-foreground">
												<CheckCircle2Icon aria-hidden="true" className="size-3.5 shrink-0 text-success" />
												<span>
													Verified
													{row.verified.version ? ` · ${row.verified.version}` : ""}
													{` · ${row.verified.durationMs}ms`}
												</span>
											</p>
										) : (
											<div className="space-y-1">
												<p role="alert" className="font-ui text-xs text-error">
													Verification failed · {row.verified.durationMs}ms
												</p>
												{row.verified.error && (
													<Disclosure title="Verification output" variant="plain">
														<pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-background/80 p-2 font-mono text-[11px] text-muted-foreground">
															{row.verified.error}
														</pre>
													</Disclosure>
												)}
											</div>
										)}
									</div>
								)}

								{rowError && (
									<div className="mt-2 space-y-1">
										<p role="alert" className="text-xs text-error">
											{rowError.summary}
										</p>
										{rowError.raw && (
											<Disclosure title="Command output" variant="plain">
												<pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-background/80 p-2 font-mono text-[11px] text-muted-foreground">
													{rowError.raw}
												</pre>
											</Disclosure>
										)}
									</div>
								)}

								<div className="mt-1.5">
									<Disclosure title="Details" variant="plain">
										<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-ui text-xs">
											<dt className="text-muted-foreground">Image</dt>
											<dd className="break-all font-mono text-foreground">{row.image}</dd>
											<dt className="text-muted-foreground">Source</dt>
											<dd className="text-foreground">
												{row.buildRequired ? "Local Docker build" : "Registry pull"}
											</dd>
											<dt className="text-muted-foreground">Pinned digest</dt>
											<dd className="break-all font-mono text-muted-foreground">
												{row.pinnedDigest ?? "Not pinned"}
											</dd>
											{row.localDigest && row.localDigest !== row.pinnedDigest && (
												<>
													<dt className="text-muted-foreground">Local digest</dt>
													<dd className="break-all font-mono text-muted-foreground">{row.localDigest}</dd>
												</>
											)}
											{typeof row.imageSizeBytes === "number" && row.imageSizeBytes > 0 && (
												<>
													<dt className="text-muted-foreground">Image size</dt>
													<dd className="tabular-nums text-foreground">{formatBytes(row.imageSizeBytes)}</dd>
												</>
											)}
										</dl>
									</Disclosure>
								</div>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);

	if (only) {
		return runtimesContent;
	}

	return (
		<>
			<SettingsGroup label="Defaults" testid="languages-defaults">
				<SettingsRow label="Preferred language" testid="row-preferred-language">
					<ThinSelect
						value={effectivePreferred ?? "auto"}
						options={PREFERRED_OPTIONS}
						ariaLabel="Preferred language"
						testid="select-preferred-language"
						disabled={savingPreferred}
						onChange={(next) => void handlePreferredChange(next)}
					/>
				</SettingsRow>
				{preferredError && (
					<p role="alert" className="text-xs text-error">
						{preferredError}
					</p>
				)}
			</SettingsGroup>
			<SettingsGroup label="Container runtimes" testid="languages-runtimes">
				{runtimesContent}
			</SettingsGroup>
		</>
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
	const titleId = useId();
	return (
		<HostDialog
			open
			onClose={() => {
				close();
				return "closed";
			}}
			aria-labelledby={titleId}
			backdropProps={{
				className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4",
				"data-testid": "language-setup-backdrop",
			}}
			frame={
				<div
					data-testid="language-setup-dialog"
					className="settings-dialog-pop flex w-full max-w-lg flex-col overflow-hidden rounded-md border border-border bg-card text-foreground shadow-xl"
					onClick={(event) => event.stopPropagation()}
				/>
			}
		>
			<header className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
				<h2 id={titleId} className="font-title text-xl tracking-tight text-foreground">
					Set up {LANGUAGE_LABELS[language]}
				</h2>
				<Hint label="Close" binding="escape" side="left">
					<Button
						type="button"
						variant="ghost"
						size="icon-xs"
						aria-label="Close language setup"
						data-testid="language-setup-close"
						onClick={close}
					>
						<XIcon className="size-3.5" />
					</Button>
				</Hint>
			</header>
			<div className="p-5">
				<ProgrammingLanguages only={language} onReady={onReady} />
			</div>
		</HostDialog>
	);
}
