import { NotesWorkspace } from "@/components/notes-workspace";

export default async function NotesPage({
	searchParams,
}: {
	searchParams: Promise<{
		note?: string | string[];
		view?: string | string[];
		q?: string | string[];
	}>;
}) {
	const { note, view, q } = await searchParams;
	const id = typeof note === "string" && note.trim() ? note : null;
	const initialView = view === "graph" ? "graph" : "notes";
	const initialQuery = typeof q === "string" ? q : "";
	return <NotesWorkspace initialNoteId={id} initialView={initialView} initialQuery={initialQuery} />;
}
