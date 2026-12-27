"use client";

import { CheckCircle2Icon, CodeIcon, XCircleIcon } from "lucide-react";
import { Disclosure } from "./ui/disclosure";
import { cn } from "@/lib/utils";

export interface ParsedExerciseSubmission {
	taskId: string;
	language: string;
	source: string;
	runId: string;
	status: string;
	assistedNotice: string;
	results:
		| Array<{ id?: string; label: string; passed: boolean; stdin?: string; expected?: string; actual?: string; stderr?: string }>
		| { stdout?: string; stderr?: string; exitCode?: number | null }
		| null;
}

const SUBMISSION_RE =
	/^My solution for coding task ([^\n:]+):\n\n```([a-zA-Z0-9_-]*)\n([\s\S]*?)\n```\nRun ([^\s:]+): ([^.\n]+)\.\s*([^\n]+)\nResults: (\{[\s\S]*\}|\[[\s\S]*\])(?:\nPassing tests alone does not establish conceptual mastery\.)?\s*$/;

export function parseExerciseSubmission(text: string): ParsedExerciseSubmission | null {
	const match = text.match(SUBMISSION_RE);
	if (!match) return null;
	let results: ParsedExerciseSubmission["results"] = null;
	try {
		results = JSON.parse(match[7]!);
	} catch {
		return null;
	}
	return {
		taskId: match[1]!.trim(),
		language: match[2] || "code",
		source: match[3] ?? "",
		runId: match[4]!,
		status: match[5]!.trim(),
		assistedNotice: match[6]!.trim(),
		results,
	};
}

/** Clean learner-facing card for code exercise submissions in the chat transcript (K11). */
export function ExerciseSubmissionCard({ parsed }: { parsed: ParsedExerciseSubmission }) {
	const cases = Array.isArray(parsed.results) ? parsed.results : null;
	const passedCount = cases ? cases.filter((c) => c.passed).length : null;
	const passed = parsed.status === "passed";
	const langLabel =
		{ java: "Java", go: "Go", python: "Python", javascript: "JavaScript", typescript: "TypeScript" }[
			parsed.language.toLowerCase()
		] ?? parsed.language;

	return (
		<div
			data-testid="exercise-submission-card"
			className="my-2 rounded-lg border border-border/70 bg-card/70 px-4 py-3 font-ui text-xs"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<CodeIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
					<span className="font-medium text-foreground">Submitted solution</span>
					<span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
						{langLabel}
					</span>
				</div>
				<span
					className={cn(
						"inline-flex items-center gap-1 font-medium",
						passed ? "text-success" : "text-error",
					)}
				>
					{passed ? (
						<CheckCircle2Icon className="size-3.5" aria-hidden="true" />
					) : (
						<XCircleIcon className="size-3.5" aria-hidden="true" />
					)}
					{cases
						? `${passedCount}/${cases.length} tests passed`
						: passed
							? "Ran cleanly"
							: parsed.status}
				</span>
			</div>

			{cases && cases.length > 0 && (
				<div className="mt-2.5 flex flex-wrap gap-1.5">
					{cases.map((item, idx) => (
						<span
							key={item.id ?? idx}
							className={cn(
								"inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px]",
								item.passed ? "bg-success/12 text-success" : "bg-error/12 text-error",
							)}
						>
							{item.passed ? "✓" : "×"} {item.label}
						</span>
					))}
				</div>
			)}

			<div className="mt-2.5">
				<Disclosure variant="plain" title="Submitted code" meta={`${parsed.source.split("\n").length} lines`}>
					<pre className="max-h-64 overflow-auto rounded-md border border-border/60 bg-background p-3 font-mono text-xs leading-relaxed text-foreground">
						<code>{parsed.source}</code>
					</pre>
				</Disclosure>
			</div>
		</div>
	);
}
