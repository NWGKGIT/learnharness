import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { EXERCISE_LANGUAGES, isExerciseLanguage, sanitizeUserSettings } from "../src/core/settings.ts";

const SUITE_DATA_DIR = await mkdtemp(path.join(tmpdir(), "lh-runtimes-suite-"));
const ORIG_LH_DATA_DIR = process.env.LH_DATA_DIR;
process.env.LH_DATA_DIR = SUITE_DATA_DIR;
after(async () => {
	if (ORIG_LH_DATA_DIR !== undefined) process.env.LH_DATA_DIR = ORIG_LH_DATA_DIR;
	else delete process.env.LH_DATA_DIR;
	await rm(SUITE_DATA_DIR, { recursive: true, force: true });
});

const SHA_A = `sha256:${"a".repeat(64)}`;
const SHA_B = `sha256:${"b".repeat(64)}`;
const SHA_C = `sha256:${"c".repeat(64)}`;

async function withMockDocker(
	scriptBody: string,
	fn: (ctx: { dir: string; logFile: string }) => Promise<void>,
) {
	const dir = await mkdtemp(path.join(tmpdir(), "lh-runtimes-"));
	const logFile = path.join(dir, "docker.log");
	const env = { path: process.env.PATH, data: process.env.LH_DATA_DIR };
	try {
		const dockerBin = path.join(dir, "docker");
		await writeFile(
			dockerBin,
			`#!/bin/sh
printf '%s\\n' "$*" >> "${logFile}"
${scriptBody}
`,
			{ mode: 0o755 },
		);
		await chmod(dockerBin, 0o755);
		process.env.PATH = dir + path.delimiter + (env.path ?? "");
		process.env.LH_DATA_DIR = dir;
		await fn({ dir, logFile });
	} finally {
		process.env.PATH = env.path;
		if (env.data !== undefined) process.env.LH_DATA_DIR = env.data;
		else delete process.env.LH_DATA_DIR;
		await rm(dir, { recursive: true, force: true });
	}
}

function postJson(body: unknown, signal?: AbortSignal) {
	return new Request("http://localhost/api/exercises/runtimes", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
		signal,
	});
}

describe("preferredExerciseLanguage settings sanitization", () => {
	it("accepts all supported exercise languages and rejects invalid values cleanly", () => {
		for (const lang of EXERCISE_LANGUAGES) {
			assert.equal(isExerciseLanguage(lang), true);
			const sanitized = sanitizeUserSettings({ version: 1, preferredExerciseLanguage: lang });
			assert.equal(sanitized?.preferredExerciseLanguage, lang);
		}

		for (const bad of ["ruby", "rust", "", null, 42, ["python"], { language: "go" }]) {
			assert.equal(isExerciseLanguage(bad), false);
			const sanitized = sanitizeUserSettings({
				version: 1,
				preferredExerciseLanguage: bad,
				futureKey: { keep: true },
			});
			assert.ok(sanitized);
			assert.equal("preferredExerciseLanguage" in sanitized, false, `invalid ${JSON.stringify(bad)} must drop`);
			assert.deepEqual(sanitized.futureKey, { keep: true }, "unknown keys stay preserved");
		}
	});
});

describe("structured runtime states and Docker health checks", () => {
	it("reports daemon-stopped and permission-denied once per request without repeating image inspects", async () => {
		const { runtimes } = await import("../src/server/runtimes.ts");

		await withMockDocker(
			`if [ "$1" = "info" ]; then
  echo "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" >&2
  exit 1
fi
echo "unexpected-call" >&2
exit 1`,
			async ({ logFile }) => {
				const res = await runtimes(new Request("http://localhost/api/exercises/runtimes"));
				assert.equal(res.status, 200);
				const rows = (await res.json()) as Array<Record<string, unknown>>;
				assert.equal(rows.length, 5);
				for (const row of rows) {
					assert.equal(row.state, "docker-unavailable");
					assert.equal(row.dockerAvailable, false);
					assert.equal(row.dockerErrorKind, "daemon-stopped");
					assert.match(String(row.dockerError), /daemon is not running/i);
				}
				const calls = (await readFile(logFile, "utf8")).trim().split("\n");
				assert.equal(calls.length, 1, "docker info checked once per request");
				assert.match(calls[0]!, /^info /);
			},
		);

		await withMockDocker(
			`if [ "$1" = "info" ]; then
  echo "permission denied while trying to connect to the Docker daemon socket" >&2
  exit 1
fi
exit 1`,
			async () => {
				const res = await runtimes(new Request("http://localhost/api/exercises/runtimes"));
				assert.equal(res.status, 200);
				const rows = (await res.json()) as Array<Record<string, unknown>>;
				assert.equal(rows[0]?.state, "docker-unavailable");
				assert.equal(rows[0]?.dockerErrorKind, "permission-denied");
				assert.match(String(rows[0]?.dockerError), /permission denied/i);
			},
		);
	});

	it("classifies ready, available-locally, install-required, and stale-pin states with real metadata", async () => {
		const { runtimes } = await import("../src/server/runtimes.ts");

		await withMockDocker(
			`case "$1" in
  info) echo "27.1.0" ;;
  image)
    target="$5"
    case "$target" in
      "${SHA_A}") printf '%s\\t%s\\n' "${SHA_A}" "125000000" ;;
      "node:26-bookworm-slim") printf '%s\\t%s\\n' "${SHA_B}" "210000000" ;;
      *) echo "Error: No such image: $target" >&2; exit 1 ;;
    esac
    ;;
esac`,
			async ({ dir }) => {
				await writeFile(
					path.join(dir, "runners.json"),
					JSON.stringify({ python: SHA_A, go: SHA_C }, null, 2),
				);
				const res = await runtimes(new Request("http://localhost/api/exercises/runtimes"));
				assert.equal(res.status, 200);
				const rows = (await res.json()) as Array<Record<string, unknown>>;
				const byLang = Object.fromEntries(rows.map((r) => [r.language, r]));

				assert.equal(byLang.python.state, "ready");
				assert.equal(byLang.python.status, "Ready");
				assert.equal(byLang.python.pinnedDigest, SHA_A);
				assert.equal(byLang.python.imageSizeBytes, 125000000);
				assert.equal(byLang.python.buildRequired, false);

				assert.equal(byLang.javascript.state, "available-locally");
				assert.equal(byLang.javascript.status, "Available locally");
				assert.equal(byLang.javascript.pinnedDigest, null);
				assert.equal(byLang.javascript.localDigest, SHA_B);
				assert.equal(byLang.javascript.imageSizeBytes, 210000000);

				assert.equal(byLang.go.state, "stale-pin");
				assert.equal(byLang.go.pinnedDigest, SHA_C);
				assert.equal(byLang.go.localDigest, null);
				assert.equal(byLang.go.buildRequired, true);

				assert.equal(byLang.typescript.state, "install-required");
				assert.equal(byLang.typescript.status, "Install required");
				assert.equal(byLang.typescript.buildRequired, true);
			},
		);
	});
});

describe("verify, repair, and cancellation actions", () => {
	it("verifies pinned images in a hardened read-only container and parses version output", async () => {
		const { runtimes } = await import("../src/server/runtimes.ts");

		await withMockDocker(
			`case "$1" in
  info) echo "27.1.0" ;;
  image)
    target="$5"
    case "$target" in
      "${SHA_A}") printf '%s\\t%s\\n' "${SHA_A}" "180000000" ;;
      "${SHA_B}") printf '%s\\t%s\\n' "${SHA_B}" "420000000" ;;
      *) echo "Error: No such image: $target" >&2; exit 1 ;;
    esac
    ;;
  run)
    shift
    case "$*" in
      *"python --version"*) echo "Python 3.14.0" ;;
      *"java -version"*) echo 'openjdk version "21.0.5" 2024-10-15' >&2 ;;
      *) echo "boom" >&2; exit 1 ;;
    esac
    ;;
esac`,
			async ({ dir, logFile }) => {
				await writeFile(
					path.join(dir, "runners.json"),
					JSON.stringify({ python: SHA_A, java: SHA_B }, null, 2),
				);

				const pyRes = await runtimes(postJson({ language: "python", action: "verify" }));
				assert.equal(pyRes.status, 200);
				const pyRows = (await pyRes.json()) as Array<{ language: string; verified?: { ok: boolean; version?: string; durationMs: number } }>;
				const py = pyRows.find((r) => r.language === "python");
				assert.equal(py?.verified?.ok, true);
				assert.equal(py?.verified?.version, "Python 3.14.0");
				assert.equal(typeof py?.verified?.durationMs, "number");

				const javaRes = await runtimes(postJson({ language: "java", action: "verify" }));
				assert.equal(javaRes.status, 200);
				const javaRows = (await javaRes.json()) as Array<{ language: string; verified?: { ok: boolean; version?: string } }>;
				const java = javaRows.find((r) => r.language === "java");
				assert.equal(java?.verified?.ok, true);
				assert.match(java?.verified?.version ?? "", /openjdk version "21\.0\.5"/);

				const log = await readFile(logFile, "utf8");
				assert.match(
					log,
					new RegExp(`run --rm --network=none --cap-drop=ALL --read-only ${SHA_A} python --version`),
				);
				assert.match(
					log,
					new RegExp(`run --rm --network=none --cap-drop=ALL --read-only ${SHA_B} java -version`),
				);
			},
		);
	});

	it("repairs malformed runners.json and stale pins without deleting images", async () => {
		const { runtimes } = await import("../src/server/runtimes.ts");

		await withMockDocker(
			`case "$1" in
  info) echo "27.1.0" ;;
  image)
    target="$5"
    case "$target" in
      "python:3.14-slim"|"${SHA_A}") printf '%s\\t%s\\n' "${SHA_A}" "150000000" ;;
      "${SHA_B}") printf '%s\\t%s\\n' "${SHA_B}" "190000000" ;;
      *) echo "Error: No such image: $target" >&2; exit 1 ;;
    esac
    ;;
esac`,
			async ({ dir, logFile }) => {
				const runnersPath = path.join(dir, "runners.json");
				await writeFile(runnersPath, "{not valid json");

				const beforeRes = await runtimes(new Request("http://localhost/api/exercises/runtimes"));
				const before = (await beforeRes.json()) as Array<{ language: string; state: string }>;
				assert.equal(before.find((r) => r.language === "python")?.state, "invalid-config");

				const repairRes = await runtimes(postJson({ language: "python", action: "repair" }));
				assert.equal(repairRes.status, 200);
				const after = (await repairRes.json()) as Array<{ language: string; state: string; pinnedDigest: string | null }>;
				assert.equal(after.find((r) => r.language === "python")?.state, "ready");
				assert.equal(after.find((r) => r.language === "python")?.pinnedDigest, SHA_A);

				// Now introduce a stale pin for go alongside valid python + java pins.
				await writeFile(runnersPath, JSON.stringify({ python: SHA_A, java: SHA_B, go: SHA_C }, null, 2));
				const staleRepair = await runtimes(postJson({ language: "go", action: "repair" }));
				assert.equal(staleRepair.status, 200);
				const afterStale = (await staleRepair.json()) as Array<{ language: string; state: string; pinnedDigest: string | null }>;
				assert.equal(afterStale.find((r) => r.language === "go")?.state, "install-required");
				assert.equal(afterStale.find((r) => r.language === "go")?.pinnedDigest, null);
				// Valid pins for other languages are preserved!
				assert.equal(afterStale.find((r) => r.language === "python")?.state, "ready");
				assert.equal(afterStale.find((r) => r.language === "java")?.state, "ready");

				const log = await readFile(logFile, "utf8");
				assert.doesNotMatch(log, /\b(rmi|rm|prune)\b/, "repair never deletes Docker images");
			},
		);
	});

	it("cancels an in-flight install cleanly when request.signal aborts", async () => {
		const { runtimes } = await import("../src/server/runtimes.ts");

		await withMockDocker(
			`case "$1" in
  info) echo "27.1.0" ;;
  image) echo "Error: No such image" >&2; exit 1 ;;
  pull) sleep 10 ;;
esac`,
			async ({ dir }) => {
				const controller = new AbortController();
				const pending = runtimes(postJson({ language: "python", action: "install" }, controller.signal));
				setTimeout(() => controller.abort(), 120);
				const res = await pending;
				assert.equal(res.status, 499);
				const body = (await res.json()) as { cancelled?: boolean };
				assert.equal(body.cancelled, true);

				let exists = true;
				try {
					await readFile(path.join(dir, "runners.json"), "utf8");
				} catch {
					exists = false;
				}
				assert.equal(exists, false, "cancelled install must not write runners.json");
			},
		);
	});

	it("rejects unknown languages or actions with 400", async () => {
		const { runtimes } = await import("../src/server/runtimes.ts");
		await withMockDocker(`echo ok`, async () => {
			assert.equal((await runtimes(postJson({ language: "other", install: true }))).status, 400);
			assert.equal((await runtimes(postJson({ language: "python", action: "destroy" }))).status, 400);
			assert.equal((await runtimes(postJson({ language: "python" }))).status, 400);
		});
	});

	it("runs independent per-language operations concurrently without blocking other languages", async () => {
		const { runtimes } = await import("../src/server/runtimes.ts");

		await withMockDocker(
			`case "$1" in
  info) echo "27.1.0" ;;
  image)
    target="$5"
    case "$target" in
      "${SHA_A}") printf '%s\\t%s\\n' "${SHA_A}" "150000000" ;;
      "learnharness-go:1.27")
        if [ -f "${"${TMPDIR:-/tmp}"}/built" ]; then printf '%s\\t%s\\n' "${SHA_B}" "300000000"; else echo "No such image" >&2; exit 1; fi
        ;;
      *) echo "No such image" >&2; exit 1 ;;
    esac
    ;;
  build) sleep 5 ;;
  run) echo "Python 3.14.0" ;;
esac`,
			async ({ dir }) => {
				await writeFile(path.join(dir, "runners.json"), JSON.stringify({ python: SHA_A }, null, 2));
				const goAbort = new AbortController();
				const goInstall = runtimes(postJson({ language: "go", action: "install" }, goAbort.signal));
				// Give go build a moment to start, then verify python concurrently.
				await new Promise((r) => setTimeout(r, 60));
				const started = performance.now();
				const pyVerify = await runtimes(postJson({ language: "python", action: "verify" }));
				const elapsed = performance.now() - started;
				assert.equal(pyVerify.status, 200);
				assert.ok(elapsed < 2000, `python verify should not wait on go build (took ${Math.round(elapsed)}ms)`);
				goAbort.abort();
				assert.equal((await goInstall).status, 499);
			},
		);
	});

	it("persists and clears preferredExerciseLanguage via PATCH and rejects invalid values", async () => {
		const { runtimes } = await import("../src/server/runtimes.ts");
		const patch = (body: unknown) =>
			new Request("http://localhost/api/exercises/runtimes", {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			});

		assert.equal((await runtimes(patch({ preferredExerciseLanguage: "ruby" }))).status, 400);

		const setRes = await runtimes(patch({ preferredExerciseLanguage: "typescript" }));
		assert.equal(setRes.status, 200);
		const setBody = (await setRes.json()) as {
			preferredExerciseLanguage: string | null;
			settings: { preferredExerciseLanguage?: string };
		};
		assert.equal(setBody.preferredExerciseLanguage, "typescript");
		assert.equal(setBody.settings.preferredExerciseLanguage, "typescript");

		const onDisk = JSON.parse(await readFile(path.join(SUITE_DATA_DIR, "settings.json"), "utf8")) as {
			preferredExerciseLanguage?: string;
		};
		assert.equal(onDisk.preferredExerciseLanguage, "typescript");

		const clearRes = await runtimes(patch({ preferredExerciseLanguage: null }));
		assert.equal(clearRes.status, 200);
		const clearBody = (await clearRes.json()) as {
			preferredExerciseLanguage: string | null;
			settings: { preferredExerciseLanguage?: string };
		};
		assert.equal(clearBody.preferredExerciseLanguage, null);
		assert.equal("preferredExerciseLanguage" in clearBody.settings, false);
	});
});
