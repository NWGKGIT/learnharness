/**
 * Source structure: the no-AI layer between ingested passages and roadmap
 * generation. Roles say how a source is used, the material map turns a
 * goal's sources into short-ref'd sections (the Skim input), and the size
 * helpers pick the generation mode and enforce the per-goal budget.
 */
import type { LearningSource, SourcePassage } from "./source-library.ts";

export type SourceRole = "outline" | "material" | "practice";
export type RoadmapMode = "skim" | "deep";
export const SOURCE_ROLES: readonly SourceRole[] = ["outline", "material", "practice"];

export const SOURCE_LIMITS = {
	maxSources: 60,
	maxPassages: 3000,
	deepMaxPassages: 2000,
	skimThresholdChars: 150_000,
	/** Deep read packs up to this many characters of one source per indexing call. */
	deepBatchChars: 40_000,
	/** Outline text beyond this is truncated in the roadmap prompt. */
	outlineChars: 30_000,
	/** Cap any single material-map section so one ref never blows past lesson passage limits. */
	maxSectionPassages: 40,
} as const;

/** A PDF bookmark (or Markdown heading) resolved to a 1-based page. */
export interface SourceHeading { title: string; page: number }

export function guessSourceRole(name: string): SourceRole {
	const n = name.toLowerCase();
	if (/outline|syllabus|curriculum|course\s*guide/.test(n)) return "outline";
	if (/exam|quiz|midterm|\bmid\b|final|\blab\b|lab[\s_-]|worksheet|exercise|assignment|homework|problem\s*set|practice/.test(n)) return "practice";
	return "material";
}

export function sourceRole(source: Pick<LearningSource, "name" | "role">): SourceRole {
	return source.role ?? guessSourceRole(source.name);
}

/** The passage's page: the stored field, or the legacy "Page N · …" location. */
export function passagePage(passage: SourcePassage): number | undefined {
	if (passage.page !== undefined) return passage.page;
	const match = /^Page (\d+)\b/.exec(passage.location);
	return match ? Number(match[1]) : undefined;
}

export function goalSize(sources: LearningSource[]) {
	let passages = 0, chars = 0;
	for (const source of sources) for (const passage of source.passages) { passages++; chars += passage.text.length; }
	return { sources: sources.length, passages, chars };
}

export function recommendedMode(sources: LearningSource[]): RoadmapMode {
	return goalSize(sources).chars > SOURCE_LIMITS.skimThresholdChars ? "skim" : "deep";
}

export function deepAllowed(sources: LearningSource[]): boolean {
	return goalSize(sources).passages <= SOURCE_LIMITS.deepMaxPassages;
}

/** Character-bounded batches of one source's passages, in order. */
export function deepBatches(passages: SourcePassage[]): SourcePassage[][] {
	const batches: SourcePassage[][] = [];
	let current: SourcePassage[] = [], size = 0;
	for (const passage of passages) {
		if (current.length && size + passage.text.length > SOURCE_LIMITS.deepBatchChars) { batches.push(current); current = []; size = 0; }
		current.push(passage); size += passage.text.length;
	}
	if (current.length) batches.push(current);
	return batches;
}

/** Model calls a generation will make: Skim is one; Deep indexes every non-outline batch (cache aside) plus one. */
export function estimateCalls(sources: LearningSource[], mode: RoadmapMode, cached: ReadonlySet<string> = new Set()): number {
	if (mode === "skim") return 1;
	return 1 + sources.filter((s) => sourceRole(s) !== "outline" && !cached.has(s.id)).reduce((n, s) => n + deepBatches(s.passages).length, 0);
}

/** Why another upload would break the budget, or null when it fits. */
export function sourceLimitProblem(sources: LearningSource[], adding?: LearningSource): string | null {
	const all = adding ? [...sources, adding] : sources;
	const size = goalSize(all);
	if (size.sources > SOURCE_LIMITS.maxSources) return `A goal can hold up to ${SOURCE_LIMITS.maxSources} sources. Remove some or start a new goal.`;
	if (size.passages > SOURCE_LIMITS.maxPassages) return `A goal can hold up to ${SOURCE_LIMITS.maxPassages.toLocaleString("en-US")} pages of material. Remove some or start a new goal.`;
	return null;
}

// ── material map ────────────────────────────────────────────────────────

export interface MaterialSection { ref: string; title: string; pages?: [number, number]; preview: string; passageIds: string[] }
export interface MaterialSourceMap { name: string; role: SourceRole; sections: MaterialSection[] }
export interface MaterialMap { sources: MaterialSourceMap[]; refs: Map<string, string[]> }

const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const clip = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/** Collapse "Pointers (cont.)", "Pointers cont’d", "Pointers cont’d (2)" into one label. */
export function normalizeLabel(label: string): string {
	let s = squash(label).toLowerCase().replace(/[’‘`]/g, "'");
	for (let prev = ""; prev !== s; ) {
		prev = s;
		s = s.replace(/[\s:.,\-–—…]+$/u, "")
			.replace(/\(\s*\d+\s*\)$/, "")
			.replace(/\(?\s*\bcont(?:inued|'d|d)?\.?\s*\)?$/, "");
	}
	return s.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Exporter placeholders ("Slide 7", "Page 3") carry no topic. */
const GENERIC_LABEL = /^(slide|page|untitled)\s*\d*$/i;

function firstLine(text: string): string {
	for (const line of text.split("\n")) { const s = squash(line); if (s.length >= 3) return s; }
	return squash(text);
}

function markdownHeading(text: string): string | undefined {
	const match = /^#{1,3}\s+(.+)$/m.exec(text);
	return match ? squash(match[1]!) : undefined;
}

interface Unit { label: string; page?: number; passages: SourcePassage[] }

/** Page-grouped units, each labelled by its bookmark, Markdown heading, or first line. */
function units(source: LearningSource): Unit[] {
	const headings = [...(source.headings ?? [])].sort((a, b) => a.page - b.page);
	const out: Unit[] = [];
	let carried: string | undefined;
	for (const passage of source.passages) {
		const page = passagePage(passage);
		const last = out.at(-1);
		if (page !== undefined && last?.page === page) { last.passages.push(passage); continue; }
		let label: string | undefined;
		if (page !== undefined && headings.length) label = headings.findLast((h) => h.page <= page)?.title;
		if (label && GENERIC_LABEL.test(squash(label))) label = undefined;
		if (!label && page === undefined) { const heading = markdownHeading(passage.text); if (heading) carried = heading; label = heading ?? carried; }
		out.push({ label: clip(squash(label ?? firstLine(passage.text)), 120), page, passages: [passage] });
	}
	return out;
}

function previewOf(unit: Unit, label: string): string {
	let text = squash(unit.passages.map((p) => p.text).join(" "));
	if (text.toLowerCase().startsWith(label.toLowerCase())) text = text.slice(label.length).trim();
	return clip(text, 220);
}

/**
 * The Skim input: every source split into labelled sections with short refs
 * (S1, S2, …). Consecutive pages sharing a normalized label collapse into one
 * section, so a slide deck becomes its topics instead of its slides. Outline
 * sources become a single section (their full text is sent separately).
 */
export function buildMaterialMap(sources: LearningSource[]): MaterialMap {
	const refs = new Map<string, string[]>();
	let next = 1;
	const mint = (passageIds: string[]) => { const ref = `S${next++}`; refs.set(ref, passageIds); return ref; };
	const maps = sources.map((source): MaterialSourceMap => {
		const role = sourceRole(source);
		if (role === "outline") {
			const ids = source.passages.map((p) => p.id);
			const sections: MaterialSection[] = [];
			for (let i = 0; i < ids.length; i += SOURCE_LIMITS.maxSectionPassages) {
				const slice = ids.slice(i, i + SOURCE_LIMITS.maxSectionPassages);
				const part = ids.length > SOURCE_LIMITS.maxSectionPassages ? ` (part ${sections.length + 1})` : "";
				sections.push({ ref: mint(slice), title: `Course outline${part} (full text provided separately)`, preview: "", passageIds: slice });
			}
			return { name: source.name, role, sections };
		}
		const sections: MaterialSection[] = [];
		let key: string | undefined;
		for (const unit of units(source)) {
			const k = normalizeLabel(unit.label) || unit.label.toLowerCase();
			const open = sections.at(-1);
			if (open && k === key && open.passageIds.length + unit.passages.length <= SOURCE_LIMITS.maxSectionPassages) {
				open.passageIds.push(...unit.passages.map((p) => p.id));
				if (unit.page !== undefined && open.pages) open.pages[1] = unit.page;
				continue;
			}
			key = k;
			sections.push({ ref: "", title: unit.label, pages: unit.page !== undefined ? [unit.page, unit.page] : undefined, preview: previewOf(unit, unit.label), passageIds: unit.passages.map((p) => p.id) });
		}
		for (const section of sections) section.ref = mint(section.passageIds);
		return { name: source.name, role, sections };
	});
	return { sources: maps, refs };
}

/** The compact text rendering of a material map sent to the model. */
export function renderMaterialMap(map: MaterialMap): string {
	const totalSections = map.sources.reduce((n, s) => n + s.sections.length, 0);
	const previewBudget = totalSections > 1200 ? 0 : totalSections > 500 ? 50 : totalSections > 150 ? 100 : 220;
	return map.sources.map((source) => {
		const lines = source.sections.map((s) => {
			const pages = s.pages ? (s.pages[0] === s.pages[1] ? ` (p${s.pages[0]})` : ` (p${s.pages[0]}-${s.pages[1]})`) : "";
			const preview = previewBudget > 0 && s.preview ? ` — ${clip(s.preview, previewBudget)}` : "";
			return `${s.ref}${pages}: ${s.title}${preview}`;
		});
		return `## ${source.name} [${source.role}]\n${lines.join("\n")}`;
	}).join("\n\n");
}

/** Outline sources' full text for the roadmap prompt, truncated to budget. */
export function outlineText(sources: LearningSource[]): string {
	const parts = sources.filter((s) => sourceRole(s) === "outline").map((s) => `## ${s.name}\n${s.passages.map((p) => p.text).join("\n")}`);
	const joined = parts.join("\n\n");
	return joined.length > SOURCE_LIMITS.outlineChars ? `${joined.slice(0, SOURCE_LIMITS.outlineChars)}\n[outline truncated]` : joined;
}
