import path from "node:path";
import { existsSync } from "node:fs";
import { z } from "zod";
import { PATHS } from "../../config.ts";
import { SourceLibraryStore } from "../store/source-library.ts";
import { ingestSource } from "./source-ingestion.ts";
import { generateSourceRoadmap } from "../agent/source-roadmap.ts";
import { piEngineForSpec } from "../agent/models.ts";
import { resolveRoleSpec } from "../core/settings-resolution.ts";
import { slotsConfigured } from "../core/settings.ts";
import { stores } from "./stores.ts";
import { providerKeyPresent } from "./keys.ts";
import { isSubscriptionProvider } from "../agent/subscription-connections.ts";
import { refreshConnectionCatalog, validateChatSettings } from "./model-catalog.ts";
import { createLessonSession } from "../core/learning-session.ts";
import { learningWorkspace } from "./learning-workspace.ts";
import {
	deriveRoadmapLessonProgress,
	type LessonMaterial,
	type RoadmapLessonProgress,
	type SourceGoalSnapshot,
} from "../core/source-library.ts";

const filename = path.join(PATHS.data, "source-library.sqlite");
let instance: SourceLibraryStore | undefined;
const library = () => instance ??= new SourceLibraryStore(filename);
const globalState = globalThis as typeof globalThis & { sourceRoadmapJobs?: Set<string> };
const jobs = globalState.sourceRoadmapJobs ??= new Set<string>();
export function lessonSourceMaterial(id: string) { return instance || existsSync(filename) ? library().material(id) : undefined; }
function linkedLessonChat(chatId: string | undefined) {
	const chat = chatId ? stores.chatStore.getChat(chatId) : null;
	return chat && learningWorkspace().get(chat.id) ? chat : null;
}
function sourceGoals(store: SourceLibraryStore): SourceGoalSnapshot[] {
	return store.list().map((goal) => {
		const linkedLessons: [string, string][] = [];
		const restartLessonIds: string[] = [];
		for (const [lessonId, chatId] of Object.entries(goal.lessonIds)) {
			if (linkedLessonChat(chatId)) linkedLessons.push([lessonId, chatId]);
			else restartLessonIds.push(lessonId);
		}
		const lessonProgress: Record<string, RoadmapLessonProgress> = {};
		if (goal.roadmap) {
			for (const lesson of goal.roadmap.lessons) {
				const hadPreviousLink = Object.hasOwn(goal.lessonIds, lesson.id);
				const rawChatId = hadPreviousLink ? goal.lessonIds[lesson.id] : undefined;
				const chat = linkedLessonChat(rawChatId);
				const session = chat ? learningWorkspace().get(chat.id) ?? null : null;
				lessonProgress[lesson.id] = deriveRoadmapLessonProgress(lesson, session, chat?.id, hadPreviousLink);
			}
		}
		return {
			...goal,
			lessonIds: Object.fromEntries(linkedLessons),
			restartLessonIds,
			lessonProgress,
		};
	});
}
export function sourceLibrarySnapshot() {
	const store = library();
	for (const goal of store.list()) if (goal.status === "generating" && !jobs.has(goal.id)) store.save({ ...goal, status: "failed", message: "Generation was interrupted. Generate the roadmap again." }, goal.revision);
	return Response.json({ goals: sourceGoals(store) });
}
const actionSchema = z.discriminatedUnion("action", [
	z.object({ action: z.literal("create"), title: z.string().trim().min(1).max(2000) }),
	z.object({ action: z.literal("rename"), id: z.string(), revision: z.number().int(), title: z.string().trim().min(1).max(2000) }),
	z.object({ action: z.literal("delete"), id: z.string(), revision: z.number().int() }),
	z.object({ action: z.literal("duplicate"), id: z.string(), revision: z.number().int().optional() }),
	z.object({ action: z.literal("meta"), id: z.string(), revision: z.number().int(), pinned: z.boolean().optional(), archived: z.boolean().optional() }),
	z.object({ action: z.literal("add"), id: z.string(), revision: z.number().int(), name: z.string().max(500).optional(), text: z.string().max(1000000).optional(), url: z.string().url().optional() }),
	z.object({ action: z.literal("remove"), id: z.string(), revision: z.number().int(), sourceId: z.string() }),
	z.object({ action: z.literal("generate"), id: z.string(), revision: z.number().int() }),
	z.object({ action: z.literal("lock"), id: z.string(), revision: z.number().int() }),
	z.object({ action: z.literal("start"), id: z.string(), revision: z.number().int(), lessonId: z.string(), mode: z.enum(["guided", "strict"]).optional() }),
]);
export async function sourceLibraryAction(request: Request) {
	try {
		let file: File | undefined; let raw: unknown;
		if (request.headers.get("content-type")?.includes("multipart/form-data")) {
			const form = await request.formData(); const upload = form.get("file"); if (!(upload instanceof File)) throw new Error("Choose a file"); file = upload;
			raw = { action: "add", id: form.get("id"), revision: Number(form.get("revision")) };
		} else raw = await request.json();
		const input = actionSchema.parse(raw); const store = library();
		if (input.action === "create") { const goal = store.create(input.title); return Response.json({ goals: sourceGoals(store), selected: goal.id }); }
		if (input.action === "duplicate") {
			const existing = store.get(input.id);
			if (input.revision !== undefined && existing.revision !== input.revision) throw new Error("Goal changed. Reload before trying again.");
			const copy = store.duplicate(input.id);
			return Response.json({ goals: sourceGoals(store), selected: copy.id });
		}
		let goal = store.get(input.id);
		if (goal.revision !== input.revision) throw new Error("Goal changed. Reload before trying again.");
		if (input.action === "rename") {
			if (goal.status === "generating") throw new Error("Wait for roadmap generation to finish.");
			store.rename(goal.id, input.title, goal.revision);
			return sourceLibrarySnapshot();
		}
		if (input.action === "meta") {
			if (goal.status === "generating") throw new Error("Wait for roadmap generation to finish.");
			store.updateMeta(goal.id, { pinned: input.pinned, archived: input.archived }, goal.revision);
			return sourceLibrarySnapshot();
		}
		if (input.action === "delete") {
			if (goal.status === "generating") throw new Error("Wait for roadmap generation to finish.");
			store.delete(goal.id, goal.revision);
			return sourceLibrarySnapshot();
		}
		if (input.action === "start") {
			if (!goal.lockedAt || !goal.roadmap) throw new Error("Lock the sources and roadmap before starting a lesson.");
			const item = goal.roadmap.lessons.find((lesson) => lesson.id === input.lessonId); if (!item) throw new Error("Roadmap lesson not found");
			const prompt = `Teach me ${item.title} using the locked source material and objectives for ${goal.title}.`;
			const existing = Object.hasOwn(goal.lessonIds, item.id) ? goal.lessonIds[item.id] : undefined;
			const chat = linkedLessonChat(existing);
			if (chat) return Response.json({ chatId: chat.id, prompt: chat.messages.length ? undefined : prompt });
			const mode = input.mode;
			if (!mode) throw new Error("Choose an advancement mode to start this lesson.");
			const configuredProvider = stores.settingsStore.readSettings()?.models?.strong?.model?.provider;
			if (configuredProvider && isSubscriptionProvider(configuredProvider) && providerKeyPresent(configuredProvider)) await refreshConnectionCatalog(configuredProvider);
			const models = stores.settingsStore.readSettings()?.models;
			const strong = models?.strong;
			if (!slotsConfigured(models) || !strong?.model || !providerKeyPresent(strong.model.provider) || !validateChatSettings(strong).ok) {
				return Response.json({ code: "setup_required", error: "Set up your teaching model to start this lesson." }, { status: 409 });
			}
			if (store.get(goal.id).revision !== goal.revision) throw new Error("Goal changed. Reload before trying again.");
			const material: LessonMaterial = { goalId: goal.id, goal: goal.title, lesson: item, passages: goal.sources.flatMap((source) => source.passages.filter((p) => item.passageIds.includes(p.id)).map((p) => ({ ...p, source: source.name }))) };
			const created = stores.chatStore.createChat(item.title);
			try {
				stores.chatStore.saveSettings(created.id, { model: strong.model, thinkingLevel: strong.thinkingLevel });
				store.linkLesson(goal, item.id, created.id, material, () => {
					learningWorkspace().create(createLessonSession(created.id, mode), item.title);
				});
			} catch (error) {
				stores.chatStore.deleteChat(created.id);
				throw error;
			}
			return Response.json({ chatId: created.id, prompt });
		}
		if (goal.lockedAt) throw new Error("This goal’s sources and roadmap are permanently locked. Create a new goal for different material.");
		if (goal.status === "generating") throw new Error("Wait for roadmap generation to finish.");
		if (input.action === "add") {
			const result = await ingestSource({ file, ...input });
			store.saveOriginal(result.source.id, result.raw);
			store.save({ ...goal, sources: [...goal.sources, result.source], roadmap: null, status: "ready", message: "Material extracted. Generate a roadmap when ready." }, goal.revision);
		} else if (input.action === "remove") store.save({ ...goal, sources: goal.sources.filter((source) => source.id !== input.sourceId), roadmap: null, status: "ready", message: "Material changed. Generate a new roadmap." }, goal.revision);
		else if (input.action === "lock") {
			if (!goal.roadmap) throw new Error("Generate and review a roadmap first.");
			store.save({ ...goal, lockedAt: new Date().toISOString(), message: "Sources and roadmap locked. Lessons are ready." }, goal.revision);
		} else {
			if (!goal.sources.length) throw new Error("Add source material first.");
			goal = store.save({ ...goal, status: "generating", message: "Reading material and building the roadmap…" }, goal.revision);
			jobs.add(goal.id);
			void (async () => {
				try {
					const spec = resolveRoleSpec("teacher", stores.settingsStore.readSettings());
					if (!spec) throw new Error("Choose a teaching model in Settings.");
					if (isSubscriptionProvider(spec.provider)) await refreshConnectionCatalog(spec.provider);
					if (!providerKeyPresent(spec.provider)) throw new Error("Connect the selected provider in Settings.");
					const roadmap = await generateSourceRoadmap(goal, piEngineForSpec(spec, false));
					store.save({ ...goal, roadmap, status: "ready", message: "Review the roadmap and sources, then lock them to begin." }, goal.revision);
				} catch (error) { store.save({ ...goal, status: "failed", message: error instanceof Error ? error.message : "Roadmap generation failed" }, goal.revision); }
				finally { jobs.delete(goal.id); }
			})();
		}
		return sourceLibrarySnapshot();
	} catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Could not update sources" }, { status: 400 }); }
}
