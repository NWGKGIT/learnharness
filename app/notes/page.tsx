import { NotesWorkspace } from "@/components/notes-workspace";

export default async function NotesPage({ searchParams }: { searchParams: Promise<{ note?: string | string[] }> }) {
	const { note } = await searchParams;
	const id = typeof note === "string" ? note : null;
	return <NotesWorkspace key={id} initialNoteId={id} />;
}
