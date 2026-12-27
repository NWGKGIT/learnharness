import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PATHS } from "../../config.ts";
import type { ExerciseLanguage } from "../core/exercises.ts";
import { CURRENT_SETTINGS_VERSION, isExerciseLanguage } from "../core/settings.ts";
import { readSettings, writeSettings } from "../store/settings.ts";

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
	status?: "Ready" | "Available locally" | "Install required";
	error?: string;
	state: RuntimeState;
	dockerAvailable: boolean;
	dockerError?: string;
	dockerErrorKind?: DockerErrorKind;
	rawError?: string;
	pinnedDigest: string | null;
	localDigest: string | null;
	imageSizeBytes: number | null;
	buildRequired: boolean;
	verified?: RuntimeVerification;
}

const images: Record<ExerciseLanguage, string> = {
	java: "eclipse-temurin:21-jdk-jammy",
	python: "python:3.14-slim",
	javascript: "node:26-bookworm-slim",
	go: "learnharness-go:1.27",
	typescript: "learnharness-typescript:5.6.3",
};

const builds: Partial<Record<ExerciseLanguage, string>> = {
	go: "FROM golang:1.27-bookworm\nRUN GOCACHE=/opt/go-cache go build std\n",
	typescript: "FROM node:26-bookworm-slim\nRUN npm install --global typescript@5.6.3\n",
};

const verifyCommands: Record<ExerciseLanguage, readonly string[]> = {
	java: ["java", "-version"],
	go: ["go", "version"],
	python: ["python", "--version"],
	javascript: ["node", "-v"],
	typescript: ["tsc", "--version"],
};

const LANGUAGE_LABELS: Record<ExerciseLanguage, string> = {
	java: "Java",
	go: "Go",
	python: "Python",
	javascript: "JavaScript",
	typescript: "TypeScript",
};

const valid = /^sha256:[a-f0-9]{64}$/;
const docker = promisify(execFile);

const INVALID_RUNNERS_ERROR = "Invalid runners.json. Repair the file in the active data directory.";

function runnersFile() {
	const dir = process.env.LH_DATA_DIR ? path.resolve(process.env.LH_DATA_DIR) : PATHS.data;
	return path.join(dir, "runners.json");
}

interface DockerHealth {
	available: boolean;
	kind?: DockerErrorKind;
	message?: string;
	rawError?: string;
}

interface ImageDetails {
	id: string;
	sizeBytes: number | null;
}

type PinsReadResult =
	| { ok: true; pins: Record<string, unknown> }
	| { ok: false; error: string };

class RuntimeActionError extends Error {
	readonly status: number;
	readonly rawError?: string;
	readonly dockerErrorKind?: DockerErrorKind;
	constructor(message: string, status = 503, opts?: { rawError?: string; dockerErrorKind?: DockerErrorKind }) {
		super(message);
		this.name = "RuntimeActionError";
		this.status = status;
		this.rawError = opts?.rawError;
		this.dockerErrorKind = opts?.dockerErrorKind;
	}
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
	if (signal?.aborted) return true;
	if (!error || typeof error !== "object") return false;
	const err = error as { name?: unknown; code?: unknown };
	return err.name === "AbortError" || err.code === "ABORT_ERR";
}

function extractRawError(error: unknown): string {
	if (!error || typeof error !== "object") return String(error ?? "").slice(-500);
	const err = error as { stderr?: unknown; stdout?: unknown; message?: unknown };
	const stderr = typeof err.stderr === "string" ? err.stderr.trim() : "";
	const stdout = typeof err.stdout === "string" ? err.stdout.trim() : "";
	const message = typeof err.message === "string" ? err.message.trim() : "";
	const text = stderr || stdout || message || String(error);
	return text.slice(-500);
}

function classifyDockerError(error: unknown): { kind: DockerErrorKind; message: string; rawError: string } {
	const err = error as { code?: unknown; stderr?: unknown; message?: unknown } | null;
	const rawError = extractRawError(error);
	const combined = `${String(err?.code ?? "")} ${rawError} ${String(err?.message ?? "")}`;
	if (err?.code === "ENOENT" || /ENOENT|command not found|not recognized/i.test(combined)) {
		return {
			kind: "not-installed",
			message: "Docker is not installed or not on PATH. Install Docker and retry.",
			rawError,
		};
	}
	if (err?.code === "EACCES" || /permission denied|EACCES|access is denied/i.test(combined)) {
		return {
			kind: "permission-denied",
			message: "Permission denied accessing the Docker socket. Grant Docker access for your user and retry.",
			rawError,
		};
	}
	if (
		/cannot connect to the docker daemon|is the docker daemon running|error during connect|connection refused|connect: no such file or directory|pipe\/docker_engine/i.test(
			combined,
		)
	) {
		return {
			kind: "daemon-stopped",
			message: "Docker daemon is not running. Start Docker and retry.",
			rawError,
		};
	}
	return {
		kind: "unknown",
		message: "Docker is unavailable. Install or start Docker and check access, then retry.",
		rawError,
	};
}

async function readPinsSafe(): Promise<PinsReadResult> {
	try {
		const pins = JSON.parse(await readFile(runnersFile(), "utf8"));
		if (!pins || typeof pins !== "object" || Array.isArray(pins)) throw new SyntaxError();
		return { ok: true, pins: pins as Record<string, unknown> };
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ok: true, pins: {} };
		if (error instanceof SyntaxError) return { ok: false, error: INVALID_RUNNERS_ERROR };
		throw error;
	}
}

async function readPins(): Promise<Record<string, string>> {
	const result = await readPinsSafe();
	if (!result.ok) throw new Error(result.error);
	return result.pins as Record<string, string>;
}

export async function runtimePin(language: ExerciseLanguage) {
	const pin = (await readPins())[language];
	if (!pin || !valid.test(pin)) throw new Error("Set up this language in Settings → Programming Languages.");
	return pin;
}

async function checkDockerHealth(signal?: AbortSignal): Promise<DockerHealth> {
	if (signal?.aborted) {
		const abortErr = new Error("Aborted");
		abortErr.name = "AbortError";
		throw abortErr;
	}
	try {
		await docker("docker", ["info", "--format", "{{.ServerVersion}}"], { timeout: 10000, signal });
		return { available: true };
	} catch (error) {
		if (isAbortError(error, signal)) throw error;
		const classified = classifyDockerError(error);
		return {
			available: false,
			kind: classified.kind,
			message: classified.message,
			rawError: classified.rawError,
		};
	}
}

async function inspectImage(image: string, signal?: AbortSignal): Promise<ImageDetails | null> {
	if (signal?.aborted) {
		const abortErr = new Error("Aborted");
		abortErr.name = "AbortError";
		throw abortErr;
	}
	try {
		const raw = (
			await docker("docker", ["image", "inspect", "--format", "{{.Id}}\t{{.Size}}", image], {
				timeout: 10000,
				signal,
			})
		).stdout.trim();
		if (!raw) return null;
		const [idPart, sizePart] = raw.split(/\s+/);
		if (!idPart || !valid.test(idPart)) return null;
		const parsedSize = sizePart !== undefined ? Number(sizePart) : NaN;
		const sizeBytes = Number.isFinite(parsedSize) && parsedSize >= 0 ? Math.floor(parsedSize) : null;
		return { id: idPart, sizeBytes };
	} catch (error) {
		if (isAbortError(error, signal)) throw error;
		const text = extractRawError(error);
		if (/no such (image|object)/i.test(text)) return null;
		const classified = classifyDockerError(error);
		throw new RuntimeActionError(classified.message, 503, {
			rawError: classified.rawError,
			dockerErrorKind: classified.kind,
		});
	}
}

async function inspect(image: string) {
	return (await inspectImage(image))?.id ?? null;
}

export async function runtimeStatus(language: ExerciseLanguage): Promise<"Ready" | "Available locally" | "Install required"> {
	const pin = (await readPins())[language];
	if (pin && valid.test(pin) && (await inspect(pin))) return "Ready";
	return (await inspect(images[language])) ? "Available locally" : "Install required";
}

// Per-language concurrency locks so independent languages never block each other.
const languageLocks = new Map<ExerciseLanguage, Promise<void>>();

async function withLanguageLock<T>(language: ExerciseLanguage, fn: () => Promise<T>): Promise<T> {
	const prev = languageLocks.get(language) ?? Promise.resolve();
	let release!: () => void;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const chained = prev.then(() => gate);
	languageLocks.set(language, chained);
	try {
		await prev;
		return await fn();
	} finally {
		release();
		if (languageLocks.get(language) === chained) languageLocks.delete(language);
	}
}

// Serialize only the atomic runners.json read-modify-write-rename.
let pinsWriteQueue = Promise.resolve();

async function updatePins(
	mutator: (pins: Record<string, unknown>, malformed: boolean) => Record<string, string>,
): Promise<Record<string, string>> {
	const run = pinsWriteQueue.then(async () => {
		const target = runnersFile();
		const current = await readPinsSafe();
		const next = mutator(current.ok ? { ...current.pins } : {}, !current.ok);
		await mkdir(path.dirname(target), { recursive: true });
		const temp = `${target}.${randomUUID()}`;
		await writeFile(temp, JSON.stringify(next, null, 2));
		await rename(temp, target);
		return next;
	});
	pinsWriteQueue = run.then(
		() => {},
		() => {},
	);
	return run;
}

// In-memory verification results keyed by runnersFile + language + pinnedDigest.
const verifiedCache = new Map<string, RuntimeVerification>();

function verifiedKey(language: ExerciseLanguage, digest: string) {
	return `${runnersFile()}::${language}::${digest}`;
}

async function configure(language: ExerciseLanguage, install: boolean, signal?: AbortSignal) {
	if (signal?.aborted) {
		const abortErr = new Error("Aborted");
		abortErr.name = "AbortError";
		throw abortErr;
	}
	const health = await checkDockerHealth(signal);
	if (!health.available) {
		throw new RuntimeActionError(health.message ?? "Docker is unavailable.", 503, {
			rawError: health.rawError,
			dockerErrorKind: health.kind,
		});
	}

	const tag = images[language];
	let details = await inspectImage(tag, signal);
	if (!details && install) {
		const recipe = builds[language];
		try {
			const task = docker("docker", recipe ? ["build", "-t", tag, "-"] : ["pull", tag], {
				timeout: 900000,
				maxBuffer: 8 * 1024 * 1024,
				signal,
			});
			task.child.stdin?.on("error", () => {}).end(recipe);
			await task;
		} catch (error) {
			if (isAbortError(error, signal)) throw error;
			const rawError = extractRawError(error);
			const verb = recipe ? "build" : "pull";
			throw new RuntimeActionError(`Could not ${verb} the ${LANGUAGE_LABELS[language]} image.`, 503, { rawError });
		}
		if (signal?.aborted) {
			const abortErr = new Error("Aborted");
			abortErr.name = "AbortError";
			throw abortErr;
		}
		details = await inspectImage(tag, signal);
	}
	if (!details) {
		throw new RuntimeActionError("Image missing. Refresh and choose Install.", 503);
	}
	if (signal?.aborted) {
		const abortErr = new Error("Aborted");
		abortErr.name = "AbortError";
		throw abortErr;
	}
	await updatePins((pins, malformed) => {
		if (malformed) throw new RuntimeActionError(INVALID_RUNNERS_ERROR, 503);
		const next: Record<string, string> = {};
		for (const [k, v] of Object.entries(pins)) {
			if (typeof v === "string") next[k] = v;
		}
		next[language] = details!.id;
		return next;
	});
}

async function verify(language: ExerciseLanguage, signal?: AbortSignal): Promise<RuntimeVerification> {
	if (signal?.aborted) {
		const abortErr = new Error("Aborted");
		abortErr.name = "AbortError";
		throw abortErr;
	}
	const health = await checkDockerHealth(signal);
	if (!health.available) {
		throw new RuntimeActionError(health.message ?? "Docker is unavailable.", 503, {
			rawError: health.rawError,
			dockerErrorKind: health.kind,
		});
	}
	const pinsResult = await readPinsSafe();
	if (!pinsResult.ok) {
		throw new RuntimeActionError(pinsResult.error, 400);
	}
	const rawPin = pinsResult.pins[language];
	if (typeof rawPin !== "string" || !valid.test(rawPin)) {
		throw new RuntimeActionError("Set up this language before verifying it.", 400);
	}
	const pinInfo = await inspectImage(rawPin, signal);
	if (!pinInfo) {
		throw new RuntimeActionError("Pinned image is missing from Docker. Repair or reinstall it first.", 400);
	}

	const started = performance.now();
	const checkedAt = new Date().toISOString();
	try {
		const { stdout, stderr } = await docker(
			"docker",
			["run", "--rm", "--network=none", "--cap-drop=ALL", "--read-only", rawPin, ...verifyCommands[language]],
			{ timeout: 15000, maxBuffer: 1024 * 1024, signal },
		);
		const durationMs = Math.max(0, Math.round(performance.now() - started));
		const combined = `${stdout ?? ""}\n${stderr ?? ""}`;
		const versionLine = combined
			.split(/\r?\n/)
			.map((line) => line.trim())
			.find(Boolean)
			?.slice(0, 160);
		const result: RuntimeVerification = {
			ok: true,
			...(versionLine ? { version: versionLine } : {}),
			durationMs,
			checkedAt,
		};
		verifiedCache.set(verifiedKey(language, rawPin), result);
		return result;
	} catch (error) {
		if (isAbortError(error, signal)) throw error;
		const durationMs = Math.max(0, Math.round(performance.now() - started));
		const result: RuntimeVerification = {
			ok: false,
			durationMs,
			error: extractRawError(error) || `Could not run ${verifyCommands[language][0]} inside container.`,
			checkedAt,
		};
		verifiedCache.set(verifiedKey(language, rawPin), result);
		return result;
	}
}

async function repair(language: ExerciseLanguage, signal?: AbortSignal) {
	if (signal?.aborted) {
		const abortErr = new Error("Aborted");
		abortErr.name = "AbortError";
		throw abortErr;
	}
	const health = await checkDockerHealth(signal);
	if (!health.available) {
		throw new RuntimeActionError(health.message ?? "Docker is unavailable.", 503, {
			rawError: health.rawError,
			dockerErrorKind: health.kind,
		});
	}
	const localInfo = await inspectImage(images[language], signal);
	if (signal?.aborted) {
		const abortErr = new Error("Aborted");
		abortErr.name = "AbortError";
		throw abortErr;
	}
	await updatePins((pins, malformed) => {
		const next: Record<string, string> = {};
		if (!malformed) {
			for (const [k, v] of Object.entries(pins)) {
				if (k !== language && typeof v === "string" && valid.test(v)) {
					next[k] = v;
				}
			}
		}
		if (localInfo) {
			next[language] = localInfo.id;
		}
		return next;
	});
}

async function inspectRuntimeRow(
	language: ExerciseLanguage,
	health: DockerHealth,
	pinsResult: PinsReadResult,
	signal?: AbortSignal,
): Promise<RuntimeRow> {
	const image = images[language];
	const buildRequired = Boolean(builds[language]);
	if (!health.available) {
		const rawPin = pinsResult.ok ? pinsResult.pins[language] : undefined;
		const pinnedDigest = typeof rawPin === "string" && valid.test(rawPin) ? rawPin : null;
		return {
			language,
			image,
			error: health.message,
			state: "docker-unavailable",
			dockerAvailable: false,
			dockerError: health.message,
			dockerErrorKind: health.kind,
			...(health.rawError ? { rawError: health.rawError } : {}),
			pinnedDigest,
			localDigest: null,
			imageSizeBytes: null,
			buildRequired,
		};
	}

	if (!pinsResult.ok) {
		const localInfo = await inspectImage(image, signal).catch(() => null);
		return {
			language,
			image,
			error: pinsResult.error,
			state: "invalid-config",
			dockerAvailable: true,
			pinnedDigest: null,
			localDigest: localInfo?.id ?? null,
			imageSizeBytes: localInfo?.sizeBytes ?? null,
			buildRequired,
		};
	}

	const rawPin = pinsResult.pins[language];
	if (rawPin !== undefined && (typeof rawPin !== "string" || !valid.test(rawPin))) {
		const localInfo = await inspectImage(image, signal);
		return {
			language,
			image,
			status: localInfo ? "Available locally" : "Install required",
			error: "Invalid pinned digest in runners.json. Repair to reset or re-pin.",
			state: "invalid-config",
			dockerAvailable: true,
			pinnedDigest: null,
			localDigest: localInfo?.id ?? null,
			imageSizeBytes: localInfo?.sizeBytes ?? null,
			buildRequired,
		};
	}

	if (typeof rawPin === "string" && valid.test(rawPin)) {
		const pinInfo = await inspectImage(rawPin, signal);
		if (pinInfo) {
			const verified = verifiedCache.get(verifiedKey(language, rawPin));
			return {
				language,
				image,
				status: "Ready",
				state: "ready",
				dockerAvailable: true,
				pinnedDigest: rawPin,
				localDigest: pinInfo.id,
				imageSizeBytes: pinInfo.sizeBytes,
				buildRequired,
				...(verified ? { verified } : {}),
			};
		}
		const localInfo = await inspectImage(image, signal);
		return {
			language,
			image,
			status: localInfo ? "Available locally" : "Install required",
			state: "stale-pin",
			dockerAvailable: true,
			pinnedDigest: rawPin,
			localDigest: localInfo?.id ?? null,
			imageSizeBytes: localInfo?.sizeBytes ?? null,
			buildRequired,
		};
	}

	const localInfo = await inspectImage(image, signal);
	if (localInfo) {
		return {
			language,
			image,
			status: "Available locally",
			state: "available-locally",
			dockerAvailable: true,
			pinnedDigest: null,
			localDigest: localInfo.id,
			imageSizeBytes: localInfo.sizeBytes,
			buildRequired,
		};
	}

	return {
		language,
		image,
		status: "Install required",
		state: "install-required",
		dockerAvailable: true,
		pinnedDigest: null,
		localDigest: null,
		imageSizeBytes: null,
		buildRequired,
	};
}

async function listRuntimeRows(signal?: AbortSignal): Promise<RuntimeRow[]> {
	const languages = Object.keys(images) as ExerciseLanguage[];
	const [health, pinsResult] = await Promise.all([checkDockerHealth(signal), readPinsSafe()]);
	return Promise.all(
		languages.map(async (language) => {
			try {
				return await inspectRuntimeRow(language, health, pinsResult, signal);
			} catch (error) {
				if (isAbortError(error, signal)) throw error;
				const err = error instanceof RuntimeActionError ? error : null;
				return {
					language,
					image: images[language],
					error: err?.message ?? (error as Error).message,
					state: err?.dockerErrorKind ? "docker-unavailable" : "invalid-config",
					dockerAvailable: !err?.dockerErrorKind,
					...(err?.dockerErrorKind ? { dockerError: err.message, dockerErrorKind: err.dockerErrorKind } : {}),
					...(err?.rawError ? { rawError: err.rawError } : {}),
					pinnedDigest: null,
					localDigest: null,
					imageSizeBytes: null,
					buildRequired: Boolean(builds[language]),
				} satisfies RuntimeRow;
			}
		}),
	);
}

const VALID_ACTIONS = new Set<RuntimeAction>(["configure", "install", "verify", "repair"]);

export async function runtimes(request: Request) {
	const languages = Object.keys(images) as ExerciseLanguage[];

	if (request.method === "PATCH") {
		if (!request.headers.get("content-type")?.startsWith("application/json")) {
			return new Response(null, { status: 415 });
		}
		const body = await request.json().catch(() => null);
		if (!body || typeof body !== "object" || Array.isArray(body) || !("preferredExerciseLanguage" in body)) {
			return Response.json({ error: "preferredExerciseLanguage is required" }, { status: 400 });
		}
		const value = (body as { preferredExerciseLanguage?: unknown }).preferredExerciseLanguage;
		if (value !== null && !isExerciseLanguage(value)) {
			return Response.json({ error: "Invalid preferredExerciseLanguage" }, { status: 400 });
		}
		const current = readSettings() ?? { version: CURRENT_SETTINGS_VERSION };
		const next = { ...current };
		if (value === null) delete next.preferredExerciseLanguage;
		else next.preferredExerciseLanguage = value;
		const stored = writeSettings(next);
		return Response.json({
			preferredExerciseLanguage: stored.preferredExerciseLanguage ?? null,
			settings: stored,
		});
	}

	if (request.method === "POST") {
		if (!request.headers.get("content-type")?.startsWith("application/json")) {
			return new Response(null, { status: 415 });
		}
		const body = await request.json().catch(() => null);
		if (!body || typeof body !== "object" || Array.isArray(body)) {
			return new Response(null, { status: 400 });
		}
		const rec = body as { language?: unknown; install?: unknown; action?: unknown };
		if (!languages.includes(rec.language as ExerciseLanguage)) {
			return new Response(null, { status: 400 });
		}
		const language = rec.language as ExerciseLanguage;

		let action: RuntimeAction;
		if (rec.action !== undefined) {
			if (typeof rec.action !== "string" || !VALID_ACTIONS.has(rec.action as RuntimeAction)) {
				return new Response(null, { status: 400 });
			}
			action = rec.action as RuntimeAction;
		} else if (typeof rec.install === "boolean") {
			action = rec.install ? "install" : "configure";
		} else {
			return new Response(null, { status: 400 });
		}

		try {
			await withLanguageLock(language, async () => {
				if (action === "configure") await configure(language, false, request.signal);
				else if (action === "install") await configure(language, true, request.signal);
				else if (action === "verify") await verify(language, request.signal);
				else if (action === "repair") await repair(language, request.signal);
			});
		} catch (error) {
			if (isAbortError(error, request.signal)) {
				return Response.json({ error: "Operation cancelled.", cancelled: true }, { status: 499 });
			}
			if (error instanceof RuntimeActionError) {
				return Response.json(
					{
						error: error.message,
						...(error.rawError ? { rawError: error.rawError } : {}),
						...(error.dockerErrorKind ? { dockerErrorKind: error.dockerErrorKind } : {}),
					},
					{ status: error.status },
				);
			}
			return Response.json({ error: String(error).slice(-500) }, { status: 503 });
		}
	}

	try {
		return Response.json(await listRuntimeRows(request.signal));
	} catch (error) {
		if (isAbortError(error, request.signal)) {
			return Response.json({ error: "Operation cancelled.", cancelled: true }, { status: 499 });
		}
		return Response.json({ error: extractRawError(error) || "Could not inspect runtimes." }, { status: 503 });
	}
}
