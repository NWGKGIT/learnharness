"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
	AlertTriangleIcon,
	ArrowDownIcon,
	ArrowLeftIcon,
	ArrowUpIcon,
	ArrowUpRightIcon,
	BookOpenIcon,
	CheckIcon,
	CheckSquareIcon,
	CodeIcon,
	FilePlus2Icon,
	HistoryIcon,
	ListTreeIcon,
	NetworkIcon,
	PencilIcon,
	PinIcon,
	PlusIcon,
	RefreshCwIcon,
	RotateCcwIcon,
	SearchIcon,
	SparklesIcon,
	SquareIcon,
	TagIcon,
	Trash2Icon,
	XIcon,
} from "lucide-react";
import {
	blocksToMarkdown,
	extractNoteOutline,
	isTypingSurface,
	normalizeNoteTags,
	noteIdentity,
	notesGraph,
	plainNoteExcerpt,
	type NoteBlock,
	type NoteContent,
	type NoteHistory,
	type NotePage,
	type NoteSnippet,
} from "@/src/core";
import { HostDialog } from "@/components/host-dialog";
import { HostMarkdown } from "@/components/host-markdown";
import { NoteBlocks } from "@/components/note-blocks";
import { NoteConflictChoice } from "@/components/note-conflicts";
import { NotesGraph } from "@/components/notes-graph";
import { ThinSelect } from "@/components/settings/controls";
import { TopBar } from "@/components/top-bar";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { LineDiff } from "@/components/ui/line-diff";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils";

interface Snapshot {
	revision: number;
	pages: NotePage[];
	snippets: NoteSnippet[];
	history: NoteHistory[];
	embeddingModel: string;
	maintenance?: {
		status: string;
		message: string;
		reviews: Array<{ pageIds: string[]; reason: string }>;
	};
	originals: Record<string, NoteSnippet | null>;
}

interface NoteDraft {
	title: string;
	body: string;
	concepts: string[];
	tags: string[];
	blocks?: NoteBlock[];
	pageRevision: number;
	libraryRevision: number;
	savedAt: number;
}

type SortKey = "updated" | "title" | "concepts";
type LibraryFilter = "all" | "pinned" | "interactive" | "conflicts";
type MatchReason = "Title" | "Concept" | "Tag" | "Body" | null;

const DRAFT_KEY_PREFIX = "lh.notes.draft.v1.";

function draftStorageKey(pageId: string): string {
	return `${DRAFT_KEY_PREFIX}${pageId}`;
}

function readStoredDraft(pageId: string): NoteDraft | null {
	if (typeof window === "undefined") return null;
	try {
		const raw = window.localStorage.getItem(draftStorageKey(pageId));
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<NoteDraft>;
		if (typeof parsed.title !== "string" || typeof parsed.body !== "string") return null;
		return {
			title: parsed.title,
			body: parsed.body,
			concepts: Array.isArray(parsed.concepts) ? parsed.concepts.filter((c): c is string => typeof c === "string") : [],
			tags: Array.isArray(parsed.tags) ? parsed.tags.filter((t): t is string => typeof t === "string") : [],
			blocks: Array.isArray(parsed.blocks) ? (parsed.blocks as NoteBlock[]) : undefined,
			pageRevision: typeof parsed.pageRevision === "number" ? parsed.pageRevision : 0,
			libraryRevision: typeof parsed.libraryRevision === "number" ? parsed.libraryRevision : 0,
			savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : Date.now(),
		};
	} catch {
		return null;
	}
}

function writeStoredDraft(pageId: string, draft: NoteDraft | null): void {
	if (typeof window === "undefined") return;
	try {
		if (!draft) window.localStorage.removeItem(draftStorageKey(pageId));
		else window.localStorage.setItem(draftStorageKey(pageId), JSON.stringify(draft));
	} catch {
		// Ignore quota/storage restrictions.
	}
}

function isDraftDirty(page: NotePage, draft: NoteDraft | undefined): boolean {
	if (!draft) return false;
	if (draft.title !== page.title) return true;
	if (JSON.stringify(draft.concepts) !== JSON.stringify(page.concepts)) return true;
	if (JSON.stringify(draft.tags) !== JSON.stringify(page.tags ?? [])) return true;
	if (draft.blocks) {
		return JSON.stringify(draft.blocks) !== JSON.stringify(page.blocks ?? []);
	}
	return draft.body !== page.body || Boolean(page.blocks?.length);
}

function matchPage(page: NotePage, rawQuery: string): MatchReason {
	const q = rawQuery.trim().toLocaleLowerCase();
	if (!q) return null;
	if (page.title.toLocaleLowerCase().includes(q)) return "Title";
	if (page.concepts.some((c) => c.toLocaleLowerCase().includes(q))) return "Concept";
	if ((page.tags ?? []).some((t) => t.toLocaleLowerCase().includes(q))) return "Tag";
	if (page.body.toLocaleLowerCase().includes(q)) return "Body";
	return null;
}

function formatShortDate(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function defaultBlockForType(type: NoteBlock["type"]): NoteBlock {
	switch (type) {
		case "heading":
			return { type: "heading", level: "2", text: "Section heading" };
		case "prose":
			return { type: "prose", text: "" };
		case "code":
			return { type: "code", language: "ts", code: "" };
		case "callout":
			return { type: "callout", title: "Note", text: "" };
		case "disclosure":
			return { type: "disclosure", title: "More details", text: "" };
		case "question":
			return { type: "question", question: "", answer: "" };
	}
}

function blockTypeLabel(type: NoteBlock["type"]): string {
	switch (type) {
		case "heading":
			return "Heading";
		case "prose":
			return "Prose";
		case "code":
			return "Code";
		case "callout":
			return "Callout";
		case "disclosure":
			return "Disclosure";
		case "question":
			return "Self-check";
	}
}

function sanitizeBlocksForSave(blocks: NoteBlock[]): NoteBlock[] | null {
	const cleaned: NoteBlock[] = [];
	for (const block of blocks) {
		switch (block.type) {
			case "heading":
				if (!block.text.trim()) return null;
				cleaned.push({ type: "heading", level: block.level, text: block.text.trim() });
				break;
			case "prose":
				if (!block.text.trim()) return null;
				cleaned.push({ type: "prose", text: block.text.trim() });
				break;
			case "code":
				if (!block.code.trim()) return null;
				cleaned.push({ type: "code", language: block.language.trim(), code: block.code });
				break;
			case "callout":
				if (!block.text.trim()) return null;
				cleaned.push({ type: "callout", title: block.title.trim(), text: block.text.trim() });
				break;
			case "disclosure":
				if (!block.title.trim() || !block.text.trim()) return null;
				cleaned.push({ type: "disclosure", title: block.title.trim(), text: block.text.trim() });
				break;
			case "question":
				if (!block.question.trim() || !block.answer.trim()) return null;
				cleaned.push({ type: "question", question: block.question.trim(), answer: block.answer.trim() });
				break;
		}
	}
	return cleaned.length > 0 ? cleaned : null;
}

export function NotesWorkspace({
	activityPage = false,
	initialNoteId = null,
	initialView = "notes",
	initialQuery = "",
}: {
	activityPage?: boolean;
	initialNoteId?: string | null;
	initialView?: "notes" | "graph";
	initialQuery?: string;
}) {
	const router = useRouter();
	const searchInputRef = useRef<HTMLInputElement>(null);

	const [data, setData] = useState<Snapshot | null>(null);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [toast, setToast] = useState<{ message: string; href?: string; linkLabel?: string } | null>(null);

	// Main library state
	const [selected, setSelected] = useState<string | null>(initialNoteId);
	const [view, setView] = useState<"notes" | "graph">(initialView);
	const [query, setQuery] = useState(initialQuery);
	const [sortBy, setSortBy] = useState<SortKey>("updated");
	const [filter, setFilter] = useState<LibraryFilter>("all");
	const [conceptFilter, setConceptFilter] = useState<string | null>(null);
	const [tagFilter, setTagFilter] = useState<string | null>(null);
	const [mobileListOpen, setMobileListOpen] = useState(false);

	// Bulk selection
	const [bulkMode, setBulkMode] = useState(false);
	const [bulkIds, setBulkIds] = useState<Set<string>>(() => new Set());
	const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);

	// Active editing drafts in memory
	const [drafts, setDrafts] = useState<Record<string, NoteDraft>>({});

	// Modals
	const [createOpen, setCreateOpen] = useState(false);
	const [organizeOpen, setOrganizeOpen] = useState(false);

	// Activity & History page state
	const [activityTab, setActivityTab] = useState<"activity" | "history">("activity");
	const [historyNoteFilter, setHistoryNoteFilter] = useState<string>("__all__");
	const [restoreTarget, setRestoreTarget] = useState<NoteHistory | null>(null);

	// Read initial activity query params on mount (for /notes/activity?tab=history&note=...)
	useEffect(() => {
		if (!activityPage || typeof window === "undefined") return;
		const params = new URLSearchParams(window.location.search);
		if (params.get("tab") === "history") setActivityTab("history");
		const noteParam = params.get("note");
		if (noteParam) setHistoryNoteFilter(noteParam);
	}, [activityPage]);

	const refresh = useCallback(async () => {
		try {
			const response = await fetch("/api/notes", { cache: "no-store" });
			if (!response.ok) throw new Error("Could not load notes");
			setData(await response.json());
			setError("");
		} catch (e) {
			setError(e instanceof Error ? e.message : "Could not load notes");
		}
	}, []);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	const processingCount = data?.snippets.filter((s) => ["pending", "processing"].includes(s.status)).length ?? 0;
	const failedCount = data?.snippets.filter((s) => s.status === "failed").length ?? 0;
	const maintenanceActive = ["queued", "running"].includes(data?.maintenance?.status ?? "");

	useEffect(() => {
		if (!processingCount && !maintenanceActive) return;
		const timer = setInterval(() => void refresh(), 2000);
		return () => clearInterval(timer);
	}, [processingCount, maintenanceActive, refresh]);

	// URL sync (pushState / replaceState + popstate) without remounting NotesWorkspace.
	const syncUrl = useCallback(
		(next: { note?: string | null; view?: "notes" | "graph"; q?: string }, mode: "push" | "replace") => {
			if (activityPage || typeof window === "undefined") return;
			const url = new URL(window.location.href);
			const nextNote = next.note !== undefined ? next.note : selected;
			const nextView = next.view !== undefined ? next.view : view;
			const nextQuery = next.q !== undefined ? next.q : query;

			if (nextNote) url.searchParams.set("note", nextNote);
			else url.searchParams.delete("note");
			if (nextView === "graph") url.searchParams.set("view", "graph");
			else url.searchParams.delete("view");
			if (nextQuery.trim()) url.searchParams.set("q", nextQuery);
			else url.searchParams.delete("q");

			const href = `${url.pathname}${url.search}${url.hash}`;
			if (href === `${window.location.pathname}${window.location.search}${window.location.hash}`) return;
			if (mode === "push") window.history.pushState(null, "", href);
			else window.history.replaceState(null, "", href);
		},
		[activityPage, selected, view, query],
	);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const onPopState = () => {
			const params = new URLSearchParams(window.location.search);
			if (activityPage) {
				setActivityTab(params.get("tab") === "history" ? "history" : "activity");
				setHistoryNoteFilter(params.get("note") || "__all__");
				return;
			}
			const noteParam = params.get("note");
			setSelected(noteParam && noteParam.trim() ? noteParam : null);
			setView(params.get("view") === "graph" ? "graph" : "notes");
			setQuery(params.get("q") ?? "");
		};
		window.addEventListener("popstate", onPopState);
		return () => window.removeEventListener("popstate", onPopState);
	}, [activityPage]);

	// Warn before closing tab if any active draft has unsaved changes.
	const hasAnyDirtyDraft = useMemo(() => {
		if (!data) return false;
		return Object.entries(drafts).some(([id, draft]) => {
			const page = data.pages.find((p) => p.id === id);
			return page ? isDraftDirty(page, draft) : false;
		});
	}, [data, drafts]);

	useEffect(() => {
		if (!hasAnyDirtyDraft) return;
		const handler = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", handler);
		return () => window.removeEventListener("beforeunload", handler);
	}, [hasAnyDirtyDraft]);

	const act = useCallback(
		async (action: Record<string, unknown>): Promise<Snapshot | null> => {
			setBusy(true);
			setError("");
			try {
				const response = await fetch("/api/notes", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(action),
				});
				const next = await response.json();
				if (!response.ok) throw new Error(next.error ?? "Could not update notes");
				setData(next);
				return next as Snapshot;
			} catch (e) {
				await refresh();
				setError(e instanceof Error ? e.message : "Could not update notes");
				return null;
			} finally {
				setBusy(false);
			}
		},
		[refresh],
	);

	const graph = useMemo(() => notesGraph(data?.pages ?? []), [data?.pages]);

	const filterCounts = useMemo(() => {
		const pages = data?.pages ?? [];
		return {
			all: pages.length,
			pinned: pages.filter((p) => p.pinned).length,
			interactive: pages.filter((p) => Boolean(p.blocks?.length)).length,
			conflicts: pages.filter((p) => p.conflicts.length > 0).length,
		};
	}, [data?.pages]);

	const visibleEntries = useMemo(() => {
		const pages = data?.pages ?? [];
		const q = query.trim();
		const filtered: Array<{ page: NotePage; matchReason: MatchReason }> = [];
		for (const page of pages) {
			if (filter === "pinned" && !page.pinned) continue;
			if (filter === "interactive" && !page.blocks?.length) continue;
			if (filter === "conflicts" && page.conflicts.length === 0) continue;
			if (conceptFilter && !page.concepts.some((c) => noteIdentity(c) === noteIdentity(conceptFilter))) continue;
			if (tagFilter && !(page.tags ?? []).some((t) => noteIdentity(t) === noteIdentity(tagFilter))) continue;
			if (q) {
				const reason = matchPage(page, q);
				if (!reason) continue;
				filtered.push({ page, matchReason: reason });
			} else {
				filtered.push({ page, matchReason: null });
			}
		}

		filtered.sort((a, b) => {
			if (Boolean(a.page.pinned) !== Boolean(b.page.pinned)) return a.page.pinned ? -1 : 1;
			if (sortBy === "title") return a.page.title.localeCompare(b.page.title);
			if (sortBy === "concepts") return b.page.concepts.length - a.page.concepts.length || a.page.title.localeCompare(b.page.title);
			return new Date(b.page.updatedAt).getTime() - new Date(a.page.updatedAt).getTime();
		});
		return filtered;
	}, [data?.pages, query, filter, conceptFilter, tagFilter, sortBy]);

	// Auto-select first note on desktop when populated and none selected.
	useEffect(() => {
		if (activityPage || view !== "notes" || mobileListOpen) return;
		if (!data?.pages.length) return;
		const exists = selected && data.pages.some((p) => p.id === selected);
		if (exists) return;
		const isDesktop = typeof window === "undefined" || window.innerWidth >= 768;
		if (!isDesktop) return;
		const first = visibleEntries[0]?.page ?? data.pages[0];
		if (first) {
			setSelected(first.id);
			syncUrl({ note: first.id }, "replace");
		}
	}, [activityPage, view, mobileListOpen, data?.pages, selected, visibleEntries, syncUrl]);

	const activePage = data?.pages.find((item) => item.id === selected) ?? null;

	const openPage = useCallback(
		(id: string) => {
			setSelected(id);
			setView("notes");
			setMobileListOpen(false);
			syncUrl({ note: id, view: "notes" }, "push");
		},
		[syncUrl],
	);

	const changeView = useCallback(
		(next: "notes" | "graph") => {
			setView(next);
			syncUrl({ view: next }, "push");
		},
		[syncUrl],
	);

	const changeQuery = useCallback(
		(next: string) => {
			setQuery(next);
			syncUrl({ q: next }, "replace");
		},
		[syncUrl],
	);

	const changeActivityTab = (next: "activity" | "history") => {
		setActivityTab(next);
		if (typeof window !== "undefined") {
			const url = new URL(window.location.href);
			if (next === "history") url.searchParams.set("tab", "history");
			else url.searchParams.delete("tab");
			window.history.replaceState(null, "", `${url.pathname}${url.search}`);
		}
	};

	const updateDraft = useCallback((id: string, draft: NoteDraft | null) => {
		setDrafts((previous) => {
			const next = { ...previous };
			if (draft) next[id] = draft;
			else delete next[id];
			return next;
		});
		writeStoredDraft(id, draft);
	}, []);

	const startEditingPage = useCallback(
		(page: NotePage, libraryRevision: number) => {
			updateDraft(page.id, {
				title: page.title,
				body: page.body,
				concepts: [...page.concepts],
				tags: [...(page.tags ?? [])],
				blocks: page.blocks?.length ? page.blocks.map((b) => ({ ...b })) : undefined,
				pageRevision: page.revision,
				libraryRevision,
				savedAt: Date.now(),
			});
		},
		[updateDraft],
	);

	// Comprehensive Notes workspace keyboard shortcuts (disabled while typing, editing, or inside dialogs).
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented) return;
			if (isTypingSurface(event) || event.metaKey || event.ctrlKey || event.altKey) return;

			const anyModalOpen =
				createOpen ||
				organizeOpen ||
				bulkDeleteOpen ||
				Boolean(restoreTarget) ||
				Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'));
			const isEditingActive = Boolean(!activityPage && activePage && drafts[activePage.id]);
			if (anyModalOpen || isEditingActive) return;

			const key = event.key;
			const lower = key.toLowerCase();

			if (!event.shiftKey && lower === "h") {
				event.preventDefault();
				router.push(activityPage ? "/notes" : "/notes/activity");
				return;
			}

			if (activityPage) return;

			if (!event.shiftKey && lower === "g") {
				event.preventDefault();
				changeView(view === "notes" ? "graph" : "notes");
				return;
			}

			if (!event.shiftKey && lower === "n") {
				if (!data) return;
				event.preventDefault();
				setCreateOpen(true);
				return;
			}

			if (!event.shiftKey && lower === "o") {
				if (!data) return;
				event.preventDefault();
				setOrganizeOpen(true);
				return;
			}

			if (view !== "notes") return;

			if (key === "/") {
				event.preventDefault();
				searchInputRef.current?.focus();
				searchInputRef.current?.select();
				return;
			}

			if ((!event.shiftKey && lower === "j") || key === "ArrowDown") {
				if (visibleEntries.length === 0) return;
				event.preventDefault();
				const currentIndex = visibleEntries.findIndex((entry) => entry.page.id === activePage?.id);
				const nextIndex = currentIndex < 0 ? 0 : Math.min(visibleEntries.length - 1, currentIndex + 1);
				const target = visibleEntries[nextIndex];
				if (target && target.page.id !== activePage?.id) {
					openPage(target.page.id);
				}
				return;
			}

			if ((!event.shiftKey && lower === "k") || key === "ArrowUp") {
				if (visibleEntries.length === 0) return;
				event.preventDefault();
				const currentIndex = visibleEntries.findIndex((entry) => entry.page.id === activePage?.id);
				const prevIndex = currentIndex < 0 ? 0 : Math.max(0, currentIndex - 1);
				const target = visibleEntries[prevIndex];
				if (target && target.page.id !== activePage?.id) {
					openPage(target.page.id);
				}
				return;
			}

			if (!event.shiftKey && lower === "e") {
				if (!activePage || !data || busy) return;
				event.preventDefault();
				startEditingPage(activePage, data.revision);
				return;
			}

			if (!event.shiftKey && lower === "p") {
				if (!activePage || !data || busy) return;
				event.preventDefault();
				void act({
					action: "meta",
					id: activePage.id,
					revision: data.revision,
					pinned: !activePage.pinned,
				});
			}
		};

		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [
		act,
		activePage,
		activityPage,
		bulkDeleteOpen,
		busy,
		changeView,
		createOpen,
		data,
		drafts,
		openPage,
		organizeOpen,
		restoreTarget,
		router,
		startEditingPage,
		view,
		visibleEntries,
	]);

	const clearAllFilters = () => {
		changeQuery("");
		setFilter("all");
		setConceptFilter(null);
		setTagFilter(null);
	};

	const toggleBulkId = (id: string) => {
		setBulkIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const handleBulkPin = async (pin: boolean) => {
		if (!data || !bulkIds.size) return;
		let snapshot: Snapshot = data;
		for (const id of bulkIds) {
			const current = snapshot.pages.find((p) => p.id === id);
			if (!current || Boolean(current.pinned) === pin) continue;
			const updated = await act({ action: "meta", id, revision: snapshot.revision, pinned: pin });
			if (!updated) break;
			snapshot = updated;
		}
		setBulkIds(new Set());
		setBulkMode(false);
	};

	const handleBulkDeleteConfirm = async () => {
		if (!data || !bulkIds.size) return;
		const ids = [...bulkIds];
		const next = await act({ action: "bulkDelete", ids, revision: data.revision });
		if (next) {
			for (const id of ids) updateDraft(id, null);
			if (selected && bulkIds.has(selected)) {
				const fallback = next.pages[0]?.id ?? null;
				setSelected(fallback);
				syncUrl({ note: fallback }, "replace");
			}
			setBulkIds(new Set());
			setBulkMode(false);
			setBulkDeleteOpen(false);
		}
	};

	// Related notes sharing at least one concept with the active note.
	const relatedNotes = useMemo(() => {
		if (!activePage || !data) return [];
		const myConcepts = new Set(activePage.concepts.map(noteIdentity));
		return data.pages
			.filter((other) => other.id !== activePage.id)
			.map((other) => {
				const shared = other.concepts.filter((c) => myConcepts.has(noteIdentity(c)));
				return { page: other, shared };
			})
			.filter((item) => item.shared.length > 0)
			.sort((a, b) => b.shared.length - a.shared.length || a.page.title.localeCompare(b.page.title))
			.slice(0, 6);
	}, [activePage, data]);

	// Activity page groupings.
	const groupedSnippets = useMemo(() => {
		const snippets = data?.snippets ?? [];
		return {
			inProgress: snippets.filter((s) => s.status === "pending" || s.status === "processing"),
			needsAttention: snippets.filter((s) => s.status === "failed"),
			completed: snippets.filter((s) => s.status === "completed" || s.status === "duplicate"),
		};
	}, [data?.snippets]);

	const historyNoteOptions = useMemo(() => {
		const seen = new Map<string, string>();
		for (const entry of data?.history ?? []) {
			if (!seen.has(entry.pageId)) {
				seen.set(entry.pageId, entry.after?.title ?? entry.before?.title ?? entry.pageId);
			}
		}
		return [
			{ value: "__all__", label: `All notes (${data?.history.length ?? 0})` },
			...[...seen.entries()].map(([id, title]) => ({ value: id, label: title })),
		];
	}, [data?.history]);

	const filteredHistory = useMemo(() => {
		const entries = data?.history ?? [];
		if (historyNoteFilter === "__all__") return entries;
		return entries.filter((entry) => entry.pageId === historyNoteFilter);
	}, [data?.history, historyNoteFilter]);

	return (
		<main className="flex h-dvh min-w-0 flex-1 flex-col overflow-hidden bg-background">
			<TopBar>
				<h1 className="font-title text-2xl tracking-tight text-foreground sm:text-3xl">
					{activityPage ? "Activity & History" : "Notes"}
				</h1>

				{activityPage ? (
					<>
						<SegmentedTabs
							label="Activity view"
							value={activityTab}
							onChange={changeActivityTab}
							options={[
								{
									value: "activity",
									label: "Activity",
									badge:
										processingCount > 0 ? (
											<span className="inline-flex items-center gap-1 rounded-sm bg-warning/15 px-1.5 text-[10px] text-warning tabular-nums">
												{processingCount}
											</span>
										) : failedCount > 0 ? (
											<span className="inline-flex items-center gap-1 rounded-sm bg-error/15 px-1.5 text-[10px] text-error tabular-nums">
												{failedCount}
											</span>
										) : undefined,
								},
								{ value: "history", label: "History" },
							]}
						/>
						<div className="ml-auto flex items-center gap-1.5">
							<Button
								type="button"
								size="sm"
								variant="ghost"
								disabled={busy || maintenanceActive}
								onClick={() => void act({ action: "maintain" })}
							>
								<RefreshCwIcon className={cn("size-3.5", maintenanceActive && "animate-spin")} />
								<span className="hidden sm:inline">{maintenanceActive ? "Reconciling…" : "Reconcile"}</span>
							</Button>
							<Button asChild size="sm" variant="outline">
								<Link href="/notes" title="Back to Notes (H)">
									<ArrowLeftIcon className="size-3.5" />
									Notes
								</Link>
							</Button>
						</div>
					</>
				) : (
					<>
						<SegmentedTabs
							label="Library view"
							value={view}
							onChange={changeView}
							options={[
								{ value: "notes", label: "Notes" },
								{ value: "graph", label: "Graph" },
							]}
						/>
						<div className="ml-auto flex items-center gap-1.5">
							<Button asChild size="sm" variant="ghost" className="text-muted-foreground hover:text-foreground">
								<Link href="/notes/activity" title="Activity & History (H)" className="gap-1.5">
									<HistoryIcon className="size-3.5" />
									<span className="hidden md:inline">Activity</span>
									{(processingCount > 0 || maintenanceActive) && (
										<span
											role="status"
											className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-1.5 py-0.5 text-[11px] text-warning tabular-nums"
										>
											<span className="size-1.5 animate-pulse rounded-full bg-warning" />
											{processingCount || 1}
										</span>
									)}
									{!processingCount && !maintenanceActive && failedCount > 0 && (
										<span
											role="status"
											className="inline-flex items-center rounded-full bg-error/15 px-1.5 py-0.5 text-[11px] text-error tabular-nums"
										>
											{failedCount}
										</span>
									)}
								</Link>
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={!data}
								title="New note (N)"
								onClick={() => setCreateOpen(true)}
							>
								<FilePlus2Icon className="size-3.5" />
								<span className="hidden sm:inline">New note</span>
							</Button>
							<Button
								type="button"
								size="sm"
								disabled={!data}
								title="Organize snippet (O)"
								onClick={() => setOrganizeOpen(true)}
							>
								<SparklesIcon className="size-3.5" />
								<span>Organize</span>
							</Button>
						</div>
					</>
				)}
			</TopBar>

			{error && (
				<div
					role="alert"
					className="flex shrink-0 items-center gap-3 border-b border-error/30 bg-error/10 px-4 py-2 text-xs text-error sm:px-6"
				>
					<AlertTriangleIcon aria-hidden="true" className="size-3.5 shrink-0" />
					<span className="mr-auto">{error}</span>
					<Button type="button" size="xs" variant="outline" onClick={() => void refresh()}>
						Reload
					</Button>
					<Button
						type="button"
						size="icon-xs"
						variant="ghost"
						aria-label="Dismiss error"
						onClick={() => setError("")}
					>
						<XIcon className="size-3.5" />
					</Button>
				</div>
			)}

			{toast && (
				<div
					role="status"
					className="flex shrink-0 items-center gap-3 border-b border-border bg-card px-4 py-2 text-xs text-foreground sm:px-6"
				>
					<span className="mr-auto">{toast.message}</span>
					{toast.href && (
						<Link
							href={toast.href}
							className="font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground"
						>
							{toast.linkLabel ?? "View"}
						</Link>
					)}
					<Button
						type="button"
						size="icon-xs"
						variant="ghost"
						aria-label="Dismiss notice"
						onClick={() => setToast(null)}
					>
						<XIcon className="size-3.5" />
					</Button>
				</div>
			)}

			{/* ACTIVITY & HISTORY VIEW */}
			{activityPage ? (
				<div className="min-h-0 flex-1 overflow-y-auto">
					<div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-8">
						{activityTab === "activity" ? (
							<div className="space-y-6">
								{data?.maintenance && (data.maintenance.message || data.maintenance.reviews.length > 0) && (
									<section className="rounded-xl border border-border/70 bg-card/50 p-4">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<div className="flex items-center gap-2">
												<StatusBadge
													text={data.maintenance.status}
													color={
														data.maintenance.status === "failed"
															? "var(--lh-error)"
															: data.maintenance.status === "running" || data.maintenance.status === "queued"
																? "var(--lh-warning)"
																: undefined
													}
												/>
												<p role="status" className="font-prose text-sm text-foreground">
													{data.maintenance.message}
												</p>
											</div>
										</div>
										{data.maintenance.reviews.length > 0 && (
											<div className="mt-4 space-y-3 border-t border-border/60 pt-3">
												<p className="font-ui text-xs text-muted-foreground">
													Possible duplicates to compare
												</p>
												{data.maintenance.reviews.map((review, index) => (
													<div
														key={index}
														className="rounded-lg border border-border/60 bg-background/70 p-3"
													>
														<p className="font-prose text-xs leading-relaxed text-muted-foreground">
															{review.reason}
														</p>
														<div className="mt-2 flex flex-wrap gap-2">
															{review.pageIds.map((pid) => {
																const found = data.pages.find((p) => p.id === pid);
																return found ? (
																	<Link
																		key={pid}
																		href={`/notes?note=${encodeURIComponent(pid)}`}
																		className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-card px-2.5 py-1 font-prose text-xs font-medium text-foreground transition-colors hover:bg-accent"
																	>
																		{found.title}
																		<ArrowUpRightIcon className="size-3 text-muted-foreground" />
																	</Link>
																) : (
																	<span
																		key={pid}
																		className="rounded-md bg-muted px-2 py-1 font-ui text-xs text-muted-foreground"
																	>
																		Archived note
																	</span>
																);
															})}
														</div>
													</div>
												))}
											</div>
										)}
									</section>
								)}

								{!data ? (
									<p className="py-12 text-center font-ui text-xs text-muted-foreground">Loading activity…</p>
								) : !data.snippets.length ? (
									<div className="py-16 text-center">
										<p className="font-prose text-sm text-muted-foreground">
											No organized snippets yet.
										</p>
										<div className="mt-4">
											<Button asChild size="sm" variant="outline">
												<Link href="/notes">Go to Notes</Link>
											</Button>
										</div>
									</div>
								) : (
									<>
										{groupedSnippets.inProgress.length > 0 && (
											<SnippetGroup
												title="In progress"
												snippets={groupedSnippets.inProgress}
												pages={data.pages}
												busy={busy}
												onRetry={(id) => void act({ action: "retry", id })}
											/>
										)}
										{groupedSnippets.needsAttention.length > 0 && (
											<SnippetGroup
												title="Needs attention"
												snippets={groupedSnippets.needsAttention}
												pages={data.pages}
												busy={busy}
												onRetry={(id) => void act({ action: "retry", id })}
											/>
										)}
										{groupedSnippets.completed.length > 0 && (
											<SnippetGroup
												title="Completed"
												snippets={groupedSnippets.completed}
												pages={data.pages}
												busy={busy}
												onRetry={(id) => void act({ action: "retry", id })}
											/>
										)}
									</>
								)}
							</div>
						) : (
							<div className="space-y-4">
								{data && data.history.length > 0 && (
									<div className="flex flex-wrap items-center justify-between gap-2">
										<span className="font-ui text-xs text-muted-foreground">
											{filteredHistory.length} {filteredHistory.length === 1 ? "revision" : "revisions"}
										</span>
										<ThinSelect
											ariaLabel="Filter history by note"
											value={historyNoteFilter}
											options={historyNoteOptions}
											onChange={setHistoryNoteFilter}
											className="max-w-64"
										/>
									</div>
								)}

								{!data ? (
									<p className="py-12 text-center font-ui text-xs text-muted-foreground">Loading history…</p>
								) : filteredHistory.length === 0 ? (
									<p className="py-16 text-center font-prose text-sm text-muted-foreground">
										No revisions recorded yet.
									</p>
								) : (
									<div className="space-y-2.5">
										{filteredHistory.map((entry) => {
											const title = entry.after?.title ?? entry.before?.title ?? "Untitled note";
											const kind =
												entry.before === null
													? { label: "Created", color: "var(--lh-success)" }
													: entry.after === null
														? { label: "Deleted", color: "var(--lh-error)" }
														: { label: "Edited", color: undefined };
											const metaNotes: string[] = [];
											if (entry.before && entry.after) {
												if (entry.before.title !== entry.after.title) {
													metaNotes.push(`Title: “${entry.before.title}” → “${entry.after.title}”`);
												}
												if (JSON.stringify(entry.before.concepts) !== JSON.stringify(entry.after.concepts)) {
													metaNotes.push("Concepts updated");
												}
												if (Boolean(entry.before.blocks?.length) !== Boolean(entry.after.blocks?.length)) {
													metaNotes.push(entry.after.blocks?.length ? "Interactive blocks added" : "Converted to plain Markdown");
												}
											}
											return (
												<Disclosure
													key={entry.id}
													variant="subtle"
													title={
														<span className="flex items-center gap-2 truncate">
															<StatusBadge text={kind.label} color={kind.color} />
															<span className="truncate font-prose text-sm font-medium text-foreground">
																{title}
															</span>
															<span className="truncate font-ui text-xs text-muted-foreground">
																· {entry.reason}
															</span>
														</span>
													}
													meta={new Date(entry.createdAt).toLocaleString()}
												>
													<div className="space-y-3">
														{metaNotes.length > 0 && (
															<p className="font-ui text-xs text-muted-foreground">
																{metaNotes.join(" · ")}
															</p>
														)}
														<LineDiff
															before={entry.before?.body ?? ""}
															after={entry.after?.body ?? ""}
															beforeLabel={entry.before ? `Before (rev ${entry.before.revision})` : "Not yet created"}
															afterLabel={entry.after ? `After (rev ${entry.after.revision})` : "Deleted"}
														/>
														<div className="flex flex-wrap items-center justify-between gap-2">
															{entry.after && (
																<Link
																	href={`/notes?note=${encodeURIComponent(entry.pageId)}`}
																	className="inline-flex items-center gap-1 font-ui text-xs text-muted-foreground hover:text-foreground"
																>
																	Open note
																	<ArrowUpRightIcon className="size-3" />
																</Link>
															)}
															<Button
																type="button"
																size="xs"
																variant="outline"
																disabled={busy}
																onClick={() => setRestoreTarget(entry)}
																className="ml-auto"
															>
																<RotateCcwIcon className="size-3" />
																Restore before this change
															</Button>
														</div>
													</div>
												</Disclosure>
											);
										})}
									</div>
								)}
							</div>
						)}
					</div>
				</div>
			) : view === "graph" ? (
				/* FORCE-DIRECTED GRAPH VIEW */
				<div className="flex min-h-0 flex-1 flex-col">
					<NotesGraph
						graph={graph}
						pages={data?.pages}
						selectedNoteId={selected}
						onSelect={openPage}
					/>
				</div>
			) : (
				/* NOTES LIBRARY + READING/AUTHORING WORKSPACE */
				<div className="flex min-h-0 flex-1">
					{/* Sidebar */}
					<aside
						aria-label="Notes library"
						className={cn(
							"w-full shrink-0 flex-col border-r border-border md:flex md:w-72 lg:w-80",
							activePage && !mobileListOpen ? "hidden" : "flex",
						)}
					>
						{/* Search + Sort */}
						<div className="space-y-2 border-b border-border/60 p-3">
							<div className="flex items-center gap-1.5">
								<div className="relative min-w-0 flex-1">
									<SearchIcon
										aria-hidden="true"
										className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground"
									/>
									<input
										ref={searchInputRef}
										type="search"
										aria-label="Search notes"
										placeholder="Search notes… (/)"
										title="Search notes (/)"
										value={query}
										onChange={(event) => changeQuery(event.target.value)}
										className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-7 font-ui text-xs text-foreground placeholder:text-muted-foreground/70"
									/>
									{query && (
										<button
											type="button"
											aria-label="Clear search"
											onClick={() => changeQuery("")}
											className="absolute right-1.5 top-1.5 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
										>
											<XIcon className="size-3" />
										</button>
									)}
								</div>
								<ThinSelect
									ariaLabel="Sort notes"
									value={sortBy}
									options={[
										{ value: "updated", label: "Updated" },
										{ value: "title", label: "Title" },
										{ value: "concepts", label: "Concepts" },
									]}
									onChange={setSortBy}
									className="h-8 shrink-0"
								/>
							</div>

							{/* Compact filter row + bulk toggle */}
							<div className="flex flex-wrap items-center gap-1">
								{(
									[
										["all", "All", filterCounts.all],
										["pinned", "Pinned", filterCounts.pinned],
										["interactive", "Interactive", filterCounts.interactive],
										["conflicts", "Conflicts", filterCounts.conflicts],
									] as const
								).map(([key, label, count]) => {
									if (key !== "all" && count === 0 && filter !== key) return null;
									const active = filter === key;
									return (
										<button
											key={key}
											type="button"
											aria-pressed={active}
											onClick={() => setFilter(key)}
											className={cn(
												"inline-flex items-center gap-1 rounded-md px-2 py-1 font-ui text-[11px] transition-colors",
												active
													? "bg-accent text-foreground"
													: "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
											)}
										>
											<span>{label}</span>
											{count > 0 && (
												<span className="text-[10px] text-muted-foreground tabular-nums">{count}</span>
											)}
										</button>
									);
								})}

								{(data?.pages.length ?? 0) > 0 && (
									<button
										type="button"
										aria-pressed={bulkMode}
										onClick={() => {
											setBulkMode((prev) => !prev);
											setBulkIds(new Set());
										}}
										className={cn(
											"ml-auto rounded-md px-2 py-1 font-ui text-[11px] transition-colors",
											bulkMode
												? "bg-accent text-foreground"
												: "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
										)}
									>
										{bulkMode ? "Done" : "Select"}
									</button>
								)}
							</div>

							{/* Active concept/tag filters */}
							{(conceptFilter || tagFilter) && (
								<div className="flex flex-wrap items-center gap-1 pt-0.5">
									{conceptFilter && (
										<span className="inline-flex items-center gap-1 rounded-sm bg-accent px-2 py-0.5 font-ui text-[11px] text-foreground">
											<span>Concept: {conceptFilter}</span>
											<button
												type="button"
												aria-label="Clear concept filter"
												onClick={() => setConceptFilter(null)}
												className="text-muted-foreground hover:text-foreground"
											>
												<XIcon className="size-3" />
											</button>
										</span>
									)}
									{tagFilter && (
										<span className="inline-flex items-center gap-1 rounded-sm bg-accent px-2 py-0.5 font-ui text-[11px] text-foreground">
											<span>#{tagFilter}</span>
											<button
												type="button"
												aria-label="Clear tag filter"
												onClick={() => setTagFilter(null)}
												className="text-muted-foreground hover:text-foreground"
											>
												<XIcon className="size-3" />
											</button>
										</span>
									)}
								</div>
							)}

							{/* Bulk selection actions */}
							{bulkMode && (
								<div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-card px-2.5 py-1.5 font-ui text-xs">
									<span className="text-muted-foreground tabular-nums">{bulkIds.size} selected</span>
									<div className="flex items-center gap-1">
										<Button
											type="button"
											size="xs"
											variant="ghost"
											disabled={busy || bulkIds.size === 0}
											onClick={() => void handleBulkPin(true)}
										>
											Pin
										</Button>
										<Button
											type="button"
											size="xs"
											variant="ghost"
											disabled={busy || bulkIds.size === 0}
											onClick={() => setBulkDeleteOpen(true)}
											className="text-error hover:text-error"
										>
											Delete
										</Button>
									</div>
								</div>
							)}
						</div>

						{/* Note list */}
						<div className="min-h-0 flex-1 overflow-y-auto p-2">
							{!data ? (
								<p className="px-3 py-6 font-ui text-xs text-muted-foreground">Loading notes…</p>
							) : data.pages.length === 0 ? (
								<div className="px-3 py-8 text-center">
									<p className="font-prose text-sm text-muted-foreground">No notes yet.</p>
									<div className="mt-4 flex flex-wrap justify-center gap-2">
										<Button type="button" size="xs" variant="outline" onClick={() => setCreateOpen(true)}>
											New note
										</Button>
										<Button type="button" size="xs" onClick={() => setOrganizeOpen(true)}>
											Organize snippet
										</Button>
									</div>
								</div>
							) : visibleEntries.length === 0 ? (
								<div className="px-3 py-8 text-center">
									<p className="font-prose text-sm text-muted-foreground">No notes match these filters.</p>
									<Button type="button" size="xs" variant="outline" className="mt-3" onClick={clearAllFilters}>
										Clear filters
									</Button>
								</div>
							) : (
								<div className="space-y-0.5">
									{visibleEntries.map(({ page: item, matchReason }) => {
										const isSelected = activePage?.id === item.id;
										const isChecked = bulkIds.has(item.id);
										const hasUnsaved = Boolean(drafts[item.id] && isDraftDirty(item, drafts[item.id]));
										return (
											<div key={item.id} className="flex items-start gap-1">
												{bulkMode && (
													<button
														type="button"
														aria-label={`Select ${item.title}`}
														aria-pressed={isChecked}
														onClick={() => toggleBulkId(item.id)}
														className="mt-2.5 shrink-0 rounded p-1 text-muted-foreground hover:text-foreground"
													>
														{isChecked ? (
															<CheckSquareIcon className="size-4 text-foreground" />
														) : (
															<SquareIcon className="size-4" />
														)}
													</button>
												)}
												<button
													type="button"
													aria-current={isSelected ? "true" : undefined}
													onClick={() => (bulkMode ? toggleBulkId(item.id) : openPage(item.id))}
													className={cn(
														"min-w-0 flex-1 rounded-lg px-3 py-2.5 text-left transition-colors",
														isSelected ? "bg-accent text-foreground" : "hover:bg-accent/50",
													)}
												>
													<div className="flex items-start justify-between gap-2">
														<span className="min-w-0 flex-1 truncate font-prose text-sm font-medium text-foreground">
															{item.title}
														</span>
														<span className="flex shrink-0 items-center gap-1 pt-0.5">
															{hasUnsaved && (
																<span
																	title="Unsaved draft"
																	className="size-1.5 rounded-full bg-warning"
																/>
															)}
															{item.pinned && (
																<PinIcon
																	aria-label="Pinned"
																	className="size-3 text-muted-foreground"
																/>
															)}
														</span>
													</div>
													<p className="mt-1 line-clamp-2 font-prose text-xs leading-relaxed text-muted-foreground">
														{plainNoteExcerpt(item.body, 120)}
													</p>
													<div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-ui text-[11px] text-muted-foreground/80">
														<span>{formatShortDate(item.updatedAt)}</span>
														{item.blocks?.length ? <span>· Interactive</span> : null}
														{item.conflicts.length > 0 && (
															<span className="text-warning">
																· {item.conflicts.length} {item.conflicts.length === 1 ? "conflict" : "conflicts"}
															</span>
														)}
														{matchReason && (
															<span className="ml-auto rounded-sm bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground">
																{matchReason}
															</span>
														)}
													</div>
												</button>
											</div>
										);
									})}
								</div>
							)}
						</div>
					</aside>

					{/* Reading / Authoring Pane */}
					<div
						className={cn(
							"min-w-0 flex-1 flex-col overflow-y-auto",
							activePage && !mobileListOpen ? "flex" : "hidden md:flex",
						)}
					>
						{activePage && data ? (
							<NoteDetail
								key={activePage.id}
								page={activePage}
								originals={data.originals}
								revision={data.revision}
								busy={busy}
								draft={drafts[activePage.id]}
								relatedNotes={relatedNotes}
								onDraftChange={(draft) => updateDraft(activePage.id, draft)}
								onBackToList={() => setMobileListOpen(true)}
								onOpenNote={openPage}
								onFilterConcept={(concept) => {
									setConceptFilter((prev) => (prev && noteIdentity(prev) === noteIdentity(concept) ? null : concept));
								}}
								onFilterTag={(tag) => {
									setTagFilter((prev) => (prev && noteIdentity(prev) === noteIdentity(tag) ? null : tag));
								}}
								onTogglePin={() =>
									act({
										action: "meta",
										id: activePage.id,
										revision: data.revision,
										pinned: !activePage.pinned,
									}).then(Boolean)
								}
								onPrepare={() =>
									act({ action: "prepare", id: activePage.id, revision: data.revision }).then(Boolean)
								}
								onReconcile={() => act({ action: "maintain" }).then(Boolean)}
								onResolve={(conflictId, optionId) =>
									act({
										action: "resolve",
										id: activePage.id,
										revision: data.revision,
										conflictId,
										optionId,
									}).then(Boolean)
								}
								onSave={async (nextContent, baseDraft) => {
									const result = await act({
										action: "edit",
										id: activePage.id,
										revision:
											baseDraft.pageRevision === activePage.revision
												? data.revision
												: baseDraft.libraryRevision,
										content: nextContent,
									});
									return Boolean(result);
								}}
								onDelete={async () => {
									const next = await act({
										action: "delete",
										id: activePage.id,
										revision: data.revision,
									});
									if (next) {
										updateDraft(activePage.id, null);
										const fallback = next.pages[0]?.id ?? null;
										setSelected(fallback);
										syncUrl({ note: fallback }, "replace");
									}
									return Boolean(next);
								}}
							/>
						) : (
							<div className="m-auto max-w-sm px-6 py-12 text-center">
								<BookOpenIcon aria-hidden="true" className="mx-auto mb-3 size-7 text-muted-foreground/40" />
								{!data ? (
									<p className="font-ui text-xs text-muted-foreground">Loading library…</p>
								) : data.pages.length === 0 ? (
									<div className="space-y-4">
										<p className="font-prose text-sm text-muted-foreground">
											Write a note directly, or paste material to organize into topic pages.
										</p>
										<div className="flex flex-wrap justify-center gap-2">
											<Button type="button" size="sm" variant="outline" onClick={() => setCreateOpen(true)}>
												<FilePlus2Icon className="size-3.5" />
												New note
											</Button>
											<Button type="button" size="sm" onClick={() => setOrganizeOpen(true)}>
												<SparklesIcon className="size-3.5" />
												Organize snippet
											</Button>
										</div>
									</div>
								) : (
									<div className="space-y-3">
										<p className="font-prose text-sm text-muted-foreground">
											Select a note from the sidebar to read or edit.
										</p>
										<div className="flex flex-col gap-1 pt-2 text-left">
											{data.pages.slice(0, 4).map((p) => (
												<button
													key={p.id}
													type="button"
													onClick={() => openPage(p.id)}
													className="flex items-center justify-between rounded-md px-3 py-2 font-prose text-sm text-foreground hover:bg-accent"
												>
													<span className="truncate">{p.title}</span>
													<ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
												</button>
											))}
										</div>
									</div>
								)}
							</div>
						)}
					</div>
				</div>
			)}

			{/* Local New Note Modal */}
			<NewNoteDialog
				open={createOpen}
				busy={busy}
				onClose={() => setCreateOpen(false)}
				onCreate={async (content) => {
					if (!data) return false;
					const previousIds = new Set(data.pages.map((p) => p.id));
					const next = await act({ action: "create", revision: data.revision, content });
					if (!next) return false;
					const created = next.pages.find((p) => !previousIds.has(p.id)) ?? next.pages[0];
					setCreateOpen(false);
					if (created) openPage(created.id);
					return true;
				}}
			/>

			{/* AI Organize Snippet Modal (keeps reading context + subtle toast) */}
			<OrganizeSnippetDialog
				open={organizeOpen}
				busy={busy}
				onClose={() => setOrganizeOpen(false)}
				onSubmit={async (snippetText) => {
					const next = await act({ action: "paste", text: snippetText });
					if (!next) return false;
					setOrganizeOpen(false);
					setToast({
						message: "Snippet queued for organization. You can keep reading while it runs.",
						href: "/notes/activity",
						linkLabel: "View activity",
					});
					return true;
				}}
			/>

			{/* Bulk Delete Confirmation */}
			<ConfirmDialog
				open={bulkDeleteOpen}
				title={`Delete ${bulkIds.size} ${bulkIds.size === 1 ? "note" : "notes"}?`}
				description="Each deleted note is recorded in History and can be recovered individually."
				confirmLabel={`Delete ${bulkIds.size}`}
				destructive
				busy={busy}
				onCancel={() => setBulkDeleteOpen(false)}
				onConfirm={() => void handleBulkDeleteConfirm()}
			/>

			{/* History Restore Confirmation */}
			<ConfirmDialog
				open={Boolean(restoreTarget)}
				title={
					restoreTarget?.before === null
						? "Delete this note by undoing its creation?"
						: restoreTarget?.after === null
							? "Recover deleted note?"
							: "Restore earlier revision?"
				}
				description={
					restoreTarget?.before === null ? (
						<span>
							Restoring the state before creation will remove{" "}
							<strong className="text-foreground">{restoreTarget.after?.title ?? "this note"}</strong> from your
							library. You can recover it again from History.
						</span>
					) : restoreTarget?.after === null ? (
						<span>
							This will restore{" "}
							<strong className="text-foreground">{restoreTarget.before?.title ?? "this note"}</strong> back into
							your library.
						</span>
					) : (
						<span>
							This will revert{" "}
							<strong className="text-foreground">
								{restoreTarget?.after?.title ?? restoreTarget?.before?.title ?? "this note"}
							</strong>{" "}
							to its state before <em>{restoreTarget?.reason}</em>. Your current revision stays in History.
						</span>
					)
				}
				confirmLabel={
					restoreTarget?.before === null
						? "Delete note"
						: restoreTarget?.after === null
							? "Recover note"
							: "Restore revision"
				}
				destructive={restoreTarget?.before === null}
				busy={busy}
				onCancel={() => setRestoreTarget(null)}
				onConfirm={async () => {
					if (!restoreTarget || !data) return;
					const next = await act({ action: "restore", historyId: restoreTarget.id, revision: data.revision });
					if (next) setRestoreTarget(null);
				}}
			/>
		</main>
	);
}

/* ─────────────────────────────────────────────────────────────────────────── */
/* Snippet Activity Group                                                      */
/* ─────────────────────────────────────────────────────────────────────────── */

function SnippetGroup({
	title,
	snippets,
	pages,
	busy,
	onRetry,
}: {
	title: string;
	snippets: NoteSnippet[];
	pages: NotePage[];
	busy: boolean;
	onRetry: (id: string) => void;
}) {
	return (
		<section className="space-y-2">
			<h2 className="font-ui text-xs uppercase tracking-wider text-muted-foreground">
				{title} · {snippets.length}
			</h2>
			<div className="space-y-2">
				{snippets.map((snippet) => {
					const results = snippet.status === "completed" ? pages.filter((p) => p.origins.includes(snippet.id)) : [];
					const badgeColor =
						snippet.status === "failed"
							? "var(--lh-error)"
							: snippet.status === "completed"
								? "var(--lh-success)"
								: snippet.status === "pending" || snippet.status === "processing"
									? "var(--lh-warning)"
									: undefined;
					const firstLine = snippet.text.trim().split(/\r?\n/)[0]?.slice(0, 96) ?? "Snippet";
					return (
						<div key={snippet.id} className="rounded-xl border border-border/70 bg-card/40 p-3.5">
							<div className="flex flex-wrap items-start justify-between gap-2">
								<div className="min-w-0 flex-1 space-y-1">
									<div className="flex flex-wrap items-center gap-2">
										<StatusBadge text={snippet.status} color={badgeColor} />
										<span className="truncate font-prose text-sm font-medium text-foreground">
											{firstLine}
										</span>
									</div>
									<p role="status" className="font-prose text-xs text-muted-foreground">
										{snippet.message}
									</p>
								</div>
								<div className="flex shrink-0 items-center gap-2">
									<span className="font-ui text-[11px] text-muted-foreground">
										{new Date(snippet.createdAt).toLocaleString()}
									</span>
									{snippet.status === "failed" && (
										<Button
											type="button"
											size="xs"
											variant="outline"
											disabled={busy}
											onClick={() => onRetry(snippet.id)}
										>
											Retry
										</Button>
									)}
								</div>
							</div>

							{results.length > 0 && (
								<div className="mt-2.5 flex flex-wrap gap-1.5">
									{results.map((page) => (
										<Link
											key={page.id}
											href={`/notes?note=${encodeURIComponent(page.id)}`}
											className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background px-2.5 py-1 font-prose text-xs font-medium text-foreground transition-colors hover:bg-accent"
										>
											{page.title}
											<ArrowUpRightIcon className="size-3 text-muted-foreground" />
										</Link>
									))}
								</div>
							)}

							<Disclosure title="Original snippet" variant="plain" className="mt-2">
								<pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-md border border-border/60 bg-background p-3 font-mono text-xs text-muted-foreground">
									{snippet.text}
								</pre>
							</Disclosure>
						</div>
					);
				})}
			</div>
		</section>
	);
}

/* ─────────────────────────────────────────────────────────────────────────── */
/* Note Detail (Editorial Reading + Block-Preserving & Markdown Authoring)     */
/* ─────────────────────────────────────────────────────────────────────────── */

function NoteDetail({
	page,
	originals,
	revision,
	busy,
	draft,
	relatedNotes,
	onDraftChange,
	onBackToList,
	onOpenNote,
	onFilterConcept,
	onFilterTag,
	onTogglePin,
	onPrepare,
	onReconcile,
	onResolve,
	onSave,
	onDelete,
}: {
	page: NotePage;
	originals: Record<string, NoteSnippet | null>;
	revision: number;
	busy: boolean;
	draft: NoteDraft | undefined;
	relatedNotes: Array<{ page: NotePage; shared: string[] }>;
	onDraftChange: (draft: NoteDraft | null) => void;
	onBackToList: () => void;
	onOpenNote: (id: string) => void;
	onFilterConcept: (concept: string) => void;
	onFilterTag: (tag: string) => void;
	onTogglePin: () => Promise<boolean>;
	onPrepare: () => Promise<boolean>;
	onReconcile: () => Promise<boolean>;
	onResolve: (conflictId: string, optionId: string) => Promise<boolean>;
	onSave: (content: NoteContent, draft: NoteDraft) => Promise<boolean>;
	onDelete: () => Promise<boolean>;
}) {
	const [recoveredDraft, setRecoveredDraft] = useState<NoteDraft | null>(null);
	const [deleteOpen, setDeleteOpen] = useState(false);
	const [discardOpen, setDiscardOpen] = useState(false);
	const [convertPlainOpen, setConvertPlainOpen] = useState(false);
	const [mdTab, setMdTab] = useState<"write" | "split" | "preview">("write");
	const [blockTab, setBlockTab] = useState<"edit" | "preview">("edit");
	const [newConcept, setNewConcept] = useState("");
	const [newTag, setNewTag] = useState("");
	const [saveError, setSaveError] = useState("");
	const textareaRef = useRef<HTMLTextAreaElement>(null);

	// Recover persisted localStorage draft on mount when not already editing.
	useEffect(() => {
		if (draft) {
			setRecoveredDraft(null);
			return;
		}
		const stored = readStoredDraft(page.id);
		if (stored && isDraftDirty(page, stored)) {
			setRecoveredDraft(stored);
		} else {
			setRecoveredDraft(null);
		}
	}, [page, draft]);

	const dirty = isDraftDirty(page, draft);
	const outline = useMemo(() => extractNoteOutline(page), [page]);

	const startEditing = () => {
		setSaveError("");
		setRecoveredDraft(null);
		onDraftChange({
			title: page.title,
			body: page.body,
			concepts: [...page.concepts],
			tags: [...(page.tags ?? [])],
			blocks: page.blocks?.length ? page.blocks.map((b) => ({ ...b })) : undefined,
			pageRevision: page.revision,
			libraryRevision: revision,
			savedAt: Date.now(),
		});
	};

	const buildContentFromDraft = useCallback(
		(currentDraft: NoteDraft): { content: NoteContent } | { error: string } => {
			const title = currentDraft.title.trim();
			if (!title) return { error: "Title cannot be empty." };
			const concepts = currentDraft.concepts.map((c) => c.trim()).filter(Boolean);
			if (!concepts.length) return { error: "Add at least one concept." };

			const validConceptSet = new Set(concepts.map(noteIdentity));
			const canonicalById = new Map<string, string>();
			for (const c of concepts) {
				const k = noteIdentity(c);
				if (!canonicalById.has(k)) canonicalById.set(k, c);
			}
			const preservedLinks = page.links
				.filter((l) => validConceptSet.has(noteIdentity(l.from)) && validConceptSet.has(noteIdentity(l.to)))
				.map((l) => ({
					from: canonicalById.get(noteIdentity(l.from))!,
					to: canonicalById.get(noteIdentity(l.to))!,
				}));

			const tags = normalizeNoteTags(currentDraft.tags);

			if (currentDraft.blocks) {
				const cleanedBlocks = sanitizeBlocksForSave(currentDraft.blocks);
				if (!cleanedBlocks) return { error: "Fill in all block fields (or remove empty blocks) before saving." };
				const syncedBody = blocksToMarkdown(cleanedBlocks);
				if (!syncedBody) return { error: "Note content cannot be empty." };
				return {
					content: {
						title,
						body: syncedBody,
						concepts: [...canonicalById.values()],
						links: preservedLinks,
						conflicts: page.conflicts,
						blocks: cleanedBlocks,
						...(page.pinned !== undefined ? { pinned: page.pinned } : {}),
						...(tags.length || page.tags !== undefined ? { tags } : {}),
					},
				};
			}

			const body = currentDraft.body.trim();
			if (!body) return { error: "Note body cannot be empty." };
			return {
				content: {
					title,
					body,
					concepts: [...canonicalById.values()],
					links: preservedLinks,
					conflicts: page.conflicts,
					...(page.pinned !== undefined ? { pinned: page.pinned } : {}),
					...(tags.length || page.tags !== undefined ? { tags } : {}),
				},
			};
		},
		[page.conflicts, page.links, page.pinned, page.tags],
	);

	const submitDraft = useCallback(async () => {
		if (!draft || busy) return;
		const built = buildContentFromDraft(draft);
		if ("error" in built) {
			setSaveError(built.error);
			return;
		}
		setSaveError("");
		const ok = await onSave(built.content, draft);
		if (ok) onDraftChange(null);
	}, [draft, busy, buildContentFromDraft, onSave, onDraftChange]);

	const handleCancelEdit = useCallback(() => {
		if (dirty) setDiscardOpen(true);
		else onDraftChange(null);
	}, [dirty, onDraftChange]);

	// Mod+S to save and Escape to cancel while editing.
	useEffect(() => {
		if (!draft) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
				event.preventDefault();
				void submitDraft();
				return;
			}
			if (event.key === "Escape") {
				if (discardOpen || deleteOpen || convertPlainOpen) return;
				if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
				event.preventDefault();
				handleCancelEdit();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [draft, submitDraft, handleCancelEdit, discardOpen, deleteOpen, convertPlainOpen]);

	const wrapMarkdownSelection = (prefix: string, suffix = "", placeholder = "text") => {
		if (!draft) return;
		const el = textareaRef.current;
		if (!el) {
			onDraftChange({ ...draft, body: `${draft.body}${prefix}${placeholder}${suffix}`, savedAt: Date.now() });
			return;
		}
		const start = el.selectionStart ?? draft.body.length;
		const end = el.selectionEnd ?? draft.body.length;
		const selectedText = draft.body.slice(start, end) || placeholder;
		const nextBody = `${draft.body.slice(0, start)}${prefix}${selectedText}${suffix}${draft.body.slice(end)}`;
		onDraftChange({ ...draft, body: nextBody, savedAt: Date.now() });
		requestAnimationFrame(() => {
			el.focus();
			el.setSelectionRange(start + prefix.length, start + prefix.length + selectedText.length);
		});
	};

	const scrollToHeading = (headingId: string) => {
		const target = document.getElementById(headingId);
		target?.scrollIntoView({ behavior: "smooth", block: "start" });
	};

	const addConcept = () => {
		if (!draft) return;
		const trimmed = newConcept.trim();
		if (!trimmed) return;
		if (!draft.concepts.some((c) => noteIdentity(c) === noteIdentity(trimmed))) {
			onDraftChange({ ...draft, concepts: [...draft.concepts, trimmed], savedAt: Date.now() });
		}
		setNewConcept("");
	};

	const addTag = () => {
		if (!draft) return;
		const trimmed = newTag.trim();
		if (!trimmed) return;
		onDraftChange({ ...draft, tags: normalizeNoteTags([...draft.tags, trimmed]), savedAt: Date.now() });
		setNewTag("");
	};

	const updateBlock = (index: number, nextBlock: NoteBlock) => {
		if (!draft?.blocks) return;
		const next = draft.blocks.slice();
		next[index] = nextBlock;
		onDraftChange({ ...draft, blocks: next, body: blocksToMarkdown(next), savedAt: Date.now() });
	};

	const moveBlock = (index: number, delta: -1 | 1) => {
		if (!draft?.blocks) return;
		const target = index + delta;
		if (target < 0 || target >= draft.blocks.length) return;
		const next = draft.blocks.slice();
		const [item] = next.splice(index, 1);
		next.splice(target, 0, item!);
		onDraftChange({ ...draft, blocks: next, body: blocksToMarkdown(next), savedAt: Date.now() });
	};

	const removeBlock = (index: number) => {
		if (!draft?.blocks || draft.blocks.length <= 1) return;
		const next = draft.blocks.filter((_, i) => i !== index);
		onDraftChange({ ...draft, blocks: next, body: blocksToMarkdown(next), savedAt: Date.now() });
	};

	const appendBlock = (type: NoteBlock["type"]) => {
		if (!draft?.blocks) return;
		const next = [...draft.blocks, defaultBlockForType(type)];
		onDraftChange({ ...draft, blocks: next, body: blocksToMarkdown(next), savedAt: Date.now() });
	};

	return (
		<div className="mx-auto flex w-full max-w-5xl items-start gap-8 px-5 py-6 sm:px-8 sm:py-8">
			<article className="min-w-0 flex-1 max-w-3xl">
				<Button type="button" size="xs" variant="ghost" className="mb-4 -ml-2 md:hidden" onClick={onBackToList}>
					<ArrowLeftIcon className="size-3.5" />
					All notes
				</Button>

				{/* Recovered draft notice */}
				{!draft && recoveredDraft && (
					<div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/35 bg-card px-3.5 py-2.5 text-xs">
						<span className="font-prose text-foreground">
							Draft recovered from {new Date(recoveredDraft.savedAt).toLocaleTimeString()}.
						</span>
						<div className="flex items-center gap-1.5">
							<Button
								type="button"
								size="xs"
								variant="ghost"
								onClick={() => {
									writeStoredDraft(page.id, null);
									setRecoveredDraft(null);
								}}
							>
								Discard
							</Button>
							<Button
								type="button"
								size="xs"
								onClick={() => {
									onDraftChange(recoveredDraft);
									setRecoveredDraft(null);
								}}
							>
								Resume draft
							</Button>
						</div>
					</div>
				)}

				{/* Editorial Header (in-place title edit when drafting — no duplicate heading) */}
				<header className="mb-6 space-y-3 border-b border-border/60 pb-5">
					<div className="flex flex-wrap items-start gap-3">
						{draft ? (
							<input
								aria-label="Note title"
								value={draft.title}
								maxLength={200}
								readOnly={busy}
								onChange={(event) => onDraftChange({ ...draft, title: event.target.value, savedAt: Date.now() })}
								className="min-w-0 flex-1 border-b border-border bg-transparent pb-1 font-title text-2xl tracking-tight text-foreground placeholder:text-muted-foreground/50 focus:border-foreground sm:text-3xl"
								placeholder="Note title"
							/>
						) : (
							<h2 className="min-w-0 flex-1 break-words font-title text-2xl tracking-tight text-foreground sm:text-3xl">
								{page.title}
							</h2>
						)}

						<div className="flex shrink-0 flex-wrap items-center gap-1">
							{draft ? (
								<>
									{dirty && (
										<span className="mr-1 rounded-sm bg-warning/15 px-2 py-0.5 font-ui text-[11px] text-warning">
											Unsaved
										</span>
									)}
									<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={handleCancelEdit}>
										Cancel
									</Button>
									<Button type="button" size="sm" disabled={busy} onClick={() => void submitDraft()}>
										{busy ? "Saving…" : "Save"}
									</Button>
								</>
							) : (
								<>
									<Button
										type="button"
										size="icon-sm"
										variant="ghost"
										disabled={busy}
										aria-label={page.pinned ? "Unpin note" : "Pin note"}
										aria-pressed={Boolean(page.pinned)}
										title={page.pinned ? "Unpin note (P)" : "Pin note (P)"}
										onClick={() => void onTogglePin()}
										className={page.pinned ? "text-foreground" : "text-muted-foreground hover:text-foreground"}
									>
										<PinIcon className="size-3.5" />
									</Button>
									<Button
										type="button"
										size="sm"
										variant="ghost"
										disabled={busy}
										title="Edit note (E)"
										onClick={startEditing}
									>
										<PencilIcon className="size-3.5" aria-hidden="true" />
										Edit
									</Button>
									{!page.blocks?.length && (
										<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void onPrepare()}>
											<SparklesIcon className="size-3.5" />
											Make interactive
										</Button>
									)}
									<Button asChild size="sm" variant="ghost" className="text-muted-foreground hover:text-foreground">
										<Link
											href={`/notes/activity?tab=history&note=${encodeURIComponent(page.id)}`}
											title="Note history (H)"
										>
											<HistoryIcon className="size-3.5" aria-hidden="true" />
											History
										</Link>
									</Button>
									<Button
										type="button"
										size="icon-sm"
										variant="ghost"
										disabled={busy}
										aria-label="Delete note"
										title="Delete note"
										onClick={() => setDeleteOpen(true)}
										className="text-muted-foreground hover:text-error"
									>
										<Trash2Icon className="size-3.5" />
									</Button>
								</>
							)}
						</div>
					</div>

					{/* Quiet metadata strip & chips */}
					{!draft && (
						<div className="flex flex-wrap items-center gap-x-3 gap-y-2 font-ui text-xs text-muted-foreground">
							<span>Updated {new Date(page.updatedAt).toLocaleDateString()}</span>
							<span>· Rev {page.revision}</span>
							{page.blocks?.length ? <span>· Interactive</span> : null}
							{page.concepts.length > 0 && (
								<div className="flex flex-wrap items-center gap-1.5">
									{page.concepts.map((concept) => (
										<button
											key={concept}
											type="button"
											onClick={() => onFilterConcept(concept)}
											className="rounded-sm bg-card px-2 py-0.5 text-[11px] text-foreground/85 transition-colors hover:bg-accent hover:text-foreground"
										>
											{concept}
										</button>
									))}
								</div>
							)}
							{(page.tags?.length ?? 0) > 0 && (
								<div className="flex flex-wrap items-center gap-1">
									{page.tags!.map((tag) => (
										<button
											key={tag}
											type="button"
											onClick={() => onFilterTag(tag)}
											className="inline-flex items-center gap-1 rounded-sm border border-border/60 px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-border hover:text-foreground"
										>
											<TagIcon className="size-2.5" />
											{tag}
										</button>
									))}
								</div>
							)}
						</div>
					)}
				</header>

				{/* Unresolved conflicts */}
				{page.conflicts.length > 0 && (
					<div className="mb-6 space-y-3">
						{page.conflicts.map((conflict, index) =>
							typeof conflict === "string" ? (
								<div
									key={index}
									className="rounded-xl border border-warning/35 bg-card/60 p-4 text-sm"
								>
									<p className="font-prose text-foreground">{conflict}</p>
									<Button
										type="button"
										className="mt-3"
										size="sm"
										variant="outline"
										disabled={busy}
										onClick={() => void onPrepare()}
									>
										{busy ? "Preparing choices…" : "Prepare conflict choices"}
									</Button>
								</div>
							) : (
								<NoteConflictChoice
									key={conflict.id + JSON.stringify(conflict)}
									conflict={conflict}
									busy={busy}
									onAccept={(optionId) => onResolve(conflict.id, optionId)}
								/>
							),
						)}
					</div>
				)}

				{/* Mobile/Tablet collapsible outline */}
				{!draft && outline.length >= 2 && (
					<div className="mb-5 xl:hidden">
						<Disclosure
							title="Contents"
							meta={`${outline.length} sections`}
							variant="plain"
						>
							<nav aria-label="Note contents" className="space-y-1">
								{outline.map((item) => (
									<button
										key={item.id}
										type="button"
										onClick={() => scrollToHeading(item.id)}
										className={cn(
											"block w-full truncate rounded px-2 py-1 text-left font-prose text-xs text-muted-foreground hover:bg-accent/50 hover:text-foreground",
											item.level === 3 && "pl-5",
										)}
									>
										{item.text}
									</button>
								))}
							</nav>
						</Disclosure>
					</div>
				)}

				{/* EDIT MODE vs READING MODE */}
				{draft ? (
					<div className="space-y-5">
						{saveError && (
							<p role="alert" className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">
								{saveError}
							</p>
						)}

						{/* Inline concepts & tags editor */}
						<div className="grid gap-3 rounded-xl border border-border/70 bg-card/40 p-3.5 sm:grid-cols-2">
							<div className="space-y-2">
								<div className="flex items-center justify-between gap-2">
									<span className="font-ui text-xs text-muted-foreground">Concepts</span>
									<Button
										type="button"
										size="xs"
										variant="ghost"
										disabled={busy}
										onClick={() => void onReconcile()}
										className="h-5 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
									>
										<RefreshCwIcon className="size-3" />
										Reconcile library
									</Button>
								</div>
								<div className="flex flex-wrap gap-1">
									{draft.concepts.map((concept) => (
										<span
											key={concept}
											className="inline-flex items-center gap-1 rounded-sm bg-accent px-2 py-0.5 font-ui text-xs text-foreground"
										>
											{concept}
											{draft.concepts.length > 1 && (
												<button
													type="button"
													aria-label={`Remove concept ${concept}`}
													onClick={() =>
														onDraftChange({
															...draft,
															concepts: draft.concepts.filter((c) => c !== concept),
															savedAt: Date.now(),
														})
													}
													className="text-muted-foreground hover:text-foreground"
												>
													<XIcon className="size-3" />
												</button>
											)}
										</span>
									))}
								</div>
								<div className="flex gap-1.5">
									<input
										type="text"
										aria-label="Add concept"
										placeholder="Add concept…"
										value={newConcept}
										onChange={(e) => setNewConcept(e.target.value)}
										onKeyDown={(e) => {
											if (e.key === "Enter") {
												e.preventDefault();
												addConcept();
											}
										}}
										className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 font-ui text-xs text-foreground"
									/>
									<Button type="button" size="xs" variant="outline" onClick={addConcept}>
										Add
									</Button>
								</div>
							</div>

							<div className="space-y-2">
								<span className="block font-ui text-xs text-muted-foreground">Tags</span>
								<div className="flex flex-wrap gap-1">
									{draft.tags.map((tag) => (
										<span
											key={tag}
											className="inline-flex items-center gap-1 rounded-sm border border-border/70 bg-background px-2 py-0.5 font-ui text-xs text-foreground"
										>
											#{tag}
											<button
												type="button"
												aria-label={`Remove tag ${tag}`}
												onClick={() =>
													onDraftChange({
														...draft,
														tags: draft.tags.filter((t) => t !== tag),
														savedAt: Date.now(),
													})
												}
												className="text-muted-foreground hover:text-foreground"
											>
												<XIcon className="size-3" />
											</button>
										</span>
									))}
								</div>
								<div className="flex gap-1.5">
									<input
										type="text"
										aria-label="Add tag"
										placeholder="Add tag…"
										value={newTag}
										onChange={(e) => setNewTag(e.target.value)}
										onKeyDown={(e) => {
											if (e.key === "Enter") {
												e.preventDefault();
												addTag();
											}
										}}
										className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 font-ui text-xs text-foreground"
									/>
									<Button type="button" size="xs" variant="outline" onClick={addTag}>
										Add
									</Button>
								</div>
							</div>
						</div>

						{draft.blocks ? (
							/* BLOCK-PRESERVING EDITOR */
							<div className="space-y-4">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<SegmentedTabs
										label="Interactive editor view"
										size="xs"
										value={blockTab}
										onChange={setBlockTab}
										options={[
											{ value: "edit", label: "Edit blocks" },
											{ value: "preview", label: "Preview" },
										]}
									/>
									<Button
										type="button"
										size="xs"
										variant="ghost"
										onClick={() => setConvertPlainOpen(true)}
										className="text-muted-foreground hover:text-foreground"
									>
										Convert to plain Markdown
									</Button>
								</div>

								{blockTab === "preview" ? (
									<div className="rounded-xl border border-border/60 bg-card/30 p-5">
										<NoteBlocks blocks={draft.blocks} body={blocksToMarkdown(draft.blocks)} />
									</div>
								) : (
									<div className="space-y-3">
										{draft.blocks.map((block, index) => (
											<div
												key={index}
												className="rounded-xl border border-border/70 bg-card/40 p-3.5"
											>
												<div className="mb-2.5 flex items-center justify-between gap-2">
													<span className="font-ui text-xs text-muted-foreground">
														{blockTypeLabel(block.type)}
													</span>
													<div className="flex items-center gap-0.5">
														<Button
															type="button"
															size="icon-xs"
															variant="ghost"
															aria-label="Move block up"
															disabled={index === 0}
															onClick={() => moveBlock(index, -1)}
														>
															<ArrowUpIcon className="size-3" />
														</Button>
														<Button
															type="button"
															size="icon-xs"
															variant="ghost"
															aria-label="Move block down"
															disabled={index === draft.blocks!.length - 1}
															onClick={() => moveBlock(index, 1)}
														>
															<ArrowDownIcon className="size-3" />
														</Button>
														<Button
															type="button"
															size="icon-xs"
															variant="ghost"
															aria-label="Remove block"
															disabled={draft.blocks!.length <= 1}
															onClick={() => removeBlock(index)}
															className="text-muted-foreground hover:text-error"
														>
															<Trash2Icon className="size-3" />
														</Button>
													</div>
												</div>

												{block.type === "heading" && (
													<div className="flex items-center gap-2">
														<ThinSelect
															ariaLabel="Heading level"
															value={block.level}
															options={[
																{ value: "2", label: "H2" },
																{ value: "3", label: "H3" },
															]}
															onChange={(level) => updateBlock(index, { ...block, level })}
															className="w-16 shrink-0"
														/>
														<input
															type="text"
															aria-label="Heading text"
															value={block.text}
															onChange={(e) => updateBlock(index, { ...block, text: e.target.value })}
															className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 font-prose text-sm font-medium text-foreground"
														/>
													</div>
												)}

												{block.type === "prose" && (
													<textarea
														aria-label="Prose markdown"
														value={block.text}
														onChange={(e) => updateBlock(index, { ...block, text: e.target.value })}
														rows={Math.min(12, Math.max(3, block.text.split("\n").length + 1))}
														className="w-full resize-y rounded-md border border-border bg-background p-2.5 font-mono text-[13px] leading-relaxed text-foreground"
													/>
												)}

												{block.type === "code" && (
													<div className="space-y-2">
														<input
															type="text"
															aria-label="Code language"
															placeholder="Language (e.g. ts, python, sql)"
															value={block.language}
															onChange={(e) => updateBlock(index, { ...block, language: e.target.value })}
															className="h-7 w-44 rounded-md border border-border bg-background px-2 font-ui text-xs text-foreground"
														/>
														<textarea
															aria-label="Code source"
															value={block.code}
															spellCheck={false}
															onChange={(e) => updateBlock(index, { ...block, code: e.target.value })}
															rows={Math.min(16, Math.max(4, block.code.split("\n").length + 1))}
															className="w-full resize-y rounded-md border border-border bg-background p-2.5 font-mono text-[13px] leading-relaxed text-foreground"
														/>
													</div>
												)}

												{block.type === "callout" && (
													<div className="space-y-2">
														<input
															type="text"
															aria-label="Callout title"
															placeholder="Callout title (optional)"
															value={block.title}
															onChange={(e) => updateBlock(index, { ...block, title: e.target.value })}
															className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-ui text-xs text-foreground"
														/>
														<textarea
															aria-label="Callout text"
															value={block.text}
															onChange={(e) => updateBlock(index, { ...block, text: e.target.value })}
															rows={3}
															className="w-full resize-y rounded-md border border-border bg-background p-2.5 font-mono text-[13px] leading-relaxed text-foreground"
														/>
													</div>
												)}

												{block.type === "disclosure" && (
													<div className="space-y-2">
														<input
															type="text"
															aria-label="Disclosure summary"
															placeholder="Disclosure heading"
															value={block.title}
															onChange={(e) => updateBlock(index, { ...block, title: e.target.value })}
															className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-ui text-xs text-foreground"
														/>
														<textarea
															aria-label="Disclosure content"
															value={block.text}
															onChange={(e) => updateBlock(index, { ...block, text: e.target.value })}
															rows={3}
															className="w-full resize-y rounded-md border border-border bg-background p-2.5 font-mono text-[13px] leading-relaxed text-foreground"
														/>
													</div>
												)}

												{block.type === "question" && (
													<div className="space-y-2">
														<textarea
															aria-label="Question"
															placeholder="Question"
															value={block.question}
															onChange={(e) => updateBlock(index, { ...block, question: e.target.value })}
															rows={2}
															className="w-full resize-y rounded-md border border-border bg-background p-2.5 font-mono text-[13px] leading-relaxed text-foreground"
														/>
														<textarea
															aria-label="Answer"
															placeholder="Answer"
															value={block.answer}
															onChange={(e) => updateBlock(index, { ...block, answer: e.target.value })}
															rows={3}
															className="w-full resize-y rounded-md border border-border bg-background p-2.5 font-mono text-[13px] leading-relaxed text-foreground"
														/>
													</div>
												)}
											</div>
										))}

										{/* Add block toolbar */}
										<div className="flex flex-wrap items-center gap-1.5 pt-1">
											<span className="mr-1 font-ui text-xs text-muted-foreground">Add block:</span>
											{(["heading", "prose", "code", "callout", "disclosure", "question"] as const).map((type) => (
												<Button
													key={type}
													type="button"
													size="xs"
													variant="outline"
													onClick={() => appendBlock(type)}
												>
													<PlusIcon className="size-3" />
													{blockTypeLabel(type)}
												</Button>
											))}
										</div>
									</div>
								)}
							</div>
						) : (
							/* MARKDOWN EDITOR (Write | Split | Preview + formatting bar) */
							<div className="space-y-2.5">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="flex flex-wrap items-center gap-1" aria-label="Markdown formatting">
										<Button type="button" size="xs" variant="ghost" onClick={() => wrapMarkdownSelection("## ", "", "Heading")}>
											H2
										</Button>
										<Button type="button" size="xs" variant="ghost" onClick={() => wrapMarkdownSelection("### ", "", "Subheading")}>
											H3
										</Button>
										<Button type="button" size="xs" variant="ghost" onClick={() => wrapMarkdownSelection("**", "**", "bold")}>
											Bold
										</Button>
										<Button type="button" size="xs" variant="ghost" onClick={() => wrapMarkdownSelection("*", "*", "italic")}>
											Italic
										</Button>
										<Button type="button" size="xs" variant="ghost" onClick={() => wrapMarkdownSelection("`", "`", "code")}>
											<CodeIcon className="size-3" />
											Code
										</Button>
										<Button type="button" size="xs" variant="ghost" onClick={() => wrapMarkdownSelection("```\n", "\n```", "code")}>
											Fence
										</Button>
										<Button type="button" size="xs" variant="ghost" onClick={() => wrapMarkdownSelection("[", "](https://)", "link")}>
											Link
										</Button>
									</div>
									<SegmentedTabs
										label="Editor layout"
										size="xs"
										value={mdTab}
										onChange={setMdTab}
										options={[
											{ value: "write", label: "Write" },
											{ value: "split", label: "Split" },
											{ value: "preview", label: "Preview" },
										]}
									/>
								</div>

								<div className={cn("grid gap-4", mdTab === "split" && "lg:grid-cols-2")}>
									{mdTab !== "preview" && (
										<textarea
											ref={textareaRef}
											aria-label="Note body"
											value={draft.body}
											maxLength={80_000}
											readOnly={busy}
											onChange={(event) =>
												onDraftChange({ ...draft, body: event.target.value, savedAt: Date.now() })
											}
											className="min-h-80 w-full resize-y rounded-xl border border-border bg-background p-4 font-mono text-[13px] leading-relaxed text-foreground"
										/>
									)}
									{mdTab !== "write" && (
										<div className="min-h-80 rounded-xl border border-border/60 bg-card/30 p-4">
											<div className="lh-prose">
												<HostMarkdown text={draft.body || "*Nothing to preview yet.*"} />
											</div>
										</div>
									)}
								</div>
							</div>
						)}

						<div className="flex items-center justify-between gap-3 border-t border-border/60 pt-3 font-ui text-xs text-muted-foreground">
							<span>Press ⌘S / Ctrl+S to save</span>
							<div className="flex items-center gap-2">
								<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={handleCancelEdit}>
									Cancel
								</Button>
								<Button type="button" size="sm" disabled={busy} onClick={() => void submitDraft()}>
									{busy ? "Saving…" : "Save changes"}
								</Button>
							</div>
						</div>
					</div>
				) : (
					<NoteBlocks blocks={page.blocks} body={page.body} />
				)}

				{/* Related notes */}
				{!draft && relatedNotes.length > 0 && (
					<section className="mt-10 border-t border-border/60 pt-6">
						<h3 className="mb-3 flex items-center gap-1.5 font-ui text-xs uppercase tracking-wider text-muted-foreground">
							<NetworkIcon className="size-3.5" />
							Related notes
						</h3>
						<div className="grid gap-2 sm:grid-cols-2">
							{relatedNotes.map(({ page: related, shared }) => (
								<button
									key={related.id}
									type="button"
									onClick={() => onOpenNote(related.id)}
									className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-card/40 p-3 text-left transition-colors hover:border-border hover:bg-accent/50"
								>
									<span className="flex items-center justify-between gap-2 font-prose text-sm font-medium text-foreground">
										<span className="truncate">{related.title}</span>
										<ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
									</span>
									<span className="truncate font-ui text-[11px] text-muted-foreground">
										{shared.join(" · ")}
									</span>
								</button>
							))}
						</div>
					</section>
				)}

				{/* Provenance & original snippets (custom Disclosure, no raw <details>) */}
				{!draft && (
					<section className="mt-8 border-t border-border/60 pt-3">
						<Disclosure
							title="Provenance"
							meta={`${page.origins.length} ${page.origins.length === 1 ? "origin" : "origins"} · rev ${page.revision}`}
							variant="plain"
						>
							<div className="space-y-3 pt-1">
								{page.origins.length === 0 ? (
									<p className="font-prose text-xs text-muted-foreground">
										Created locally without an imported snippet.
									</p>
								) : (
									page.origins.map((originId) => {
										const snippet = originals[originId];
										return (
											<Disclosure
												key={originId}
												title={
													snippet?.createdAt
														? `Original snippet · ${new Date(snippet.createdAt).toLocaleString()}`
														: `Original snippet · ${originId}`
												}
												variant="subtle"
											>
												<pre className="max-h-60 overflow-auto whitespace-pre-wrap font-mono text-xs text-muted-foreground">
													{snippet?.text ?? "Original snippet unavailable"}
												</pre>
											</Disclosure>
										);
									})
								)}
							</div>
						</Disclosure>
					</section>
				)}
			</article>

			{/* Sticky desktop Contents outline rail for long notes */}
			{!draft && outline.length >= 2 && (
				<aside
					aria-label="On this note"
					className="sticky top-6 hidden w-52 shrink-0 border-l border-border/60 pl-4 xl:block"
				>
					<p className="mb-2 flex items-center gap-1.5 font-ui text-[11px] uppercase tracking-wider text-muted-foreground">
						<ListTreeIcon className="size-3" />
						Contents
					</p>
					<nav className="space-y-1">
						{outline.map((item) => (
							<button
								key={item.id}
								type="button"
								onClick={() => scrollToHeading(item.id)}
								className={cn(
									"block w-full truncate rounded px-1.5 py-1 text-left font-prose text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground",
									item.level === 3 && "pl-4",
								)}
							>
								{item.text}
							</button>
						))}
					</nav>
				</aside>
			)}

			{/* Confirm delete single note */}
			<ConfirmDialog
				open={deleteOpen}
				title={`Delete “${page.title}”?`}
				description="This note will be removed from your library. You can recover it at any time from Activity & History."
				confirmLabel="Delete note"
				destructive
				busy={busy}
				onCancel={() => setDeleteOpen(false)}
				onConfirm={async () => {
					const ok = await onDelete();
					if (ok) setDeleteOpen(false);
				}}
			/>

			{/* Confirm discard unsaved edits */}
			<ConfirmDialog
				open={discardOpen}
				title="Discard unsaved changes?"
				description="Your local draft for this note will be cleared."
				confirmLabel="Discard changes"
				destructive
				onCancel={() => setDiscardOpen(false)}
				onConfirm={() => {
					setDiscardOpen(false);
					onDraftChange(null);
				}}
			/>

			{/* Confirm converting interactive blocks to plain Markdown */}
			<ConfirmDialog
				open={convertPlainOpen}
				title="Convert to plain Markdown?"
				description="Interactive blocks (callouts, disclosures, self-check questions, and structured code blocks) will be converted into plain Markdown when you save. You can restore the interactive version from History."
				confirmLabel="Convert to Markdown"
				onCancel={() => setConvertPlainOpen(false)}
				onConfirm={() => {
					setConvertPlainOpen(false);
					if (!draft?.blocks) return;
					const { blocks: _removed, ...rest } = draft;
					onDraftChange({
						...rest,
						body: blocksToMarkdown(draft.blocks),
						savedAt: Date.now(),
					});
				}}
			/>
		</div>
	);
}

/* ─────────────────────────────────────────────────────────────────────────── */
/* Local New Note Dialog (works without any AI model key)                      */
/* ─────────────────────────────────────────────────────────────────────────── */

function NewNoteDialog({
	open,
	busy,
	onClose,
	onCreate,
}: {
	open: boolean;
	busy: boolean;
	onClose: () => void;
	onCreate: (content: NoteContent) => Promise<boolean>;
}) {
	const titleId = useId();
	const [title, setTitle] = useState("");
	const [conceptsInput, setConceptsInput] = useState("");
	const [tagsInput, setTagsInput] = useState("");
	const [body, setBody] = useState("");
	const [tab, setTab] = useState<"write" | "preview">("write");
	const [validationError, setValidationError] = useState("");

	const reset = () => {
		setTitle("");
		setConceptsInput("");
		setTagsInput("");
		setBody("");
		setTab("write");
		setValidationError("");
	};

	const handleSubmit = async (event: React.FormEvent) => {
		event.preventDefault();
		const cleanTitle = title.trim();
		const cleanBody = body.trim();
		if (!cleanTitle || !cleanBody) {
			setValidationError("Enter both a title and note content.");
			return;
		}
		const parsedConcepts = conceptsInput
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		const concepts = parsedConcepts.length ? parsedConcepts : [cleanTitle];
		const tags = normalizeNoteTags(tagsInput.split(","));
		setValidationError("");
		const ok = await onCreate({
			title: cleanTitle,
			body: cleanBody,
			concepts,
			links: [],
			conflicts: [],
			...(tags.length ? { tags } : {}),
		});
		if (ok) reset();
	};

	return (
		<HostDialog
			open={open}
			onClose={() => {
				if (!busy) onClose();
			}}
			aria-labelledby={titleId}
			backdropProps={{
				className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4",
			}}
			frame={
				<div className="settings-dialog-pop flex max-h-[85dvh] w-full max-w-2xl flex-col rounded-xl border border-border bg-background text-foreground shadow-lg" />
			}
		>
			<form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
				<div className="flex items-center justify-between border-b border-border/70 px-5 py-3.5">
					<h2 id={titleId} className="font-ui text-sm font-semibold">
						New note
					</h2>
					<Button type="button" size="icon-xs" variant="ghost" aria-label="Close" onClick={onClose}>
						<XIcon className="size-4" />
					</Button>
				</div>

				<div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
					{validationError && (
						<p role="alert" className="text-xs text-error">
							{validationError}
						</p>
					)}
					<div className="space-y-1">
						<label htmlFor="new-note-title" className="font-ui text-xs text-muted-foreground">
							Title
						</label>
						<input
							id="new-note-title"
							type="text"
							maxLength={200}
							value={title}
							onChange={(e) => setTitle(e.target.value)}
							placeholder="Topic or concept name"
							className="h-9 w-full rounded-md border border-border bg-background px-3 font-prose text-sm text-foreground"
						/>
					</div>

					<div className="grid gap-3 sm:grid-cols-2">
						<div className="space-y-1">
							<label htmlFor="new-note-concepts" className="font-ui text-xs text-muted-foreground">
								Concepts (comma-separated)
							</label>
							<input
								id="new-note-concepts"
								type="text"
								value={conceptsInput}
								onChange={(e) => setConceptsInput(e.target.value)}
								placeholder="Defaults to title"
								className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-ui text-xs text-foreground"
							/>
						</div>
						<div className="space-y-1">
							<label htmlFor="new-note-tags" className="font-ui text-xs text-muted-foreground">
								Tags (optional)
							</label>
							<input
								id="new-note-tags"
								type="text"
								value={tagsInput}
								onChange={(e) => setTagsInput(e.target.value)}
								placeholder="systems, reference"
								className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-ui text-xs text-foreground"
							/>
						</div>
					</div>

					<div className="space-y-1.5">
						<div className="flex items-center justify-between">
							<label htmlFor="new-note-body" className="font-ui text-xs text-muted-foreground">
								Content (Markdown)
							</label>
							<SegmentedTabs
								label="New note preview"
								size="xs"
								value={tab}
								onChange={setTab}
								options={[
									{ value: "write", label: "Write" },
									{ value: "preview", label: "Preview" },
								]}
							/>
						</div>
						{tab === "write" ? (
							<textarea
								id="new-note-body"
								maxLength={80_000}
								value={body}
								onChange={(e) => setBody(e.target.value)}
								placeholder="Write in Markdown…"
								className="min-h-48 w-full resize-y rounded-lg border border-border bg-background p-3 font-mono text-[13px] leading-relaxed text-foreground"
							/>
						) : (
							<div className="min-h-48 rounded-lg border border-border/70 bg-card/30 p-3">
								<div className="lh-prose">
									<HostMarkdown text={body || "*Nothing to preview yet.*"} />
								</div>
							</div>
						)}
					</div>
				</div>

				<div className="flex items-center justify-end gap-2 border-t border-border/70 px-5 py-3">
					<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onClose}>
						Cancel
					</Button>
					<Button type="submit" size="sm" disabled={busy || !title.trim() || !body.trim()}>
						<CheckIcon className="size-3.5" />
						{busy ? "Creating…" : "Create note"}
					</Button>
				</div>
			</form>
		</HostDialog>
	);
}

/* ─────────────────────────────────────────────────────────────────────────── */
/* AI Organize Snippet Dialog                                                  */
/* ─────────────────────────────────────────────────────────────────────────── */

function OrganizeSnippetDialog({
	open,
	busy,
	onClose,
	onSubmit,
}: {
	open: boolean;
	busy: boolean;
	onClose: () => void;
	onSubmit: (text: string) => Promise<boolean>;
}) {
	const titleId = useId();
	const [text, setText] = useState("");

	return (
		<HostDialog
			open={open}
			onClose={() => {
				if (!busy) onClose();
			}}
			aria-labelledby={titleId}
			backdropProps={{
				className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4",
			}}
			frame={
				<div className="settings-dialog-pop flex max-h-[85dvh] w-full max-w-xl flex-col rounded-xl border border-border bg-background text-foreground shadow-lg" />
			}
		>
			<form
				onSubmit={async (event) => {
					event.preventDefault();
					if (!text.trim() || busy) return;
					const ok = await onSubmit(text);
					if (ok) setText("");
				}}
				className="flex min-h-0 flex-1 flex-col"
			>
				<div className="flex items-center justify-between border-b border-border/70 px-5 py-3.5">
					<h2 id={titleId} className="font-ui text-sm font-semibold">
						Organize snippet
					</h2>
					<Button type="button" size="icon-xs" variant="ghost" aria-label="Close" onClick={onClose}>
						<XIcon className="size-4" />
					</Button>
				</div>

				<div className="space-y-3 px-5 py-4">
					<label htmlFor="organize-snippet-input" className="sr-only">
						Snippet content
					</label>
					<textarea
						id="organize-snippet-input"
						maxLength={30_000}
						value={text}
						onChange={(e) => setText(e.target.value)}
						placeholder="Paste notes, explanations, or code snippets to merge into topic pages…"
						className="min-h-44 w-full resize-y rounded-lg border border-border bg-background p-3 font-mono text-[13px] leading-relaxed text-foreground"
					/>
					<div className="flex items-center justify-between font-ui text-xs text-muted-foreground">
						<span>Originals are preserved in Activity.</span>
						<span className="tabular-nums">{text.length.toLocaleString()} / 30,000</span>
					</div>
				</div>

				<div className="flex items-center justify-end gap-2 border-t border-border/70 px-5 py-3">
					<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onClose}>
						Cancel
					</Button>
					<Button type="submit" size="sm" disabled={busy || !text.trim()}>
						<SparklesIcon className="size-3.5" />
						{busy ? "Queuing…" : "Organize"}
					</Button>
				</div>
			</form>
		</HostDialog>
	);
}
