import { execFile, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type { ExerciseLanguage } from "../core/exercises.ts";

export interface ToolingCompletionItem {
	label: string;
	kind?: "function" | "method" | "variable" | "property" | "type" | "class" | "interface" | "constant" | "keyword" | "namespace";
	detail?: string;
	documentation?: string;
	insertText?: string;
	isSnippet?: boolean;
}

export interface GoFormatResult {
	available: boolean;
	formatted?: string;
	changed?: boolean;
	error?: string;
}

export interface GoCompleteResult {
	available: boolean;
	items: ToolingCompletionItem[];
}

export interface GoToolOptions {
	timeoutMs?: number;
	signal?: AbortSignal;
	gofmtPath?: string;
	goplsPath?: string;
}

const MAX_SOURCE_BYTES = 200 * 1024;
const DEFAULT_GOFMT_TIMEOUT_MS = 3_000;
const DEFAULT_GOPLS_TIMEOUT_MS = 1_500;
const MAX_GOPLS_ITEMS = 60;

const toolingRequestSchema = z
	.object({
		language: z.enum(["java", "go", "python", "javascript", "typescript"]),
		action: z.enum(["format", "complete"]),
		source: z.string().max(MAX_SOURCE_BYTES),
		line: z.number().int().nonnegative().optional(),
		col: z.number().int().nonnegative().optional(),
	})
	.strict()
	.superRefine((data, ctx) => {
		if (data.action === "complete") {
			if (data.line === undefined) {
				ctx.addIssue({ code: "custom", path: ["line"], message: "line is required for complete action" });
			}
			if (data.col === undefined) {
				ctx.addIssue({ code: "custom", path: ["col"], message: "col is required for complete action" });
			}
		}
	});

export type ToolingRequest = z.infer<typeof toolingRequestSchema>;

// Cached probe results for host Go tooling binaries
const probeCache: { gofmt?: string | null; gopls?: string | null } = {};

export function resetGoToolProbeCache(): void {
	delete probeCache.gofmt;
	delete probeCache.gopls;
}

function goBinaryCandidates(name: "gofmt" | "gopls"): string[] {
	const home = homedir();
	const candidates: string[] = [name];
	if (home) candidates.push(path.join(home, "go", "bin", name));
	candidates.push(`/usr/local/go/bin/${name}`, `/usr/bin/${name}`);
	return candidates;
}

function probeBinary(candidate: string, args: string[], stdinText?: string): Promise<boolean> {
	return new Promise((resolve) => {
		const child = execFile(
			candidate,
			args,
			{ timeout: 1_500, maxBuffer: 64 * 1024, env: { ...process.env, GOTOOLCHAIN: "local" } },
			(error) => {
				resolve(!error);
			},
		);
		if (stdinText !== undefined) {
			child.stdin?.on("error", () => {});
			child.stdin?.end(stdinText);
		}
	});
}

export async function probeGoTool(tool: "gofmt" | "gopls", explicitPath?: string): Promise<string | null> {
	if (explicitPath !== undefined) {
		const ok =
			tool === "gofmt"
				? await probeBinary(explicitPath, [], "")
				: await probeBinary(explicitPath, ["version"]);
		return ok ? explicitPath : null;
	}
	if (probeCache[tool] !== undefined) return probeCache[tool] ?? null;

	for (const candidate of goBinaryCandidates(tool)) {
		const ok =
			tool === "gofmt"
				? await probeBinary(candidate, [], "")
				: await probeBinary(candidate, ["version"]);
		if (ok) {
			probeCache[tool] = candidate;
			return candidate;
		}
	}
	probeCache[tool] = null;
	return null;
}

async function withIsolatedGoWorkspace<T>(source: string, fn: (dir: string, mainGoPath: string) => Promise<T>): Promise<T> {
	const dir = await mkdtemp(path.join(tmpdir(), "learnharness-tooling-"));
	try {
		const goModPath = path.join(/* turbopackIgnore: true */ dir, "go.mod");
		const mainGoPath = path.join(/* turbopackIgnore: true */ dir, "main.go");
		await writeFile(goModPath, "module learner\n\ngo 1.21\n", "utf8");
		await writeFile(mainGoPath, source, "utf8");
		return await fn(dir, mainGoPath);
	} finally {
		await rm(dir, { recursive: true, force: true }).catch(() => {});
	}
}

/**
 * Formats a single Go learner buffer in an isolated temporary directory using `gofmt`.
 * Never executes learner code and cleanly reports `{ available: false }` when `gofmt` is unavailable.
 */
export async function formatGoSource(source: string, options: GoToolOptions = {}): Promise<GoFormatResult> {
	const timeoutMs = options.timeoutMs ?? DEFAULT_GOFMT_TIMEOUT_MS;
	const signal = options.signal;
	if (signal?.aborted) return { available: false };

	const bin = await probeGoTool("gofmt", options.gofmtPath);
	if (!bin) return { available: false };
	if (signal?.aborted) return { available: false };

	return withIsolatedGoWorkspace(source, async (dir, mainGoPath) => {
		return new Promise<GoFormatResult>((resolve) => {
			let settled = false;
			const finish = (result: GoFormatResult) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				signal?.removeEventListener("abort", onAbort);
				resolve(result);
			};

			const child = spawn(/* turbopackIgnore: true */ bin, [mainGoPath], {
				cwd: dir,
				shell: false,
				stdio: ["ignore", "pipe", "pipe"],
				env: { ...process.env, GOTOOLCHAIN: "local" },
			});

			let stdout = "";
			let stderr = "";
			const maxBytes = MAX_SOURCE_BYTES * 2;

			child.stdout.on("data", (chunk: Buffer) => {
				if (stdout.length < maxBytes) stdout += chunk.toString("utf8");
			});
			child.stderr.on("data", (chunk: Buffer) => {
				if (stderr.length < 32 * 1024) stderr += chunk.toString("utf8");
			});

			const onAbort = () => {
				child.kill("SIGKILL");
				finish({ available: false });
			};
			const timer = setTimeout(() => {
				child.kill("SIGKILL");
				finish({ available: false });
			}, timeoutMs);

			signal?.addEventListener("abort", onAbort, { once: true });

			child.on("error", () => finish({ available: false }));
			child.on("close", (code) => {
				if (code === 0) {
					finish({ available: true, formatted: stdout, changed: stdout !== source });
				} else {
					finish({
						available: true,
						formatted: source,
						changed: false,
						error: stderr.trim() || "gofmt reported a syntax error",
					});
				}
			});
		});
	});
}

function encodeLspMessage(payload: unknown): Buffer {
	const body = Buffer.from(JSON.stringify(payload), "utf8");
	const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii");
	return Buffer.concat([header, body]);
}

function mapLspKind(kind: number | undefined): ToolingCompletionItem["kind"] {
	switch (kind) {
		case 2:
			return "method";
		case 3:
		case 4:
			return "function";
		case 5:
		case 10:
			return "property";
		case 6:
			return "variable";
		case 7:
			return "class";
		case 8:
			return "interface";
		case 9:
			return "namespace";
		case 14:
			return "keyword";
		case 21:
			return "constant";
		case 22:
		case 25:
			return "type";
		default:
			return undefined;
	}
}

interface LspCompletionItem {
	label?: string;
	kind?: number;
	detail?: string;
	documentation?: string | { value?: string };
	insertText?: string;
	insertTextFormat?: number;
	textEdit?: { newText?: string };
}

function normalizeLspItems(rawResult: unknown): ToolingCompletionItem[] {
	const rawList: LspCompletionItem[] = Array.isArray(rawResult)
		? rawResult
		: rawResult && typeof rawResult === "object" && Array.isArray((rawResult as { items?: unknown }).items)
			? ((rawResult as { items: LspCompletionItem[] }).items)
			: [];

	const items: ToolingCompletionItem[] = [];
	const seen = new Set<string>();
	for (const entry of rawList) {
		if (!entry || typeof entry.label !== "string" || !entry.label) continue;
		if (seen.has(entry.label)) continue;
		seen.add(entry.label);

		const doc =
			typeof entry.documentation === "string"
				? entry.documentation
				: typeof entry.documentation?.value === "string"
					? entry.documentation.value
					: undefined;
		const insertText = entry.textEdit?.newText ?? entry.insertText;
		items.push({
			label: entry.label,
			kind: mapLspKind(entry.kind),
			detail: typeof entry.detail === "string" ? entry.detail : undefined,
			documentation: doc,
			insertText: typeof insertText === "string" ? insertText : undefined,
			isSnippet: entry.insertTextFormat === 2,
		});
		if (items.length >= MAX_GOPLS_ITEMS) break;
	}
	return items;
}

/**
 * Runs isolated `gopls serve` LSP completion over stdio against a temporary directory containing
 * ONLY the learner's `main.go` and a minimal `go.mod`.
 * Never executes learner code, enforces a <= 1.5s timeout, supports AbortSignal cancellation,
 * and returns `{ available: false, items: [] }` cleanly if `gopls` is missing or times out.
 */
export async function completeGoSource(
	source: string,
	line: number,
	col: number,
	options: GoToolOptions = {},
): Promise<GoCompleteResult> {
	const timeoutMs = Math.min(options.timeoutMs ?? DEFAULT_GOPLS_TIMEOUT_MS, DEFAULT_GOPLS_TIMEOUT_MS);
	const signal = options.signal;
	if (signal?.aborted) return { available: false, items: [] };

	const bin = await probeGoTool("gopls", options.goplsPath);
	if (!bin) return { available: false, items: [] };
	if (signal?.aborted) return { available: false, items: [] };

	return withIsolatedGoWorkspace(source, async (dir, mainGoPath) => {
		return new Promise<GoCompleteResult>((resolve) => {
			let settled = false;
			const child = spawn(/* turbopackIgnore: true */ bin, ["serve"], {
				cwd: dir,
				shell: false,
				stdio: ["pipe", "pipe", "ignore"],
				env: { ...process.env, GOTOOLCHAIN: "local" },
			});

			const finish = (result: GoCompleteResult) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				signal?.removeEventListener("abort", onAbort);
				try {
					child.stdin.end();
				} catch {
					// ignore
				}
				if (!child.killed) child.kill("SIGKILL");
				resolve(result);
			};

			const onAbort = () => finish({ available: false, items: [] });
			const timer = setTimeout(() => finish({ available: false, items: [] }), timeoutMs);
			signal?.addEventListener("abort", onAbort, { once: true });

			const rootUri = pathToFileURL(dir).href;
			const fileUri = pathToFileURL(mainGoPath).href;

			const send = (payload: unknown) => {
				if (settled || child.stdin.destroyed) return;
				child.stdin.write(encodeLspMessage(payload));
			};

			child.stdin.on("error", () => {});
			child.on("error", () => finish({ available: false, items: [] }));
			child.on("close", () => finish({ available: false, items: [] }));

			let rxBuffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
			const handleMessage = (msg: Record<string, unknown>) => {
				// Reply to any server-initiated request so gopls never stalls
				if (typeof msg.method === "string" && msg.id !== undefined) {
					send({ jsonrpc: "2.0", id: msg.id, result: null });
					return;
				}
				if (msg.id === 1) {
					send({ jsonrpc: "2.0", method: "initialized", params: {} });
					send({
						jsonrpc: "2.0",
						method: "textDocument/didOpen",
						params: {
							textDocument: {
								uri: fileUri,
								languageId: "go",
								version: 1,
								text: source,
							},
						},
					});
					send({
						jsonrpc: "2.0",
						id: 2,
						method: "textDocument/completion",
						params: {
							textDocument: { uri: fileUri },
							position: { line: Math.max(0, line), character: Math.max(0, col) },
						},
					});
					return;
				}
				if (msg.id === 2) {
					const items = normalizeLspItems(msg.result);
					finish({ available: true, items });
				}
			};

			child.stdout.on("data", (chunk: Buffer) => {
				rxBuffer = Buffer.concat([rxBuffer, chunk]);
				while (!settled) {
					const headerEnd = rxBuffer.indexOf("\r\n\r\n");
					if (headerEnd === -1) break;
					const headerText = rxBuffer.subarray(0, headerEnd).toString("ascii");
					const lenMatch = headerText.match(/Content-Length:\s*(\d+)/i);
					if (!lenMatch) {
						finish({ available: false, items: [] });
						return;
					}
					const contentLength = Number.parseInt(lenMatch[1]!, 10);
					const totalLen = headerEnd + 4 + contentLength;
					if (rxBuffer.length < totalLen) break;
					const bodyText = rxBuffer.subarray(headerEnd + 4, totalLen).toString("utf8");
					rxBuffer = rxBuffer.subarray(totalLen);
					try {
						const parsed = JSON.parse(bodyText) as Record<string, unknown>;
						handleMessage(parsed);
					} catch {
						// Ignore malformed frame
					}
				}
			});

			send({
				jsonrpc: "2.0",
				id: 1,
				method: "initialize",
				params: {
					processId: process.pid,
					rootUri,
					workspaceFolders: [{ uri: rootUri, name: "learner" }],
					capabilities: {
						textDocument: {
							completion: {
								completionItem: {
									snippetSupport: true,
									documentationFormat: ["plaintext"],
								},
							},
						},
					},
				},
			});
		});
	});
}

export async function runCodeTooling(
	req: { language: ExerciseLanguage; action: "format" | "complete"; source: string; line?: number; col?: number },
	options: GoToolOptions = {},
): Promise<GoFormatResult | GoCompleteResult> {
	if (req.language !== "go") {
		return req.action === "format" ? { available: false } : { available: false, items: [] };
	}
	if (req.action === "format") {
		return formatGoSource(req.source, options);
	}
	return completeGoSource(req.source, req.line ?? 0, req.col ?? 0, options);
}

export async function handleCodeToolingRequest(request: Request): Promise<Response> {
	const raw = await request.json().catch(() => null);
	const parsed = toolingRequestSchema.safeParse(raw);
	if (!parsed.success) {
		return Response.json(
			{
				error: "Invalid tooling request. Provide language, action ('format' | 'complete'), source (max 200KB), and non-negative line/col for completion.",
			},
			{ status: 400 },
		);
	}

	const result = await runCodeTooling(parsed.data, { signal: request.signal });
	return Response.json(result, { status: 200 });
}
