import type { LessonSession, LhViewPart } from "@/src/core";

export function isOutline(part: LhViewPart) {
	return part.type === "tool-lesson_update" && part.state === "output-available" &&
		(part.input as { action?: { type?: string } } | undefined)?.action?.type === "set-outline";
}

/** A successful set-outline call carries its validated proposal in the transcript. */
export function LessonOutline({ sections, previous = false }: { sections: LessonSession["sections"]; previous?: boolean }) {
	return <section className="my-2 space-y-2 font-prose text-(length:--lh-prose-size) text-pretty [overflow-wrap:anywhere]">
		<h3 className="font-medium">{previous ? "Previous outline" : "Lesson outline"}</h3>
		<ol className="list-decimal space-y-3 pl-5 marker:text-muted-foreground">
			{sections.map(section => <li key={section.id}>
				<h4 className="font-medium">{section.title}</h4>
				<ul className="mt-1 list-disc space-y-1 pl-5 marker:text-muted-foreground">
					{section.objectives.map(objective => <li key={objective.id}>{objective.description}</li>)}
				</ul>
			</li>)}
		</ol>
	</section>;
}
