import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type { SourceGoal, LessonMaterial, LearningSource, SourceRoadmap } from "../core/source-library.ts";
import type { IndexedTopic, SourceIndexCache } from "../agent/source-roadmap-deep.ts";

export class SourceLibraryStore {
	private db: DatabaseSync;
	constructor(filename: string) {
		mkdirSync(dirname(filename), { recursive: true });
		this.db = new DatabaseSync(filename);
		this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
		CREATE TABLE IF NOT EXISTS goals(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL);
		CREATE TABLE IF NOT EXISTS originals(id TEXT PRIMARY KEY, data BLOB NOT NULL);
		CREATE TABLE IF NOT EXISTS lesson_material(lesson_id TEXT PRIMARY KEY, body TEXT NOT NULL);
		CREATE TABLE IF NOT EXISTS source_index(source_id TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (source_id, version));`);
	}
	list(): SourceGoal[] { return this.db.prepare("SELECT body FROM goals ORDER BY rowid DESC").all().map((r) => JSON.parse(String(r.body))); }
	get(id: string): SourceGoal { const row = this.db.prepare("SELECT body FROM goals WHERE id=?").get(id); if (!row) throw new Error("Learning goal not found"); return JSON.parse(String(row.body)); }
	create(title: string): SourceGoal {
		const goal: SourceGoal = { id: randomUUID(), title, revision: 0, sources: [], roadmap: null, lockedAt: null, status: "ready", message: "", lessonIds: {} };
		this.db.prepare("INSERT INTO goals VALUES (?,?,?)").run(goal.id, 0, JSON.stringify(goal)); return goal;
	}
	save(goal: SourceGoal, revision: number) {
		const next = { ...goal, revision: revision + 1 };
		const result = this.db.prepare("UPDATE goals SET revision=?,body=? WHERE id=? AND revision=?").run(next.revision, JSON.stringify(next), goal.id, revision);
		if (!result.changes) throw new Error("This goal changed. Reload before trying again.");
		return next;
	}
	rename(id: string, title: string, revision: number): SourceGoal {
		const trimmed = title.trim();
		if (!trimmed) throw new Error("Goal title cannot be empty.");
		const goal = this.get(id);
		return this.save({ ...goal, title: trimmed }, revision);
	}
	updateMeta(id: string, meta: { pinned?: boolean; archived?: boolean }, revision: number): SourceGoal {
		const goal = this.get(id);
		const next: SourceGoal = {
			...goal,
			...(meta.pinned !== undefined ? { pinned: meta.pinned } : {}),
			...(meta.archived !== undefined ? { archived: meta.archived } : {}),
		};
		return this.save(next, revision);
	}
	delete(id: string, revision: number) {
		const goal = this.get(id);
		if (goal.revision !== revision) throw new Error("This goal changed. Reload before trying again.");
		this.db.exec("BEGIN IMMEDIATE");
		try {
			const result = this.db.prepare("DELETE FROM goals WHERE id=? AND revision=?").run(id, revision);
			if (!result.changes) throw new Error("This goal changed. Reload before trying again.");
			const removeOriginal = this.db.prepare("DELETE FROM originals WHERE id=?");
			const removeIndex = this.db.prepare("DELETE FROM source_index WHERE source_id=?");
			for (const source of goal.sources) {
				removeOriginal.run(source.id);
				removeIndex.run(source.id);
			}
			this.db.exec("COMMIT");
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
	}
	duplicate(id: string): SourceGoal {
		const goal = this.get(id);
		const suffix = " (copy)";
		const baseTitle = goal.title.length + suffix.length > 2000 ? goal.title.slice(0, 2000 - suffix.length) : goal.title;
		const passageIdMap = new Map<string, string>();
		const sourceCopies: Array<{ oldId: string; source: LearningSource }> = goal.sources.map((source) => {
			const newSourceId = randomUUID();
			const passages = source.passages.map((passage, index) => {
				const newPassageId = `${newSourceId}:${index + 1}`;
				passageIdMap.set(passage.id, newPassageId);
				return { ...passage, id: newPassageId };
			});
			return {
				oldId: source.id,
				source: {
					...source,
					id: newSourceId,
					passages,
				},
			};
		});
		const copiedRoadmap: SourceRoadmap | null = goal.roadmap
			? {
				lessons: goal.roadmap.lessons.map((lesson) => ({
					...lesson,
					objectives: [...lesson.objectives],
					passageIds: lesson.passageIds.map((pid) => passageIdMap.get(pid) ?? pid),
				})),
				edges: goal.roadmap.edges.map((edge) => ({ ...edge })),
			}
			: null;
		const copy: SourceGoal = {
			id: randomUUID(),
			title: `${baseTitle}${suffix}`,
			revision: 0,
			sources: sourceCopies.map((entry) => entry.source),
			roadmap: copiedRoadmap,
			lockedAt: null,
			status: "ready",
			message: copiedRoadmap
				? "Duplicated as an unlocked draft. Edit sources or regenerate the roadmap."
				: "Duplicated as an unlocked draft.",
			lessonIds: {},
			...(goal.focus ? { focus: goal.focus } : {}),
		};
		this.db.exec("BEGIN IMMEDIATE");
		try {
			this.db.prepare("INSERT INTO goals VALUES (?,?,?)").run(copy.id, 0, JSON.stringify(copy));
			const readOriginal = this.db.prepare("SELECT data FROM originals WHERE id=?");
			const writeOriginal = this.db.prepare("INSERT INTO originals VALUES (?,?)");
			for (const entry of sourceCopies) {
				const row = readOriginal.get(entry.oldId);
				if (row && row.data instanceof Uint8Array) {
					writeOriginal.run(entry.source.id, row.data);
				}
			}
			this.db.exec("COMMIT");
			return copy;
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
	}
	saveOriginal(id: string, data: Uint8Array) { this.db.prepare("INSERT INTO originals VALUES (?,?)").run(id, data); }
	getOriginal(id: string): Uint8Array | undefined {
		const row = this.db.prepare("SELECT data FROM originals WHERE id=?").get(id);
		return row?.data instanceof Uint8Array ? row.data : undefined;
	}
	linkLesson(goal: SourceGoal, lessonId: string, chatId: string, material: LessonMaterial, createSession: () => void) {
		this.db.exec("BEGIN IMMEDIATE");
		try {
			this.save({ ...goal, lessonIds: { ...goal.lessonIds, [lessonId]: chatId } }, goal.revision);
			this.db.prepare("INSERT INTO lesson_material VALUES (?,?)").run(chatId, JSON.stringify(material));
			createSession();
			this.db.exec("COMMIT");
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
	}
	material(id: string): LessonMaterial | undefined { const row = this.db.prepare("SELECT body FROM lesson_material WHERE lesson_id=?").get(id); return row ? JSON.parse(String(row.body)) : undefined; }
	getSourceIndex(sourceId: string, version: number): IndexedTopic[] | undefined {
		const row = this.db.prepare("SELECT body FROM source_index WHERE source_id=? AND version=?").get(sourceId, version);
		return row ? JSON.parse(String(row.body)) : undefined;
	}
	saveSourceIndex(sourceId: string, version: number, topics: IndexedTopic[]) {
		this.db.prepare("INSERT OR REPLACE INTO source_index VALUES (?,?,?)").run(sourceId, version, JSON.stringify(topics));
	}
	deleteSourceIndex(sourceId: string) {
		this.db.prepare("DELETE FROM source_index WHERE source_id=?").run(sourceId);
	}
	indexCache(): SourceIndexCache {
		return {
			get: (sourceId, version) => this.getSourceIndex(sourceId, version),
			set: (sourceId, version, topics) => this.saveSourceIndex(sourceId, version, topics),
		};
	}
}
