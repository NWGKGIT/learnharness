import type { SourceGoal } from "../core/source-library.ts";
import { buildMaterialMap, renderMaterialMap } from "../core/source-structure.ts";

export interface PreparedRoadmapMaterial {
	material: string;
	refs: Map<string, string[]>;
}

/**
 * Skim mode: zero model calls before the roadmap prompt. Uses PDF bookmarks,
 * Markdown headings, and page heads to produce a compact short-ref'd map.
 */
export function prepareSkimMaterial(goal: SourceGoal): PreparedRoadmapMaterial {
	const map = buildMaterialMap(goal.sources);
	return { material: renderMaterialMap(map), refs: map.refs };
}
