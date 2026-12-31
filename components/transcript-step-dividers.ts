export type TranscriptPartDisplay = "plain-tool" | "visible" | "step" | "teach";

/** Every content part counts; invisible parts count as plain so they do not
 * reopen a decided boundary. Wait only for a live tail with no part at all.
 * Once a part exists, the tail rule changes only when real content first
 * arrives after a plain run (e.g. thinking, prose or an answered question), or
 * when a tool changes between a special card and a plain trace (e.g. retry or
 * dispatch). The phase rule is separate. */
export function transcriptStepDividers(parts: readonly TranscriptPartDisplay[], liveTail: boolean): ReadonlySet<number> {
	const dividers = new Set<number>();
	for (let index = 1; index < parts.length; index++) {
		const part = parts[index];
		if (part !== "step") continue;
		const next = parts[index + 1];
		if (next === undefined && liveTail) continue;
		if (parts[index - 1] !== "plain-tool" || next !== "plain-tool") dividers.add(index);
	}
	return dividers;
}
