import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SourceLibraryStore } from "../src/store/source-library.ts";

test("locked roadmap lessons gate setup and restart after their chats are deleted", async () => {
	const directory = mkdtempSync(join(tmpdir(), "lh-source-recovery-"));
	process.env.LH_DATA_DIR = directory;
	process.env.LH_AUTH_FILE = join(directory, "auth.json");
	delete process.env.OPENROUTER_API_KEY;
	try {
		const { sourceLibraryAction, sourceLibrarySnapshot, lessonSourceMaterial } = await import("../src/server/source-library.ts");
		const { chatStore } = await import("../src/store/chats.ts");
		const { writeSettings } = await import("../src/store/settings.ts");
		const { learningWorkspace } = await import("../src/server/learning-workspace.ts");
		const store = new SourceLibraryStore(join(directory, "source-library.sqlite"));
		const passage = { id: "source#1", location: "Paragraph 1", text: "Packets travel through a network." };
		const lesson = { id: "packets", title: "Packets", summary: "Identify packets.", objectives: ["Define a packet"], passageIds: [passage.id] };
		const goal = store.create("Networking");
		const locked = store.save({
			...goal,
			lockedAt: new Date().toISOString(),
			roadmap: { lessons: [lesson], edges: [] },
			sources: [{ id: "source", name: "Networking notes", kind: "text", createdAt: new Date().toISOString(), passages: [passage] }],
		}, goal.revision);
		const start = (revision: number, mode?: "guided" | "strict") => sourceLibraryAction(new Request("http://localhost/api/source-library", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ action: "start", id: goal.id, revision, lessonId: lesson.id, mode }),
		}));
		let response = await start(locked.revision, "guided");
		assert.equal(response.status, 409);
		assert.equal((await response.json()).code, "setup_required");
		assert.deepEqual(store.get(goal.id).lessonIds, {});
		assert.equal(learningWorkspace().list().length, 0);

		const slot = { model: { provider: "openrouter", id: "z-ai/glm-5.3-flash" } };
		writeSettings({ version: 1, models: { strong: slot, cheap: slot, vision: slot } });
		response = await start(locked.revision, "guided");
		assert.equal((await response.json()).code, "setup_required");
		assert.deepEqual(store.get(goal.id).lessonIds, {});

		process.env.OPENROUTER_API_KEY = "isolated-presence-only";
		response = await start(locked.revision, "guided");
		assert.equal(response.status, 200);
		const { chatId } = await response.json();
		let current = store.get(goal.id);
		assert.equal((await (await start(current.revision)).json()).chatId, chatId);

		assert.equal(chatStore.deleteChat(chatId), true);
		const snapshot = (await sourceLibrarySnapshot().json()).goals[0];
		assert.deepEqual(snapshot.lessonIds, {});
		assert.deepEqual(snapshot.restartLessonIds, [lesson.id]);
		assert.equal((await start(current.revision)).status, 400);
		response = await start(current.revision, "strict");
		assert.equal(response.status, 200);
		const restarted = await response.json();
		assert.notEqual(restarted.chatId, chatId);
		assert.equal(learningWorkspace().get(restarted.chatId)?.mode, "strict");
		assert.deepEqual(lessonSourceMaterial(restarted.chatId)?.passages, [{ ...passage, source: "Networking notes" }]);
		current = store.get(goal.id);
		assert.equal(current.lessonIds[lesson.id], restarted.chatId);
		assert.deepEqual(current.roadmap, locked.roadmap);
		assert.equal(current.lockedAt, locked.lockedAt);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
