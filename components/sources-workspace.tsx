"use client";

import {
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
	type DragEvent,
	type ReactNode,
	type RefObject,
} from "react";
import { useRouter } from "next/navigation";
import {
	AlignLeftIcon,
	AlertTriangleIcon,
	ArchiveIcon,
	ArrowLeftIcon,
	BookOpenIcon,
	CheckCircle2Icon,
	CheckIcon,
	ChevronDownIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	CircleDotIcon,
	CircleIcon,
	CopyIcon,
	ExternalLinkIcon,
	FileTextIcon,
	FolderOpenIcon,
	GlobeIcon,
	LockIcon,
	MoreHorizontalIcon,
	PencilIcon,
	PinIcon,
	PlayIcon,
	PlusIcon,
	RefreshCwIcon,
	RotateCcwIcon,
	SearchIcon,
	Trash2Icon,
	UploadCloudIcon,
	XIcon,
} from "lucide-react";
import {
	deepAllowed,
	isTypingSurface,
	nextRecommendedLesson,
	recommendedMode,
	sourceRole,
	type LearningSource,
	type LessonSession,
	type PlanNodeStatus,
	type RoadmapLessonProgress,
	type RoadmapLessonStatus,
	type RoadmapMode,
	type SourceGoalSnapshot,
	type SourcePassage,
	type SourceRoadmap,
	type SourceRole,
} from "@/src/core";
import { cn } from "@/lib/utils";
import { useAppearance } from "@/components/settings/appearance";
import { TopBar } from "./top-bar";
import { HostDialog } from "./host-dialog";
import { HostMarkdown } from "./host-markdown";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";
import { MenuShell } from "./menu-shell";
import { LearningModePicker, learningModes } from "./learning-mode";
import { PlanDiagram, PlanLayoutProbe, GRAPH_PAD, GLOW_REACH, usePlanLayout } from "./plan-block";
import { stashOpeningPrompt } from "./opening-prompt";
import { SetupDialog } from "./setup-dialog";
import { useServerEvent } from "./server-events";
import { Button } from "./ui/button";
import { ConfirmDialog } from "./ui/confirm-dialog";
import { Disclosure } from "./ui/disclosure";
import { SegmentedTabs } from "./ui/segmented-tabs";
import { GenerateRoadmapPanel } from "./sources/generate-roadmap-panel";
import { formatGenerationProgress, GenerationProgress } from "./sources/generation-progress";
import { RoadmapFocusField } from "./sources/roadmap-focus-field";
import { SOURCE_ROLE_LABELS, SourceRoleSelect } from "./sources/source-role-select";

type WorkspaceTab = "roadmap" | "materials" | "add";
type AddMode = "file" | "text" | "url";
type ReaderFormat = "formatted" | "raw";
type SidebarFilter = "active" | "archived";

interface SourceDraft {
	textName: string;
	text: string;
	urlName: string;
	url: string;
}

interface UploadQueueItem {
	id: string;
	file: File;
	name: string;
	size: number;
	status: "queued" | "extracting" | "done" | "error" | "cancelled";
	error?: string;
	passagesCount?: number;
}

interface PassageLookup {
	source: LearningSource;
	passage: SourcePassage;
	passageNumber: number;
}

interface CitationDrawerState {
	lessonTitle: string;
	passageIds: string[];
	index: number;
}

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const emptyDraft: SourceDraft = { textName: "", text: "", urlName: "", url: "" };
const inputClass =
	"w-full rounded-md border border-border bg-background px-3 py-2 font-prose text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-ring";

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
	return `${count} ${count === 1 ? singular : pluralForm}`;
}

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function parseTab(raw: string | null): WorkspaceTab | null {
	return raw === "roadmap" || raw === "materials" || raw === "add" ? raw : null;
}

function defaultTabForGoal(goal: SourceGoalSnapshot): WorkspaceTab {
	if (goal.lockedAt || goal.roadmap) return "roadmap";
	return goal.sources.length > 0 ? "materials" : "add";
}

function coerceTabForGoal(goal: SourceGoalSnapshot, tab: WorkspaceTab | null): WorkspaceTab {
	const resolved = tab ?? defaultTabForGoal(goal);
	if (goal.lockedAt && resolved === "add") return "roadmap";
	return resolved;
}

function goalProgressCounts(goal: SourceGoalSnapshot) {
	const lessons = goal.roadmap?.lessons ?? [];
	const total = lessons.length;
	let complete = 0;
	let inProgress = 0;
	let reviewGaps = 0;
	for (const lesson of lessons) {
		const status = goal.lessonProgress?.[lesson.id]?.status;
		if (status === "complete") complete++;
		else if (status === "review-gaps") reviewGaps++;
		else if (status === "in-progress") inProgress++;
	}
	return { total, complete, inProgress, reviewGaps };
}

function goalSidebarCaption(goal: SourceGoalSnapshot): string {
	if (goal.status === "generating") {
		if (goal.job?.phase === "indexing") return `Indexing ${goal.job.done}/${goal.job.total}…`;
		return "Generating roadmap…";
	}
	if (goal.status === "failed") return "Generation failed";
	if (goal.lockedAt && goal.roadmap) {
		const { total, complete, reviewGaps } = goalProgressCounts(goal);
		if (reviewGaps > 0) return `${complete}/${total} · ${reviewGaps} review`;
		if (complete > 0) return `${complete}/${total} complete`;
		return plural(total, "lesson");
	}
	if (goal.roadmap) return `${plural(goal.sources.length, "source")} · Roadmap ready`;
	return `${plural(goal.sources.length, "source")} · Draft`;
}

function goalStatusSummary(goal: SourceGoalSnapshot): string {
	if (goal.status === "generating") return formatGenerationProgress(goal.job);
	if (goal.status === "failed") return goal.message || "Roadmap generation failed. Try generating again.";
	if (goal.lockedAt && goal.roadmap) {
		const { total, complete, inProgress, reviewGaps } = goalProgressCounts(goal);
		if (total === 0) return "Locked";
		if (complete === total) return `All ${plural(total, "lesson")} complete`;
		const parts: string[] = [];
		if (complete > 0) parts.push(`${complete} of ${total} complete`);
		else parts.push(plural(total, "lesson"));
		if (reviewGaps > 0) parts.push(`${reviewGaps} needs review`);
		if (inProgress > 0) parts.push(`${inProgress} in progress`);
		return parts.join(" · ");
	}
	if (goal.roadmap) {
		return `${plural(goal.sources.length, "material")} · Roadmap ready to review and lock`;
	}
	if (goal.sources.length > 0) {
		return `${plural(goal.sources.length, "material")} · Ready to generate roadmap`;
	}
	return "Add materials to generate a learning roadmap.";
}

function shortLocation(sourceName: string, location: string, passageNumber: number): string {
	const trimmed = location.trim();
	const pageMatch = /^(Page\s+\d+)/i.exec(trimmed);
	if (pageMatch) return pageMatch[1]!;
	if (/^Paragraph\s+\d+/i.test(trimmed)) return trimmed.split("·")[0]!.trim();
	const beforeChars = trimmed.replace(/\s*·\s*characters\s+\d+[–-]\d+$/i, "").trim();
	if (
		!beforeChars ||
		/^https?:\/\//i.test(beforeChars) ||
		beforeChars.toLowerCase() === "pasted text" ||
		beforeChars.toLowerCase() === sourceName.trim().toLowerCase()
	) {
		return `Section ${passageNumber}`;
	}
	return `${beforeChars} · §${passageNumber}`;
}

function SourceKindIcon({ kind, className }: { kind: LearningSource["kind"]; className?: string }) {
	if (kind === "file") return <FileTextIcon aria-hidden="true" className={cn("size-3.5 shrink-0", className)} />;
	if (kind === "url") return <GlobeIcon aria-hidden="true" className={cn("size-3.5 shrink-0", className)} />;
	return <AlignLeftIcon aria-hidden="true" className={cn("size-3.5 shrink-0", className)} />;
}

function LessonStatusBadge({ progress, locked }: { progress?: RoadmapLessonProgress; locked: boolean }) {
	if (!locked) {
		return (
			<span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-muted/60 px-2 py-0.5 font-ui text-[11px] text-muted-foreground">
				Draft
			</span>
		);
	}
	const status: RoadmapLessonStatus = progress?.status ?? "not-started";
	if (status === "complete") {
		return (
			<span className="inline-flex items-center gap-1 rounded-full border border-success/40 bg-success/15 px-2 py-0.5 font-ui text-[11px] text-success">
				<CheckCircle2Icon aria-hidden="true" className="size-3" />
				Complete
			</span>
		);
	}
	if (status === "review-gaps") {
		const gaps = progress?.gapsCount ?? 0;
		return (
			<span className="inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/15 px-2 py-0.5 font-ui text-[11px] text-warning">
				<AlertTriangleIcon aria-hidden="true" className="size-3" />
				Needs review{gaps > 0 ? ` · ${gaps}` : ""}
			</span>
		);
	}
	if (status === "in-progress") {
		return (
			<span className="inline-flex items-center gap-1 rounded-full border border-border bg-accent px-2 py-0.5 font-ui text-[11px] text-foreground">
				<CircleDotIcon aria-hidden="true" className="size-3" />
				In progress
				{progress && progress.totalObjectives > 0 ? ` · ${progress.masteredObjectives}/${progress.totalObjectives}` : ""}
			</span>
		);
	}
	return (
		<span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background px-2 py-0.5 font-ui text-[11px] text-muted-foreground">
			<CircleIcon aria-hidden="true" className="size-3" />
			Not started
		</span>
	);
}

function highlightQuery(text: string, query: string): ReactNode {
	const trimmed = query.trim();
	if (!trimmed) return text;
	const lower = text.toLowerCase();
	const needle = trimmed.toLowerCase();
	const parts: ReactNode[] = [];
	let cursor = 0;
	let key = 0;
	while (cursor < text.length) {
		const idx = lower.indexOf(needle, cursor);
		if (idx === -1) {
			parts.push(text.slice(cursor));
			break;
		}
		if (idx > cursor) parts.push(text.slice(cursor, idx));
		parts.push(
			<mark key={key++} className="rounded-xs bg-warning/25 px-0.5 text-foreground">
				{text.slice(idx, idx + needle.length)}
			</mark>,
		);
		cursor = idx + needle.length;
	}
	return parts;
}

function searchExcerpt(text: string, query: string, radius = 150): string {
	const trimmed = query.trim().toLowerCase();
	if (!trimmed) return text.slice(0, 280);
	const idx = text.toLowerCase().indexOf(trimmed);
	if (idx === -1) return text.slice(0, 280);
	const start = Math.max(0, idx - radius);
	const end = Math.min(text.length, idx + trimmed.length + radius);
	return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

function GoalActionsMenu({
	goal,
	disabled,
	onRename,
	onDuplicate,
	onTogglePin,
	onToggleArchive,
	onDelete,
}: {
	goal: SourceGoalSnapshot;
	disabled: boolean;
	onRename: () => void;
	onDuplicate: () => void;
	onTogglePin: () => void;
	onToggleArchive: () => void;
	onDelete: () => void;
}) {
	const [open, setOpen] = useState(false);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const menuId = useId();
	const generating = goal.status === "generating";

	useEffect(() => {
		if (!open) return;
		const dismiss = (event: PointerEvent) => {
			const target = event.target;
			if (!(target instanceof Element)) return;
			if (triggerRef.current?.contains(target)) return;
			if (target.closest(`[id="${menuId}"]`)) return;
			setOpen(false);
		};
		document.addEventListener("pointerdown", dismiss);
		return () => document.removeEventListener("pointerdown", dismiss);
	}, [open, menuId]);

	return (
		<>
			<button
				ref={triggerRef}
				type="button"
				aria-label={`Actions for ${goal.title}`}
				aria-haspopup="menu"
				aria-expanded={open}
				aria-controls={open ? menuId : undefined}
				disabled={disabled}
				onClick={(event) => {
					event.stopPropagation();
					setOpen((prev) => !prev);
				}}
				className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40"
			>
				<MoreHorizontalIcon aria-hidden="true" className="size-3.5" />
			</button>
			{open && (
				<MenuShell
					anchorRef={triggerRef}
					menuId={menuId}
					menuLabel={`Actions for ${goal.title}`}
					testid={`goal-menu-${goal.id}`}
					preferredSide="down"
					align="right"
					fitViewport
					menuClass="flex w-48 flex-col gap-0.5 rounded-xl border border-border bg-card p-1.5 font-ui text-xs shadow-xl"
					onClose={() => {
						setOpen(false);
						return "closed";
					}}
				>
					<button
						type="button"
						role="menuitem"
						disabled={generating}
						onClick={() => {
							setOpen(false);
							onRename();
						}}
						className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-card-foreground disabled:opacity-40"
					>
						<PencilIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
						Rename
					</button>
					<button
						type="button"
						role="menuitem"
						onClick={() => {
							setOpen(false);
							onDuplicate();
						}}
						className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-card-foreground"
					>
						<CopyIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
						Duplicate as draft
					</button>
					<button
						type="button"
						role="menuitem"
						disabled={generating}
						onClick={() => {
							setOpen(false);
							onTogglePin();
						}}
						className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-card-foreground disabled:opacity-40"
					>
						<PinIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
						{goal.pinned ? "Unpin" : "Pin to top"}
					</button>
					<button
						type="button"
						role="menuitem"
						disabled={generating}
						onClick={() => {
							setOpen(false);
							onToggleArchive();
						}}
						className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-card-foreground disabled:opacity-40"
					>
						<ArchiveIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
						{goal.archived ? "Unarchive" : "Archive"}
					</button>
					<div className="my-1 border-t border-border/60" />
					<button
						type="button"
						role="menuitem"
						disabled={generating}
						onClick={() => {
							setOpen(false);
							onDelete();
						}}
						className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-error disabled:opacity-40"
					>
						<Trash2Icon aria-hidden="true" className="size-3.5" />
						Delete goal
					</button>
				</MenuShell>
			)}
		</>
	);
}

export function SourcesWorkspace() {
	const router = useRouter();
	const marker = useId().replace(/[^a-zA-Z0-9-]/g, "");
	const newGoalInputId = useId();
	const renameInputId = useId();
	const pasteNameId = useId();
	const pasteTextId = useId();
	const urlFieldId = useId();
	const urlNameId = useId();
	const fileInputRef = useRef<HTMLInputElement>(null);
	const workspaceRootRef = useRef<HTMLDivElement>(null);
	const citationDrawerRef = useRef<HTMLDivElement>(null);
	const goalSearchInputRef = useRef<HTMLInputElement>(null);
	const passageSearchInputRef = useRef<HTMLInputElement>(null);
	const interactions = useOptionalInteractionLayers();

	const [goals, setGoals] = useState<SourceGoalSnapshot[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [selected, setSelected] = useState("");
	const [activeTab, setActiveTab] = useState<WorkspaceTab>("roadmap");
	const [urlTabHint, setUrlTabHint] = useState<WorkspaceTab | null>(null);

	const [sidebarSearch, setSidebarSearch] = useState("");
	const [sidebarFilter, setSidebarFilter] = useState<SidebarFilter>("active");
	const [mobileGoalsOpen, setMobileGoalsOpen] = useState(false);

	const [drafts, setDrafts] = useState<Record<string, SourceDraft>>({});
	const [addMode, setAddMode] = useState<AddMode>("file");
	const [dragOver, setDragOver] = useState(false);
	const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
	const [uploadingQueue, setUploadingQueue] = useState(false);
	const cancelUploadRef = useRef(false);
	const [addFeedback, setAddFeedback] = useState("");

	const [focusedLessonId, setFocusedLessonId] = useState<string | null>(null);
	const [expandedLessons, setExpandedLessons] = useState<Set<string>>(() => new Set());
	const [mapOpen, setMapOpen] = useState(true);
	const [selectedSourceId, setSelectedSourceId] = useState<string>("");
	const [readerFormat, setReaderFormat] = useState<ReaderFormat>("formatted");
	const [passageSearch, setPassageSearch] = useState("");
	const [highlightedPassageId, setHighlightedPassageId] = useState<string | null>(null);
	const [returnToRoadmap, setReturnToRoadmap] = useState(false);
	const [citationDrawer, setCitationDrawer] = useState<CitationDrawerState | null>(null);

	const [newGoalOpen, setNewGoalOpen] = useState(false);
	const [newGoalTitle, setNewGoalTitle] = useState("");
	const [renameTarget, setRenameTarget] = useState<SourceGoalSnapshot | null>(null);
	const [renameTitle, setRenameTitle] = useState("");
	const [deleteGoalTarget, setDeleteGoalTarget] = useState<SourceGoalSnapshot | null>(null);
	const [removeSourceTarget, setRemoveSourceTarget] = useState<LearningSource | null>(null);
	const [lockDialogOpen, setLockDialogOpen] = useState(false);
	const [startLessonTarget, setStartLessonTarget] = useState<SourceRoadmap["lessons"][number] | null>(null);
	const [preferredMode, setPreferredMode] = useState<LessonSession["mode"] | "">("");

	const [busy, setBusy] = useState(false);
	const [cancelling, setCancelling] = useState(false);
	const [error, setError] = useState("");
	const [setupOpen, setSetupOpen] = useState(false);
	const [modeByGoal, setModeByGoal] = useState<Record<string, RoadmapMode>>({});
	const [focusDraftByGoal, setFocusDraftByGoal] = useState<Record<string, string>>({});
	const focusSaveRef = useRef<Promise<SourceGoalSnapshot | null> | null>(null);

	const { appearance } = useAppearance();

	const writeUrl = useCallback(
		(goalId: string, tab: WorkspaceTab, options?: { replace?: boolean; hash?: string }) => {
			if (typeof window === "undefined") return;
			const params = new URLSearchParams();
			if (goalId) params.set("goal", goalId);
			if (goalId) params.set("tab", tab);
			const search = params.toString();
			const hash = options?.hash ? `#${encodeURIComponent(options.hash)}` : "";
			const nextUrl = `${window.location.pathname}${search ? `?${search}` : ""}${hash}`;
			const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
			if (nextUrl === currentUrl) return;
			if (options?.replace) window.history.replaceState(null, "", nextUrl);
			else window.history.pushState(null, "", nextUrl);
		},
		[],
	);

	const refresh = useCallback(async () => {
		try {
			const response = await fetch("/api/source-library", { cache: "no-store" });
			if (!response.ok) throw new Error("Could not load sources");
			const data = await response.json();
			setGoals(data.goals ?? []);
			setLoaded(true);
		} catch (e) {
			setError(e instanceof Error ? e.message : "Could not load sources");
			setLoaded(true);
		}
	}, []);

	useEffect(() => {
		const params = new URLSearchParams(window.location.search);
		setSelected(params.get("goal") ?? "");
		const initialTab = parseTab(params.get("tab"));
		setUrlTabHint(initialTab);
		if (initialTab) setActiveTab(initialTab);
		void refresh();
	}, [refresh]);

	useEffect(() => {
		const onPopState = () => {
			const params = new URLSearchParams(window.location.search);
			const nextGoal = params.get("goal") ?? "";
			const nextTab = parseTab(params.get("tab"));
			setSelected(nextGoal);
			setUrlTabHint(nextTab);
			if (nextTab) setActiveTab(nextTab);
		};
		window.addEventListener("popstate", onPopState);
		return () => window.removeEventListener("popstate", onPopState);
	}, []);

	useServerEvent("chats-changed", refresh);

	const generating = goals.some((item) => item.status === "generating");
	useEffect(() => {
		if (!generating) return;
		const timer = setInterval(() => void refresh(), 2500);
		return () => clearInterval(timer);
	}, [generating, refresh]);

	const sortedGoals = useMemo(() => {
		return [...goals].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
	}, [goals]);

	const archivedCount = useMemo(() => goals.filter((item) => item.archived).length, [goals]);
	const activeCount = goals.length - archivedCount;

	// Auto-select first available goal when none is selected or the selected goal was deleted.
	useEffect(() => {
		if (!loaded) return;
		if (goals.length === 0) {
			if (selected) {
				setSelected("");
				writeUrl("", "roadmap", { replace: true });
			}
			return;
		}
		const match = goals.find((item) => item.id === selected);
		if (!match) {
			const fallback = sortedGoals.find((item) => !item.archived) ?? sortedGoals[0]!;
			const tab = coerceTabForGoal(fallback, urlTabHint);
			setSelected(fallback.id);
			setActiveTab(tab);
			setUrlTabHint(null);
			writeUrl(fallback.id, tab, { replace: true });
			return;
		}
		if (match.archived && sidebarFilter === "active" && archivedCount > 0) {
			setSidebarFilter("archived");
		}
		const coerced = coerceTabForGoal(match, urlTabHint ?? activeTab);
		if (coerced !== activeTab) {
			setActiveTab(coerced);
			writeUrl(match.id, coerced, { replace: true });
		}
		if (urlTabHint !== null) {
			setUrlTabHint(null);
		}
	}, [loaded, goals, sortedGoals, selected, activeTab, urlTabHint, sidebarFilter, archivedCount, writeUrl]);

	const goal = useMemo(() => goals.find((item) => item.id === selected) ?? null, [goals, selected]);
	const rawMode: RoadmapMode = goal ? (modeByGoal[goal.id] ?? recommendedMode(goal.sources)) : "skim";
	const selectedMode: RoadmapMode = goal && rawMode === "deep" && !deepAllowed(goal.sources) ? "skim" : rawMode;
	const goalFocusDraft = goal ? (focusDraftByGoal[goal.id] ?? goal.focus ?? "") : "";

	// Reset goal-scoped view state when switching goals.
	useEffect(() => {
		setFocusedLessonId(null);
		setPassageSearch("");
		setHighlightedPassageId(null);
		setReturnToRoadmap(false);
		setCitationDrawer(null);
		setAddFeedback("");
		setUploadQueue([]);
		setSelectedSourceId(goal?.sources[0]?.id ?? "");
	}, [goal?.id]);

	// Keep selectedSourceId valid when sources are added or removed.
	useEffect(() => {
		if (!goal) return;
		if (goal.sources.length === 0) {
			setSelectedSourceId("");
		} else if (!goal.sources.some((source) => source.id === selectedSourceId)) {
			setSelectedSourceId(goal.sources[0]!.id);
		}
	}, [goal, selectedSourceId]);

	const passageIndex = useMemo(() => {
		const map = new Map<string, PassageLookup>();
		if (!goal) return map;
		for (const source of goal.sources) {
			source.passages.forEach((passage, idx) => {
				map.set(passage.id, { source, passage, passageNumber: idx + 1 });
			});
		}
		return map;
	}, [goal]);

	// Support `#passageId` deep links from URL hash.
	useEffect(() => {
		if (!goal) return;
		const revealHash = () => {
			if (!window.location.hash) return;
			let id: string;
			try {
				id = decodeURIComponent(window.location.hash.slice(1));
			} catch {
				return;
			}
			const found = passageIndex.get(id);
			if (!found) return;
			setSelectedSourceId(found.source.id);
			setPassageSearch("");
			setHighlightedPassageId(id);
			setActiveTab("materials");
			requestAnimationFrame(() => {
				const element = document.getElementById(id);
				element?.scrollIntoView({ behavior: "smooth", block: "center" });
			});
		};
		revealHash();
		window.addEventListener("hashchange", revealHash);
		return () => window.removeEventListener("hashchange", revealHash);
	}, [goal, passageIndex]);

	const selectGoal = useCallback(
		(nextGoal: SourceGoalSnapshot) => {
			const nextTab = defaultTabForGoal(nextGoal);
			setSelected(nextGoal.id);
			setActiveTab(nextTab);
			setUrlTabHint(null);
			setMobileGoalsOpen(false);
			writeUrl(nextGoal.id, nextTab);
		},
		[writeUrl],
	);

	const switchTab = useCallback(
		(nextTab: WorkspaceTab, options?: { keepReturnBanner?: boolean }) => {
			if (!goal) return;
			const resolved = coerceTabForGoal(goal, nextTab);
			setActiveTab(resolved);
			if (!options?.keepReturnBanner && resolved !== "materials") {
				setReturnToRoadmap(false);
			}
			writeUrl(goal.id, resolved);
		},
		[goal, writeUrl],
	);

	const act = useCallback(
		async (
			input: Record<string, unknown> | FormData,
			options?: { silentBusy?: boolean },
		): Promise<{ ok: boolean; goals?: SourceGoalSnapshot[]; selected?: string; error?: string }> => {
			if (!options?.silentBusy) setBusy(true);
			setError("");
			try {
				const response = await fetch(
					"/api/source-library",
					input instanceof FormData
						? { method: "POST", body: input }
						: { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) },
				);
				const data = await response.json();
				if (data.code === "setup_required") {
					setSetupOpen(true);
					return { ok: false, error: data.error };
				}
				if (!response.ok) throw new Error(data.error ?? "Could not update sources");
				if (data.goals) setGoals(data.goals);
				if (data.selected && data.goals) {
					const picked = (data.goals as SourceGoalSnapshot[]).find((item) => item.id === data.selected);
					if (picked) {
						const tab = defaultTabForGoal(picked);
						setSelected(picked.id);
						setActiveTab(tab);
						if (!picked.archived) setSidebarFilter("active");
						writeUrl(picked.id, tab);
					}
				}
				if (data.chatId) {
					if (data.prompt && !stashOpeningPrompt(data.chatId, data.prompt)) {
						throw new Error("Could not save the opening prompt. Retry starting the lesson.");
					}
					router.push(`/chat/${data.chatId}`);
				}
				return { ok: true, goals: data.goals, selected: data.selected };
			} catch (e) {
				const message = e instanceof Error ? e.message : "Could not update sources";
				if (!options?.silentBusy) setError(message);
				await refresh();
				return { ok: false, error: message };
			} finally {
				if (!options?.silentBusy) setBusy(false);
			}
		},
		[refresh, router, writeUrl],
	);

	const saveGoalFocus = useCallback(
		(targetGoal: SourceGoalSnapshot, draft: string): Promise<SourceGoalSnapshot | null> => {
			if (draft.trim() === (targetGoal.focus ?? "").trim()) return Promise.resolve(targetGoal);
			const task = (async () => {
				const res = await act(
					{ action: "setFocus", id: targetGoal.id, revision: targetGoal.revision, focus: draft },
					{ silentBusy: true },
				);
				if (!res.ok) {
					setError(res.error ?? "Could not save focus note.");
					return null;
				}
				setFocusDraftByGoal((prev) => {
					if (prev[targetGoal.id] !== draft) return prev;
					const next = { ...prev };
					delete next[targetGoal.id];
					return next;
				});
				return res.goals?.find((item) => item.id === targetGoal.id) ?? null;
			})();
			focusSaveRef.current = task;
			void task.finally(() => {
				if (focusSaveRef.current === task) focusSaveRef.current = null;
			});
			return task;
		},
		[act],
	);

	const handleGenerateRoadmap = useCallback(
		async (mode: RoadmapMode) => {
			if (!goal || goal.lockedAt || goal.status === "generating") return;
			let current: SourceGoalSnapshot = goal;
			if (focusSaveRef.current) {
				const awaited = await focusSaveRef.current;
				if (!awaited) return;
				current = awaited;
			}
			const draft = focusDraftByGoal[current.id] ?? current.focus ?? "";
			if (draft.trim() !== (current.focus ?? "").trim()) {
				const saved = await saveGoalFocus(current, draft);
				if (!saved) return;
				current = saved;
			}
			await act({ action: "generate", id: current.id, revision: current.revision, mode });
		},
		[act, focusDraftByGoal, goal, saveGoalFocus],
	);

	const handleCancelGeneration = useCallback(async () => {
		if (!goal || goal.status !== "generating" || cancelling) return;
		setCancelling(true);
		try {
			const res = await act({ action: "cancel", id: goal.id, revision: goal.revision }, { silentBusy: true });
			if (!res.ok) setError(res.error ?? "Could not cancel generation.");
		} finally {
			setCancelling(false);
		}
	}, [act, cancelling, goal]);

	const updateDraft = (id: string, changes: Partial<SourceDraft>) => {
		setDrafts((previous) => ({ ...previous, [id]: { ...(previous[id] ?? emptyDraft), ...changes } }));
	};

	const processUploadQueue = useCallback(
		async (itemsToRun: UploadQueueItem[], startGoal: SourceGoalSnapshot) => {
			if (!itemsToRun.length) return;
			cancelUploadRef.current = false;
			setUploadingQueue(true);
			setAddFeedback("");
			let currentRevision = startGoal.revision;
			let addedFiles = 0;
			let addedPassages = 0;
			let previousSourceCount = startGoal.sources.length;

			for (const item of itemsToRun) {
				if (cancelUploadRef.current) {
					setUploadQueue((prev) =>
						prev.map((entry) => (entry.id === item.id ? { ...entry, status: "cancelled" } : entry)),
					);
					continue;
				}
				if (item.size > MAX_FILE_BYTES) {
					setUploadQueue((prev) =>
						prev.map((entry) =>
							entry.id === item.id ? { ...entry, status: "error", error: "Exceeds 20 MB limit." } : entry,
						),
					);
					continue;
				}
				setUploadQueue((prev) =>
					prev.map((entry) => (entry.id === item.id ? { ...entry, status: "extracting", error: undefined } : entry)),
				);
				const form = new FormData();
				form.set("id", startGoal.id);
				form.set("revision", String(currentRevision));
				form.set("file", item.file);
				const result = await act(form, { silentBusy: true });
				if (result.ok && result.goals) {
					const updated = result.goals.find((g) => g.id === startGoal.id);
					if (updated) {
						currentRevision = updated.revision;
						const newest =
							updated.sources.length > previousSourceCount
								? updated.sources[updated.sources.length - 1]
								: undefined;
						previousSourceCount = updated.sources.length;
						const passagesCount = newest?.passages.length ?? 0;
						addedFiles++;
						addedPassages += passagesCount;
						setUploadQueue((prev) =>
							prev.map((entry) =>
								entry.id === item.id ? { ...entry, status: "done", passagesCount } : entry,
							),
						);
					}
				} else {
					setUploadQueue((prev) =>
						prev.map((entry) =>
							entry.id === item.id
								? { ...entry, status: "error", error: result.error ?? "Extraction failed." }
								: entry,
						),
					);
				}
			}
			setUploadingQueue(false);
			if (addedFiles > 0) {
				setAddFeedback(`Added ${plural(addedFiles, "file")} (${plural(addedPassages, "passage")} extracted).`);
			}
		},
		[act],
	);

	const enqueueFiles = useCallback(
		(fileList: FileList | File[]) => {
			if (!goal || goal.lockedAt || goal.status === "generating" || uploadingQueue) return;
			const files = Array.from(fileList);
			if (!files.length) return;
			const nextItems: UploadQueueItem[] = files.map((file, index) => ({
				id: `${Date.now()}-${index}-${file.name}`,
				file,
				name: file.name,
				size: file.size,
				status: file.size > MAX_FILE_BYTES ? "error" : "queued",
				error: file.size > MAX_FILE_BYTES ? "Files must be 20 MB or smaller." : undefined,
			}));
			setUploadQueue((prev) => [...nextItems, ...prev]);
			const runnable = nextItems.filter((item) => item.status === "queued");
			if (runnable.length > 0) {
				void processUploadQueue(runnable, goal);
			}
		},
		[goal, processUploadQueue, uploadingQueue],
	);

	const retryFailedUploads = useCallback(() => {
		if (!goal || goal.lockedAt || uploadingQueue) return;
		const failed = uploadQueue.filter((item) => (item.status === "error" || item.status === "cancelled") && item.size <= MAX_FILE_BYTES);
		if (!failed.length) return;
		setUploadQueue((prev) =>
			prev.map((item) =>
				failed.some((f) => f.id === item.id) ? { ...item, status: "queued", error: undefined } : item,
			),
		);
		void processUploadQueue(failed, goal);
	}, [goal, processUploadQueue, uploadQueue, uploadingQueue]);

	const handleDrop = (event: DragEvent<HTMLDivElement>) => {
		event.preventDefault();
		setDragOver(false);
		if (!editable) return;
		if (event.dataTransfer.files?.length) {
			enqueueFiles(event.dataTransfer.files);
		}
	};

	const roadmapPlan = usePlanLayout(goal?.roadmap ? { nodes: goal.roadmap.lessons, edges: goal.roadmap.edges } : null);
	const nextLesson = useMemo(
		() => (goal?.lockedAt ? nextRecommendedLesson(goal.roadmap, goal.lessonProgress) : null),
		[goal?.lockedAt, goal?.roadmap, goal?.lessonProgress],
	);

	const diagramStatusOf = useCallback(
		(lessonId: string): PlanNodeStatus => {
			if (!goal?.lockedAt) return "upcoming";
			const status = goal.lessonProgress?.[lessonId]?.status;
			if (status === "complete") return "visited";
			if (status === "in-progress" || status === "review-gaps") return "current";
			return "upcoming";
		},
		[goal?.lockedAt, goal?.lessonProgress],
	);

	const focusLesson = useCallback((lessonId: string, scrollIntoView: boolean) => {
		setFocusedLessonId(lessonId);
		if (scrollIntoView) {
			setExpandedLessons((prev) => {
				if (prev.has(lessonId)) return prev;
				const next = new Set(prev);
				next.add(lessonId);
				return next;
			});
			requestAnimationFrame(() => {
				document.getElementById(`lesson-${lessonId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
			});
		}
	}, []);
	const toggleLessonExpanded = useCallback((lessonId: string) => {
		setFocusedLessonId(lessonId);
		setExpandedLessons((prev) => {
			const next = new Set(prev);
			if (next.has(lessonId)) next.delete(lessonId);
			else next.add(lessonId);
			return next;
		});
	}, []);

	const openPassageInMaterials = useCallback(
		(passageId: string, fromRoadmap: boolean) => {
			const found = passageIndex.get(passageId);
			if (!found || !goal) return;
			setCitationDrawer(null);
			setSelectedSourceId(found.source.id);
			setPassageSearch("");
			setHighlightedPassageId(passageId);
			setReturnToRoadmap(fromRoadmap);
			setActiveTab("materials");
			writeUrl(goal.id, "materials", { hash: passageId });
			requestAnimationFrame(() => {
				document.getElementById(passageId)?.scrollIntoView({ behavior: "smooth", block: "center" });
			});
		},
		[goal, passageIndex, writeUrl],
	);

	const handleStartOrContinue = useCallback(
		(lesson: SourceRoadmap["lessons"][number]) => {
			if (!goal || !goal.lockedAt) return;
			const progress = goal.lessonProgress?.[lesson.id];
			if (progress?.canContinue) {
				void act({ action: "start", id: goal.id, revision: goal.revision, lessonId: lesson.id });
				return;
			}
			setStartLessonTarget(lesson);
		},
		[act, goal],
	);

	const editable = Boolean(goal && !goal.lockedAt && goal.status !== "generating" && !busy && !uploadingQueue);
	const draft = goal ? (drafts[goal.id] ?? emptyDraft) : emptyDraft;

	const visibleSidebarGoals = useMemo(() => {
		const needle = sidebarSearch.trim().toLowerCase();
		return sortedGoals.filter((item) => {
			if (archivedCount > 0) {
				if (sidebarFilter === "active" && item.archived) return false;
				if (sidebarFilter === "archived" && !item.archived) return false;
			}
			if (!needle) return true;
			return item.title.toLowerCase().includes(needle);
		});
	}, [sortedGoals, sidebarSearch, sidebarFilter, archivedCount]);

	const selectedSource = useMemo(
		() => goal?.sources.find((source) => source.id === selectedSourceId) ?? goal?.sources[0] ?? null,
		[goal, selectedSourceId],
	);

	const passageSearchResults = useMemo(() => {
		const needle = passageSearch.trim().toLowerCase();
		if (!goal || !needle) return { matches: [] as PassageLookup[], countsBySource: new Map<string, number>() };
		const matches: PassageLookup[] = [];
		const countsBySource = new Map<string, number>();
		for (const source of goal.sources) {
			let sourceMatches = 0;
			source.passages.forEach((passage, idx) => {
				if (
					passage.text.toLowerCase().includes(needle) ||
					passage.location.toLowerCase().includes(needle) ||
					source.name.toLowerCase().includes(needle)
				) {
					matches.push({ source, passage, passageNumber: idx + 1 });
					sourceMatches++;
				}
			});
			if (sourceMatches > 0) countsBySource.set(source.id, sourceMatches);
		}
		return { matches, countsBySource };
	}, [goal, passageSearch]);

	const activeCitation = citationDrawer ? passageIndex.get(citationDrawer.passageIds[citationDrawer.index] ?? "") ?? null : null;

	const hasBlockingModal =
		mobileGoalsOpen ||
		newGoalOpen ||
		Boolean(renameTarget) ||
		Boolean(deleteGoalTarget) ||
		Boolean(removeSourceTarget) ||
		lockDialogOpen ||
		Boolean(startLessonTarget) ||
		setupOpen;

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing) return;
			if (isTypingSurface(event) || event.metaKey || event.ctrlKey || event.altKey) return;
			if (hasBlockingModal) return;

			if (citationDrawer) {
				if (interactions && !interactions.isElementEligible(citationDrawerRef.current)) return;
				if (event.key === "m" && !event.shiftKey) {
					event.preventDefault();
					setReaderFormat((prev) => (prev === "formatted" ? "raw" : "formatted"));
					return;
				}
				if (event.key === "[") {
					event.preventDefault();
					setCitationDrawer((prev) => (prev ? { ...prev, index: Math.max(0, prev.index - 1) } : null));
					return;
				}
				if (event.key === "]") {
					event.preventDefault();
					setCitationDrawer((prev) =>
						prev ? { ...prev, index: Math.min(prev.passageIds.length - 1, prev.index + 1) } : null,
					);
				}
				return;
			}

			if (interactions && !isInteractionScopeEligible(workspaceRootRef.current, interactions)) return;

			if (event.key === "/") {
				event.preventDefault();
				if (activeTab === "materials" && passageSearchInputRef.current) {
					passageSearchInputRef.current.focus();
				} else {
					goalSearchInputRef.current?.focus();
				}
				return;
			}

			if (event.key === "1") {
				if (!goal) return;
				event.preventDefault();
				switchTab("roadmap");
				return;
			}

			if (event.key === "2") {
				if (!goal) return;
				event.preventDefault();
				switchTab("materials");
				return;
			}

			if (event.key === "3") {
				if (!goal || goal.lockedAt) return;
				event.preventDefault();
				switchTab("add");
				return;
			}

			if (event.key === "n" && !event.shiftKey) {
				if (busy) return;
				event.preventDefault();
				setNewGoalTitle("");
				setNewGoalOpen(true);
				return;
			}

			if ((event.key === "j" || event.key === "k") && !event.shiftKey) {
				if (visibleSidebarGoals.length === 0) return;
				event.preventDefault();
				const currentIndex = visibleSidebarGoals.findIndex((item) => item.id === selected);
				const nextIndex =
					event.key === "j"
						? currentIndex < 0
							? 0
							: Math.min(visibleSidebarGoals.length - 1, currentIndex + 1)
						: currentIndex < 0
							? 0
							: Math.max(0, currentIndex - 1);
				const nextGoal = visibleSidebarGoals[nextIndex];
				if (nextGoal && nextGoal.id !== selected) {
					selectGoal(nextGoal);
				}
				return;
			}

			if (event.key === "m" && !event.shiftKey) {
				if (activeTab !== "materials") return;
				event.preventDefault();
				setReaderFormat((prev) => (prev === "formatted" ? "raw" : "formatted"));
				return;
			}

			if (event.key === "[" || event.key === "]") {
				if (activeTab !== "materials" || !goal || goal.sources.length <= 1) return;
				event.preventDefault();
				const currentIndex = goal.sources.findIndex((source) => source.id === selectedSource?.id);
				const nextIndex =
					event.key === "["
						? currentIndex <= 0
							? 0
							: currentIndex - 1
						: currentIndex < 0
							? 0
							: Math.min(goal.sources.length - 1, currentIndex + 1);
				const nextSource = goal.sources[nextIndex];
				if (nextSource) {
					setPassageSearch("");
					setSelectedSourceId(nextSource.id);
					setHighlightedPassageId(null);
				}
			}
		};

		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [
		activeTab,
		busy,
		citationDrawer,
		goal,
		hasBlockingModal,
		interactions,
		selectGoal,
		selected,
		selectedSource?.id,
		switchTab,
		visibleSidebarGoals,
	]);

	const workspaceTabs = useMemo(() => {
		if (!goal) return [];
		const tabs: Array<{ value: WorkspaceTab; label: string; badge?: ReactNode }> = [
			{
				value: "roadmap",
				label: "Roadmap",
				badge: goal.roadmap ? (
					<span className="font-ui text-[11px] text-muted-foreground tabular-nums">
						{goal.roadmap.lessons.length}
					</span>
				) : undefined,
			},
			{
				value: "materials",
				label: "Materials",
				badge: (
					<span className="font-ui text-[11px] text-muted-foreground tabular-nums">
						{goal.sources.length}
					</span>
				),
			},
		];
		if (!goal.lockedAt) {
			tabs.push({ value: "add", label: "Add material" });
		}
		return tabs;
	}, [goal]);

	const renderGoalList = (searchInputRef?: RefObject<HTMLInputElement | null>) => (
		<div className="flex min-h-0 flex-1 flex-col">
			<div className="space-y-2.5 border-b border-border/60 p-3">
				<div className="relative">
					<SearchIcon
						aria-hidden="true"
						className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
					/>
					<input
						ref={searchInputRef}
						type="search"
						aria-label="Search goals"
						placeholder="Search goals…"
						value={sidebarSearch}
						onChange={(event) => setSidebarSearch(event.target.value)}
						className="h-8 w-full rounded-md border border-border/80 bg-background pl-8 pr-7 font-ui text-xs text-foreground placeholder:text-muted-foreground/70 focus:border-ring"
					/>
					{sidebarSearch && (
						<button
							type="button"
							aria-label="Clear goal search"
							onClick={() => setSidebarSearch("")}
							className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
						>
							<XIcon aria-hidden="true" className="size-3.5" />
						</button>
					)}
				</div>
				{archivedCount > 0 && (
					<SegmentedTabs
						label="Goal visibility filter"
						size="xs"
						value={sidebarFilter}
						onChange={setSidebarFilter}
						className="w-full justify-between"
						options={[
							{ value: "active", label: "Active", badge: <span className="text-muted-foreground tabular-nums">{activeCount}</span> },
							{ value: "archived", label: "Archived", badge: <span className="text-muted-foreground tabular-nums">{archivedCount}</span> },
						]}
					/>
				)}
			</div>

			<nav aria-label="Source learning goals" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
				{visibleSidebarGoals.length === 0 ? (
					<p className="px-2 py-6 text-center text-xs text-muted-foreground">
						{goals.length === 0 ? "No goals yet." : "No matching goals."}
					</p>
				) : (
					visibleSidebarGoals.map((item) => {
						const isSelected = item.id === selected;
						return (
							<div
								key={item.id}
								className={cn(
									"group flex items-center gap-1 rounded-md transition-colors",
									isSelected ? "bg-accent text-foreground" : "text-foreground/90 hover:bg-accent/50",
								)}
							>
								<button
									type="button"
									aria-current={isSelected ? "page" : undefined}
									onClick={() => selectGoal(item)}
									className="min-w-0 flex-1 px-2.5 py-2 text-left"
								>
									<span className="flex items-center gap-1.5">
										{item.pinned && (
											<PinIcon
												aria-label="Pinned"
												className="size-3 shrink-0 text-muted-foreground"
											/>
										)}
										<span className="truncate font-prose text-sm font-medium leading-snug">
											{item.title}
										</span>
									</span>
									<span className="mt-0.5 flex items-center gap-1.5 font-ui text-[11px] text-muted-foreground">
										{item.lockedAt && <LockIcon aria-hidden="true" className="size-2.5 shrink-0" />}
										<span className="truncate">{goalSidebarCaption(item)}</span>
									</span>
								</button>
								<div className="pr-1 opacity-80 transition-opacity group-hover:opacity-100">
									<GoalActionsMenu
										goal={item}
										disabled={busy || uploadingQueue}
										onRename={() => {
											setRenameTarget(item);
											setRenameTitle(item.title);
										}}
										onDuplicate={() => {
											void act({ action: "duplicate", id: item.id });
										}}
										onTogglePin={() => {
											void act({
												action: "meta",
												id: item.id,
												revision: item.revision,
												pinned: !item.pinned,
											});
										}}
										onToggleArchive={() => {
											void act({
												action: "meta",
												id: item.id,
												revision: item.revision,
												archived: !item.archived,
											});
										}}
										onDelete={() => setDeleteGoalTarget(item)}
									/>
								</div>
							</div>
						);
					})
				)}
			</nav>
		</div>
	);

	return (
		<div ref={workspaceRootRef} className="flex h-dvh min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
			<TopBar>
				<h1 className="font-title text-3xl tracking-tight text-foreground">Sources</h1>
				<div className="ml-auto flex items-center gap-2">
					<Button
						type="button"
						size="sm"
						variant="outline"
						className="lg:hidden"
						onClick={() => setMobileGoalsOpen(true)}
					>
						<FolderOpenIcon aria-hidden="true" className="size-3.5" />
						<span className="max-w-36 truncate">{goal?.title ?? "Goals"}</span>
						<ChevronDownIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
					</Button>
					<Button
						type="button"
						size="sm"
						onClick={() => {
							setNewGoalTitle("");
							setNewGoalOpen(true);
						}}
					>
						<PlusIcon aria-hidden="true" className="size-3.5" />
						New goal
					</Button>
				</div>
			</TopBar>

			{error && (
				<div
					role="alert"
					className="flex items-center justify-between gap-3 border-b border-error/40 bg-error/10 px-4 py-2 text-xs text-error"
				>
					<span>{error}</span>
					<button
						type="button"
						aria-label="Dismiss error"
						onClick={() => setError("")}
						className="rounded p-0.5 hover:bg-error/15"
					>
						<XIcon aria-hidden="true" className="size-3.5" />
					</button>
				</div>
			)}

			<div className="flex min-h-0 flex-1 overflow-hidden">
				<aside className="hidden w-[248px] shrink-0 flex-col border-r border-border bg-card/30 lg:flex">
					{renderGoalList(mobileGoalsOpen ? undefined : goalSearchInputRef)}
				</aside>

				<main className="flex min-w-0 flex-1 flex-col overflow-hidden">
					{!goal ? (
						<div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
							<div className="flex size-11 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground">
								<BookOpenIcon aria-hidden="true" className="size-5" />
							</div>
							<div className="max-w-sm space-y-1">
								<h2 className="font-prose text-base font-medium text-foreground">
									{loaded ? "Create a source learning goal" : "Loading goals…"}
								</h2>
								{loaded && (
									<p className="font-prose text-sm text-muted-foreground">
										Collect PDFs, notes, code, or webpages into a goal, build a lesson roadmap, and learn directly from your material.
									</p>
								)}
							</div>
							{loaded && (
								<Button
									type="button"
									size="sm"
									onClick={() => {
										setNewGoalTitle("");
										setNewGoalOpen(true);
									}}
								>
									<PlusIcon aria-hidden="true" className="size-3.5" />
									New goal
								</Button>
							)}
						</div>
					) : (
						<>
							{/* Goal Header */}
							<div className="shrink-0 border-b border-border/80 bg-background px-5 py-4">
								<div className="flex flex-wrap items-start justify-between gap-3">
									<div className="min-w-0 flex-1 space-y-1">
										<div className="flex flex-wrap items-center gap-2">
											<h2 className="truncate font-prose text-xl font-semibold text-foreground">
												{goal.title}
											</h2>
											{goal.lockedAt ? (
												<span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 font-ui text-[11px] text-muted-foreground">
													<LockIcon aria-hidden="true" className="size-3" />
													Locked
												</span>
											) : (
												<span className="inline-flex items-center rounded-full border border-border/70 px-2 py-0.5 font-ui text-[11px] text-muted-foreground">
													Draft
												</span>
											)}
											{goal.archived && (
												<span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-muted px-2 py-0.5 font-ui text-[11px] text-muted-foreground">
													<ArchiveIcon aria-hidden="true" className="size-3" />
													Archived
												</span>
											)}
										</div>
										<p role="status" className="font-ui text-xs text-muted-foreground">
											{goalStatusSummary(goal)}
										</p>
									</div>

									<div className="flex shrink-0 flex-wrap items-center gap-2">
										{!goal.lockedAt && goal.sources.length === 0 && (
											<Button type="button" size="sm" onClick={() => switchTab("add")}>
												<PlusIcon aria-hidden="true" className="size-3.5" />
												Add material
											</Button>
										)}
										{!goal.lockedAt && goal.sources.length > 0 && !goal.roadmap && (
											<Button
												type="button"
												size="sm"
												disabled={!editable}
												onMouseDown={(event) => event.preventDefault()}
												onClick={() => {
													switchTab("roadmap");
													void handleGenerateRoadmap(selectedMode);
												}}
											>
												{goal.status === "generating" ? "Generating…" : "Generate roadmap"}
											</Button>
										)}
										{!goal.lockedAt && goal.roadmap && (
											<>
												<Button
													type="button"
													size="sm"
													variant="outline"
													disabled={!editable}
													onMouseDown={(event) => event.preventDefault()}
													onClick={() => void handleGenerateRoadmap(selectedMode)}
												>
													<RefreshCwIcon aria-hidden="true" className="size-3.5" />
													Regenerate
												</Button>
												<Button
													type="button"
													size="sm"
													disabled={!editable}
													onClick={() => setLockDialogOpen(true)}
												>
													<LockIcon aria-hidden="true" className="size-3.5" />
													Lock &amp; start learning
												</Button>
											</>
										)}
										{goal.lockedAt && nextLesson && (
											<Button
												type="button"
												size="sm"
												disabled={busy}
												onClick={() => handleStartOrContinue(nextLesson)}
											>
												<PlayIcon aria-hidden="true" className="size-3.5" />
												{goal.lessonProgress?.[nextLesson.id]?.canContinue
													? "Continue lesson"
													: "Start next lesson"}
											</Button>
										)}
									</div>
								</div>

								<div className="mt-3.5 flex items-center justify-between gap-3">
									<SegmentedTabs
										label="Goal workspace tabs"
										value={activeTab}
										onChange={(next) => switchTab(next)}
										options={workspaceTabs}
									/>
								</div>
							</div>

							{/* Tab Content */}
							<div className="min-h-0 flex-1 overflow-y-auto">
								{activeTab === "roadmap" && (
									<div className="mx-auto max-w-4xl space-y-5 p-5">
										{goal.status === "generating" && (
											<GenerationProgress
												job={goal.job}
												cancelling={cancelling}
												onCancel={() => void handleCancelGeneration()}
											/>
										)}

										{goal.status === "failed" && (
											<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-error/40 bg-error/10 px-4 py-3">
												<p className="font-prose text-sm text-error">
													{goal.message || "Roadmap generation failed."}
												</p>
												{!goal.lockedAt && (
													<Button
														type="button"
														size="sm"
														variant="outline"
														disabled={!editable || !goal.sources.length}
														onMouseDown={(event) => event.preventDefault()}
														onClick={() => void handleGenerateRoadmap(selectedMode)}
													>
														Try again
													</Button>
												)}
											</div>
										)}

										{!goal.lockedAt && goal.sources.length > 0 && goal.status !== "generating" && (
											<GenerateRoadmapPanel
												sources={goal.sources}
												focusValue={goalFocusDraft}
												savedFocus={goal.focus ?? ""}
												hasRoadmap={Boolean(goal.roadmap)}
												mode={selectedMode}
												disabled={!editable}
												onModeChange={(next) =>
													setModeByGoal((prev) => ({ ...prev, [goal.id]: next }))
												}
												onFocusChange={(next) =>
													setFocusDraftByGoal((prev) => ({ ...prev, [goal.id]: next }))
												}
												onSaveFocus={() => {
													if (goal) void saveGoalFocus(goal, goalFocusDraft);
												}}
												onGenerate={(mode) => void handleGenerateRoadmap(mode)}
											/>
										)}

										{goal.lockedAt && goal.focus && (
											<RoadmapFocusField
												value={goal.focus}
												savedValue={goal.focus}
												disabled
												locked
												onChange={() => {}}
												onSave={() => {}}
											/>
										)}

										{!goal.roadmap && goal.status !== "generating" && goal.sources.length === 0 && (
											<div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-card/30 px-6 py-12 text-center">
												<h3 className="font-prose text-base font-medium text-foreground">
													No materials yet
												</h3>
												<p className="max-w-md font-prose text-sm text-muted-foreground">
													Add files, pasted notes, or webpages first.
												</p>
												<Button type="button" size="sm" onClick={() => switchTab("add")}>
													<PlusIcon aria-hidden="true" className="size-3.5" />
													Add material
												</Button>
											</div>
										)}

										{goal.roadmap && (
											<>
												{/* All-complete celebration banner (locked goals only when every lesson is finished) */}
												{goal.lockedAt && !nextLesson && (
													<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-success/35 bg-success/10 px-4 py-3">
														<div className="flex items-center gap-2.5">
															<CheckCircle2Icon aria-hidden="true" className="size-4 text-success" />
															<span className="font-prose text-sm font-medium text-foreground">
																All {plural(goal.roadmap.lessons.length, "lesson")} complete.
															</span>
														</div>
														<Button
															type="button"
															size="sm"
															variant="outline"
															disabled={busy}
															onClick={() => void act({ action: "duplicate", id: goal.id })}
														>
															<CopyIcon aria-hidden="true" className="size-3.5" />
															Duplicate as draft
														</Button>
													</div>
												)}

												{/* Draft Lock Callout */}
												{!goal.lockedAt && (
													<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card/70 px-4 py-3">
														<p className="font-prose text-sm text-muted-foreground">
															Review the roadmap and citations, then lock to begin learning.
														</p>
														<Button
															type="button"
															size="sm"
															disabled={!editable}
															onClick={() => setLockDialogOpen(true)}
														>
															<LockIcon aria-hidden="true" className="size-3.5" />
															Lock &amp; start learning
														</Button>
													</div>
												)}

												{/* Collapsible Interactive Roadmap Diagram */}
												<section
													aria-label="Roadmap diagram"
													className="rounded-xl border border-border/70 bg-card/30 px-4 py-3"
												>
													<div className="flex flex-wrap items-center justify-between gap-2">
														<button
															type="button"
															aria-expanded={mapOpen}
															onClick={() => setMapOpen((v) => !v)}
															className="inline-flex items-center gap-1.5 font-ui text-xs uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
														>
															{mapOpen ? (
																<ChevronDownIcon className="size-3.5" aria-hidden="true" />
															) : (
																<ChevronRightIcon className="size-3.5" aria-hidden="true" />
															)}
															Lesson map
														</button>
														{mapOpen && goal.lockedAt && (
															<div className="flex items-center gap-3 font-ui text-[11px] text-muted-foreground">
																<span className="inline-flex items-center gap-1.5">
																	<span className="size-2 border border-line-strong bg-background" />
																	Complete
																</span>
																<span className="inline-flex items-center gap-1.5">
																	<span className="size-2 border border-line-strong bg-warning/40" />
																	Active
																</span>
																<span className="inline-flex items-center gap-1.5">
																	<span className="size-2 border border-border bg-card" />
																	Upcoming
																</span>
															</div>
														)}
													</div>
													{mapOpen && (
														<div className="relative mt-3 overflow-x-auto py-1">
															<PlanDiagram
																layout={roadmapPlan.layout}
																nodes={goal.roadmap.lessons}
																edges={goal.roadmap.edges}
																statusOf={diagramStatusOf}
																glowId={focusedLessonId ?? (goal.lockedAt ? nextLesson?.id ?? null : null)}
																markerId={marker}
																pad={Math.max(GRAPH_PAD + 16, GLOW_REACH)}
																textCap={appearance.proseFontSize}
																nodeLink={(id) => ({ href: `#lesson-${id}`, label: "Focus lesson" })}
																onNodeClick={(href, event) => {
																	event.preventDefault();
																	const id = href.replace(/^#lesson-/, "");
																	focusLesson(id, true);
																}}
															/>
															<PlanLayoutProbe probe={roadmapPlan.probe} />
														</div>
													)}
												</section>

												{/* Compact Collapsible Lessons List with Expand All / Collapse All */}
												<section aria-label="Roadmap lessons" className="space-y-2.5">
													<div className="flex items-center justify-between gap-2 px-1">
														<h3 className="font-ui text-xs uppercase tracking-wider text-muted-foreground">
															Lessons · {goal.roadmap.lessons.length}
														</h3>
														<Button
															type="button"
															size="xs"
															variant="ghost"
															onClick={() => {
																const allIds = goal.roadmap!.lessons.map((l) => l.id);
																const allExpanded = allIds.every((id) => expandedLessons.has(id));
																setExpandedLessons(allExpanded ? new Set() : new Set(allIds));
															}}
															className="font-ui text-xs text-muted-foreground hover:text-foreground"
														>
															{goal.roadmap.lessons.every((l) => expandedLessons.has(l.id))
																? "Collapse all"
																: "Expand all"}
														</Button>
													</div>

													<div className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/70 bg-card/30">
														{goal.roadmap.lessons.map((lesson, index) => {
															const progress = goal.lessonProgress?.[lesson.id];
															const isFocused = focusedLessonId === lesson.id;
															const isExpanded = expandedLessons.has(lesson.id);
															const actionLabel = progress?.canContinue
																? "Continue"
																: progress?.canRestart
																	? "Restart"
																	: "Start";
															return (
																<article
																	key={lesson.id}
																	id={`lesson-${lesson.id}`}
																	className={cn(
																		"scroll-m-6 transition-colors",
																		isFocused ? "bg-card/80" : "hover:bg-card/50",
																	)}
																>
																	<div className="flex items-center gap-2.5 px-3.5 py-2.5">
																		<button
																			type="button"
																			aria-expanded={isExpanded}
																			onClick={() => toggleLessonExpanded(lesson.id)}
																			className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
																		>
																			{isExpanded ? (
																				<ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
																			) : (
																				<ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
																			)}
																			<span className="w-4 shrink-0 font-ui text-xs tabular-nums text-muted-foreground/70">
																				{index + 1}
																			</span>
																			<h4 className="min-w-0 truncate font-prose text-sm font-medium text-foreground">
																				{lesson.title}
																			</h4>
																			<LessonStatusBadge progress={progress} locked={Boolean(goal.lockedAt)} />
																			<span className="ml-auto hidden shrink-0 font-ui text-[11px] text-muted-foreground sm:inline">
																				{plural(lesson.passageIds.length, "passage")}
																			</span>
																		</button>

																		{goal.lockedAt && (
																			<Button
																				type="button"
																				size="xs"
																				variant={
																					nextLesson?.id === lesson.id
																						? "default"
																						: progress?.canContinue
																							? "outline"
																							: "ghost"
																				}
																				disabled={busy}
																				onClick={() => handleStartOrContinue(lesson)}
																				className="shrink-0"
																			>
																				{progress?.canContinue ? (
																					<PlayIcon aria-hidden="true" className="size-3" />
																				) : progress?.canRestart ? (
																					<RotateCcwIcon aria-hidden="true" className="size-3" />
																				) : (
																					<PlayIcon aria-hidden="true" className="size-3" />
																				)}
																				{actionLabel}
																			</Button>
																		)}
																	</div>

																	{isExpanded && (
																		<div className="space-y-3 border-t border-border/40 bg-background/40 px-4 py-3 pl-11">
																			<p className="font-prose text-sm leading-relaxed text-muted-foreground">
																				{lesson.summary}
																			</p>

																			{lesson.objectives.length > 0 && (
																				<div className="space-y-1">
																					<p className="font-ui text-[11px] uppercase tracking-wider text-muted-foreground">
																						Objectives
																						{progress && goal.lockedAt && progress.totalObjectives > 0
																							? ` · ${progress.masteredObjectives}/${progress.totalObjectives}`
																							: ""}
																					</p>
																					<ul className="list-disc space-y-1 pl-4 font-prose text-xs text-foreground/85">
																						{lesson.objectives.map((objective) => (
																							<li key={objective}>{objective}</li>
																						))}
																					</ul>
																				</div>
																			)}

																			{lesson.passageIds.length > 0 && (
																				<div className="space-y-1.5">
																					<p className="font-ui text-[11px] uppercase tracking-wider text-muted-foreground">
																						Citations
																					</p>
																					<div className="flex flex-wrap items-center gap-1.5">
																						{lesson.passageIds.map((pid, idx) => {
																							const lookup = passageIndex.get(pid);
																							const shortName = lookup
																								? shortLocation(
																										lookup.source.name,
																										lookup.passage.location,
																										lookup.passageNumber,
																									)
																								: `Passage ${idx + 1}`;
																							const fullTitle = lookup
																								? `${lookup.source.name} — ${lookup.passage.location}`
																								: `Passage ${idx + 1}`;
																							return (
																								<button
																									key={pid}
																									type="button"
																									title={fullTitle}
																									onClick={() =>
																										setCitationDrawer({
																											lessonTitle: lesson.title,
																											passageIds: lesson.passageIds,
																											index: idx,
																										})
																									}
																									className="inline-flex max-w-60 items-center gap-1.5 rounded-md border border-border/70 bg-background px-2 py-1 font-ui text-[11px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
																								>
																									{lookup && <SourceKindIcon kind={lookup.source.kind} className="size-3 shrink-0" />}
																									<span className="truncate">{shortName}</span>
																								</button>
																							);
																						})}
																					</div>
																				</div>
																			)}
																		</div>
																	)}
																</article>
															);
														})}
													</div>
												</section>
											</>
										)}
									</div>
								)}

								{activeTab === "materials" && (
									<div className="flex h-full min-h-0 flex-col">
										{/* Materials toolbar */}
										<div className="flex flex-wrap items-center gap-2 border-b border-border/70 px-5 py-3">
											{returnToRoadmap && (
												<Button
													type="button"
													size="xs"
													variant="outline"
													onClick={() => {
														setReturnToRoadmap(false);
														switchTab("roadmap");
													}}
												>
													<ArrowLeftIcon aria-hidden="true" className="size-3" />
													Back to roadmap
												</Button>
											)}
											<div className="relative min-w-48 flex-1 max-w-md">
												<SearchIcon
													aria-hidden="true"
													className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
												/>
												<input
													ref={passageSearchInputRef}
													type="search"
													aria-label="Search passages in this goal"
													placeholder="Search passages across all materials…"
													value={passageSearch}
													onChange={(event) => setPassageSearch(event.target.value)}
													className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-7 font-ui text-xs text-foreground placeholder:text-muted-foreground/70 focus:border-ring"
												/>
												{passageSearch && (
													<button
														type="button"
														aria-label="Clear passage search"
														onClick={() => setPassageSearch("")}
														className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
													>
														<XIcon aria-hidden="true" className="size-3.5" />
													</button>
												)}
											</div>
											{passageSearch.trim() && (
												<span className="font-ui text-xs text-muted-foreground tabular-nums">
													{plural(passageSearchResults.matches.length, "match", "matches")}
												</span>
											)}
											<div className="ml-auto flex items-center gap-2">
												<SegmentedTabs
													label="Passage view mode"
													size="xs"
													value={readerFormat}
													onChange={setReaderFormat}
													options={[
														{ value: "formatted", label: "Formatted" },
														{ value: "raw", label: "Raw text" },
													]}
												/>
												{!goal.lockedAt && (
													<Button type="button" size="xs" variant="outline" onClick={() => switchTab("add")}>
														<PlusIcon aria-hidden="true" className="size-3" />
														Add
													</Button>
												)}
											</div>
										</div>

										{goal.sources.length === 0 ? (
											<div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
												<p className="font-prose text-sm text-muted-foreground">
													No source materials added to this goal yet.
												</p>
												{!goal.lockedAt && (
													<Button type="button" size="sm" onClick={() => switchTab("add")}>
														<PlusIcon aria-hidden="true" className="size-3.5" />
														Add material
													</Button>
												)}
											</div>
										) : (
											<div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[248px_minmax(0,1fr)]">
												{/* Source list */}
												<div className="border-b border-border/70 bg-card/20 p-2 md:overflow-y-auto md:border-b-0 md:border-r">
													<div className="space-y-0.5">
														{goal.sources.map((source) => {
															const isSelected = !passageSearch.trim() && source.id === selectedSource?.id;
															const matchCount = passageSearchResults.countsBySource.get(source.id);
															return (
																<div
																	key={source.id}
																	className={cn(
																		"group flex items-center gap-1 rounded-md transition-colors",
																		isSelected ? "bg-accent text-foreground" : "hover:bg-accent/50",
																	)}
																>
																	<button
																		type="button"
																		onClick={() => {
																			setPassageSearch("");
																			setSelectedSourceId(source.id);
																			setHighlightedPassageId(null);
																		}}
																		className="flex min-w-0 flex-1 items-start gap-2 px-2.5 py-2 text-left"
																	>
																		<SourceKindIcon
																			kind={source.kind}
																			className="mt-0.5 text-muted-foreground"
																		/>
																		<span className="min-w-0 flex-1">
																			<span className="block truncate font-prose text-sm font-medium">
																				{source.name}
																			</span>
																			<span className="block font-ui text-[11px] tabular-nums text-muted-foreground">
																				{plural(source.passages.length, "passage")} · {SOURCE_ROLE_LABELS[sourceRole(source)]}
																				{matchCount ? ` · ${plural(matchCount, "match", "matches")}` : ""}
																			</span>
																		</span>
																	</button>
																	{!goal.lockedAt && (
																		<button
																			type="button"
																			aria-label={`Remove ${source.name}`}
																			disabled={!editable}
																			onClick={(event) => {
																				event.stopPropagation();
																				setRemoveSourceTarget(source);
																			}}
																			className="mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-70 transition-colors hover:bg-error/15 hover:text-error group-hover:opacity-100 disabled:opacity-30"
																		>
																			<Trash2Icon aria-hidden="true" className="size-3.5" />
																		</button>
																	)}
																</div>
															);
														})}
													</div>
												</div>

												{/* Reader pane */}
												<div className="min-h-0 overflow-y-auto p-5">
													{passageSearch.trim() ? (
														<div className="mx-auto max-w-3xl space-y-3">
															{passageSearchResults.matches.length === 0 ? (
																<p className="py-8 text-center font-prose text-sm text-muted-foreground">
																	No passages match “{passageSearch.trim()}”.
																</p>
															) : (
																passageSearchResults.matches.map(({ source, passage, passageNumber }) => (
																	<div
																		key={passage.id}
																		className="rounded-xl border border-border/80 bg-card/40 p-4"
																	>
																		<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
																			<div className="flex min-w-0 items-center gap-2 font-ui text-xs text-muted-foreground">
																				<SourceKindIcon kind={source.kind} />
																				<span className="truncate font-medium text-foreground">
																					{source.name}
																				</span>
																				<span>·</span>
																				<span>{shortLocation(source.name, passage.location, passageNumber)}</span>
																			</div>
																			<Button
																				type="button"
																				size="xs"
																				variant="outline"
																				onClick={() => openPassageInMaterials(passage.id, returnToRoadmap)}
																			>
																				Open in source
																			</Button>
																		</div>
																		<p className="font-prose text-sm leading-relaxed text-foreground/90">
																			{highlightQuery(searchExcerpt(passage.text, passageSearch), passageSearch)}
																		</p>
																	</div>
																))
															)}
														</div>
													) : (
														selectedSource && (
															<div className="mx-auto max-w-3xl space-y-4">
																<div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-3">
																	<div className="min-w-0 space-y-0.5">
																		<div className="flex items-center gap-2">
																			<SourceKindIcon kind={selectedSource.kind} className="text-muted-foreground" />
																			<h3 className="truncate font-prose text-lg font-semibold text-foreground">
																				{selectedSource.name}
																			</h3>
																		</div>
																		<div className="flex flex-wrap items-center gap-3 font-ui text-xs text-muted-foreground">
																			<span>{plural(selectedSource.passages.length, "passage")}</span>
																			{selectedSource.url && (
																				<a
																					href={selectedSource.url}
																					target="_blank"
																					rel="noreferrer"
																					className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-foreground"
																				>
																					Original webpage
																					<ExternalLinkIcon aria-hidden="true" className="size-3" />
																				</a>
																			)}
																		</div>
																	</div>
																	<div className="flex flex-wrap items-center gap-2">
																		<SourceRoleSelect
																			value={sourceRole(selectedSource)}
																			disabled={!editable}
																			locked={Boolean(goal.lockedAt)}
																			onChange={(role: SourceRole) =>
																				void act({
																					action: "setRole",
																					id: goal.id,
																					revision: goal.revision,
																					sourceId: selectedSource.id,
																					role,
																				})
																			}
																		/>
																		{!goal.lockedAt && (
																			<Button
																				type="button"
																				size="xs"
																				variant="ghost"
																				disabled={!editable}
																				onClick={() => setRemoveSourceTarget(selectedSource)}
																				className="text-muted-foreground hover:text-error"
																			>
																				<Trash2Icon aria-hidden="true" className="size-3.5" />
																				Remove source
																			</Button>
																		)}
																	</div>
																</div>

																<div className="space-y-4">
																	{selectedSource.passages.map((passage, index) => {
																		const highlighted = highlightedPassageId === passage.id;
																		return (
																			<section
																				key={passage.id}
																				id={passage.id}
																				className={cn(
																					"scroll-m-6 rounded-xl border bg-card/30 p-4 transition-colors",
																					highlighted ? "border-ring bg-card/70" : "border-border/70",
																				)}
																			>
																				<header className="mb-3 flex items-center justify-between gap-2 border-b border-border/50 pb-2 font-ui text-[11px] text-muted-foreground">
																					<span className="truncate">{passage.location}</span>
																					<span className="shrink-0 tabular-nums opacity-75">Passage {index + 1}</span>
																				</header>
																				{readerFormat === "formatted" ? (
																					<div className="lh-prose text-foreground">
																						<HostMarkdown text={passage.text} />
																					</div>
																				) : (
																					<pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground/90">
																						{passage.text}
																					</pre>
																				)}
																			</section>
																		);
																	})}
																</div>
															</div>
														)
													)}
												</div>
											</div>
										)}
									</div>
								)}

								{activeTab === "add" && !goal.lockedAt && (
									<div className="mx-auto max-w-2xl space-y-5 p-5">
										<div className="flex flex-wrap items-center justify-between gap-3">
											<SegmentedTabs
												label="Add material method"
												value={addMode}
												onChange={setAddMode}
												options={[
													{ value: "file", label: "Upload files" },
													{ value: "text", label: "Paste text" },
													{ value: "url", label: "Webpage URL" },
												]}
											/>
										</div>

										{addFeedback && (
											<div
												role="status"
												className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success/40 bg-success/10 px-3.5 py-2.5 text-xs text-foreground"
											>
												<span className="inline-flex items-center gap-2">
													<CheckIcon aria-hidden="true" className="size-3.5 text-success" />
													{addFeedback}
												</span>
												<div className="flex items-center gap-2">
													<Button type="button" size="xs" variant="ghost" onClick={() => switchTab("materials")}>
														View materials
													</Button>
													{goal.sources.length > 0 && (
														<Button
															type="button"
															size="xs"
															disabled={!editable}
															onClick={() => {
																switchTab("roadmap");
																void handleGenerateRoadmap(selectedMode);
															}}
														>
															Generate roadmap
														</Button>
													)}
												</div>
											</div>
										)}

										{addMode === "file" && (
											<div className="space-y-4">
												<div
													role="button"
													tabIndex={editable ? 0 : -1}
													aria-label="Drop files here or click to choose files"
													onDragOver={(event) => {
														event.preventDefault();
														if (editable) setDragOver(true);
													}}
													onDragLeave={() => setDragOver(false)}
													onDrop={handleDrop}
													onClick={() => {
														if (editable) fileInputRef.current?.click();
													}}
													onKeyDown={(event) => {
														if (!editable) return;
														if (event.key === "Enter" || event.key === " ") {
															event.preventDefault();
															fileInputRef.current?.click();
														}
													}}
													className={cn(
														"flex cursor-pointer flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed px-6 py-10 text-center transition-colors",
														dragOver
															? "border-ring bg-accent/60"
															: "border-border bg-card/30 hover:border-muted-foreground/60 hover:bg-card/60",
														!editable && "cursor-not-allowed opacity-50",
													)}
												>
													<UploadCloudIcon aria-hidden="true" className="size-6 text-muted-foreground" />
													<div className="space-y-1">
														<p className="font-prose text-sm font-medium text-foreground">
															Drop files here, or click to browse
														</p>
														<p className="font-ui text-xs text-muted-foreground">
															Text, code, Markdown, or text-based PDF · up to 20 MB per file
														</p>
													</div>
													<input
														ref={fileInputRef}
														type="file"
														multiple
														aria-label="Upload source files"
														disabled={!editable}
														className="sr-only"
														onChange={(event) => {
															if (event.target.files?.length) enqueueFiles(event.target.files);
															event.target.value = "";
														}}
													/>
												</div>

												{uploadQueue.length > 0 && (
													<div className="rounded-xl border border-border/80 bg-card/40 p-3.5">
														<div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
															<span className="font-ui text-xs text-muted-foreground">
																Upload queue · {uploadQueue.length}
															</span>
															<div className="flex items-center gap-1.5">
																{uploadingQueue && (
																	<Button
																		type="button"
																		size="xs"
																		variant="outline"
																		onClick={() => {
																			cancelUploadRef.current = true;
																		}}
																	>
																		Cancel remaining
																	</Button>
																)}
																{!uploadingQueue &&
																	uploadQueue.some(
																		(item) =>
																			(item.status === "error" || item.status === "cancelled") &&
																			item.size <= MAX_FILE_BYTES,
																	) && (
																		<Button type="button" size="xs" variant="outline" onClick={retryFailedUploads}>
																			Retry failed
																		</Button>
																	)}
																{!uploadingQueue && (
																	<Button
																		type="button"
																		size="xs"
																		variant="ghost"
																		onClick={() => setUploadQueue([])}
																	>
																		Clear
																	</Button>
																)}
															</div>
														</div>
														<ul className="space-y-1.5">
															{uploadQueue.map((item) => (
																<li
																	key={item.id}
																	className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-background px-3 py-2 text-xs"
																>
																	<div className="min-w-0 flex-1">
																		<p className="truncate font-prose text-sm text-foreground">{item.name}</p>
																		<p className="font-ui text-[11px] text-muted-foreground">
																			{formatBytes(item.size)}
																			{item.error ? ` · ${item.error}` : ""}
																		</p>
																	</div>
																	<span
																		className={cn(
																			"shrink-0 font-ui text-[11px]",
																			item.status === "done" && "text-success",
																			item.status === "error" && "text-error",
																			item.status === "extracting" && "text-foreground",
																			(item.status === "queued" || item.status === "cancelled") &&
																				"text-muted-foreground",
																		)}
																	>
																		{item.status === "queued" && "Queued"}
																		{item.status === "extracting" && "Extracting…"}
																		{item.status === "done" &&
																			(item.passagesCount
																				? `Added · ${plural(item.passagesCount, "passage")}`
																				: "Added")}
																		{item.status === "error" && "Failed"}
																		{item.status === "cancelled" && "Cancelled"}
																	</span>
																</li>
															))}
														</ul>
													</div>
												)}
											</div>
										)}

										{addMode === "text" && (
											<form
												className="space-y-4 rounded-xl border border-border/80 bg-card/30 p-4"
												onSubmit={async (event) => {
													event.preventDefault();
													if (!editable || !draft.text.trim()) return;
													const beforeCount = goal.sources.length;
													const result = await act({
														action: "add",
														id: goal.id,
														revision: goal.revision,
														name: draft.textName,
														text: draft.text,
													});
													if (result.ok) {
														const updated = result.goals?.find((g) => g.id === goal.id);
														const added =
															updated && updated.sources.length > beforeCount
																? updated.sources[updated.sources.length - 1]
																: undefined;
														updateDraft(goal.id, { text: "", textName: "" });
														setAddFeedback(
															added
																? `Added “${added.name}” (${plural(added.passages.length, "passage")} extracted).`
																: "Material added.",
														);
													}
												}}
											>
												<div className="space-y-1.5">
													<label htmlFor={pasteNameId} className="block font-ui text-xs text-muted-foreground">
														Source name (optional)
													</label>
													<input
														id={pasteNameId}
														type="text"
														maxLength={500}
														placeholder="e.g. Lecture 4 notes"
														value={draft.textName}
														disabled={!editable}
														onChange={(event) => updateDraft(goal.id, { textName: event.target.value })}
														className={inputClass}
													/>
												</div>
												<div className="space-y-1.5">
													<div className="flex items-center justify-between">
														<label htmlFor={pasteTextId} className="block font-ui text-xs text-muted-foreground">
															Material text
														</label>
														{draft.text.length > 0 && (
															<span className="font-ui text-[11px] text-muted-foreground tabular-nums">
																{draft.text.length.toLocaleString()} chars
															</span>
														)}
													</div>
													<textarea
														id={pasteTextId}
														rows={10}
														maxLength={1000000}
														placeholder="Paste text, Markdown, or code…"
														value={draft.text}
														disabled={!editable}
														onChange={(event) => updateDraft(goal.id, { text: event.target.value })}
														className={cn(inputClass, "min-h-44 font-mono text-xs leading-relaxed")}
													/>
												</div>
												<div className="flex justify-end">
													<Button type="submit" size="sm" disabled={!editable || !draft.text.trim()}>
														Add text
													</Button>
												</div>
											</form>
										)}

										{addMode === "url" && (
											<form
												className="space-y-4 rounded-xl border border-border/80 bg-card/30 p-4"
												onSubmit={async (event) => {
													event.preventDefault();
													if (!editable || !draft.url.trim()) return;
													const beforeCount = goal.sources.length;
													const result = await act({
														action: "add",
														id: goal.id,
														revision: goal.revision,
														name: draft.urlName,
														url: draft.url.trim(),
													});
													if (result.ok) {
														const updated = result.goals?.find((g) => g.id === goal.id);
														const added =
															updated && updated.sources.length > beforeCount
																? updated.sources[updated.sources.length - 1]
																: undefined;
														updateDraft(goal.id, { url: "", urlName: "" });
														setAddFeedback(
															added
																? `Added “${added.name}” (${plural(added.passages.length, "passage")} extracted).`
																: "Webpage added.",
														);
													}
												}}
											>
												<div className="space-y-1.5">
													<label htmlFor={urlFieldId} className="block font-ui text-xs text-muted-foreground">
														Webpage URL
													</label>
													<input
														id={urlFieldId}
														type="url"
														required
														placeholder="https://example.com/article"
														value={draft.url}
														disabled={!editable}
														onChange={(event) => updateDraft(goal.id, { url: event.target.value })}
														className={inputClass}
													/>
												</div>
												<div className="space-y-1.5">
													<label htmlFor={urlNameId} className="block font-ui text-xs text-muted-foreground">
														Source name (optional)
													</label>
													<input
														id={urlNameId}
														type="text"
														maxLength={500}
														placeholder="Defaults to page title"
														value={draft.urlName}
														disabled={!editable}
														onChange={(event) => updateDraft(goal.id, { urlName: event.target.value })}
														className={inputClass}
													/>
												</div>
												<div className="flex justify-end">
													<Button type="submit" size="sm" disabled={!editable || !draft.url.trim()}>
														{busy ? "Fetching…" : "Add webpage"}
													</Button>
												</div>
											</form>
										)}
									</div>
								)}
							</div>
						</>
					)}
				</main>
			</div>

			{/* Mobile Goal Drawer */}
			<HostDialog
				open={mobileGoalsOpen}
				onClose={() => setMobileGoalsOpen(false)}
				aria-label="Source learning goals"
				backdropProps={{ className: "fixed inset-0 bg-background/80" }}
				frame={
					<div className="fixed inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-border bg-background shadow-2xl" />
				}
			>
				<div className="flex items-center justify-between border-b border-border px-3 py-3">
					<h2 className="font-ui text-xs font-semibold uppercase tracking-wider text-muted-foreground">
						Goals
					</h2>
					<button
						type="button"
						aria-label="Close goals list"
						onClick={() => setMobileGoalsOpen(false)}
						className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
					>
						<XIcon aria-hidden="true" className="size-4" />
					</button>
				</div>
				{renderGoalList(mobileGoalsOpen ? goalSearchInputRef : undefined)}
			</HostDialog>

			{/* New Goal Modal */}
			<HostDialog
				open={newGoalOpen}
				onClose={() => {
					if (!busy) setNewGoalOpen(false);
				}}
				aria-label="New learning goal"
				backdropProps={{ className: "fixed inset-0 flex items-center justify-center bg-background/80 p-4" }}
				frame={
					<div className="settings-dialog-pop w-full max-w-md rounded-xl border border-border bg-background p-5 text-foreground shadow-lg" />
				}
			>
				<form
					className="space-y-4"
					onSubmit={async (event) => {
						event.preventDefault();
						if (!newGoalTitle.trim() || busy) return;
						const result = await act({ action: "create", title: newGoalTitle.trim() });
						if (result.ok) {
							setNewGoalTitle("");
							setNewGoalOpen(false);
						}
					}}
				>
					<h2 className="font-ui text-sm font-semibold text-foreground">New learning goal</h2>
					<div className="space-y-1.5">
						<label htmlFor={newGoalInputId} className="block font-ui text-xs text-muted-foreground">
							Goal title
						</label>
						<input
							id={newGoalInputId}
							type="text"
							maxLength={2000}
							placeholder="What do you want to learn?"
							value={newGoalTitle}
							disabled={busy}
							onChange={(event) => setNewGoalTitle(event.target.value)}
							className={inputClass}
						/>
					</div>
					<div className="flex justify-end gap-2">
						<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setNewGoalOpen(false)}>
							Cancel
						</Button>
						<Button type="submit" size="sm" disabled={busy || !newGoalTitle.trim()}>
							Create goal
						</Button>
					</div>
				</form>
			</HostDialog>

			{/* Rename Goal Modal */}
			<HostDialog
				open={Boolean(renameTarget)}
				onClose={() => {
					if (!busy) setRenameTarget(null);
				}}
				aria-label="Rename goal"
				backdropProps={{ className: "fixed inset-0 flex items-center justify-center bg-background/80 p-4" }}
				frame={
					<div className="settings-dialog-pop w-full max-w-md rounded-xl border border-border bg-background p-5 text-foreground shadow-lg" />
				}
			>
				<form
					className="space-y-4"
					onSubmit={async (event) => {
						event.preventDefault();
						if (!renameTarget || !renameTitle.trim() || busy) return;
						const result = await act({
							action: "rename",
							id: renameTarget.id,
							revision: renameTarget.revision,
							title: renameTitle.trim(),
						});
						if (result.ok) setRenameTarget(null);
					}}
				>
					<h2 className="font-ui text-sm font-semibold text-foreground">Rename goal</h2>
					<div className="space-y-1.5">
						<label htmlFor={renameInputId} className="block font-ui text-xs text-muted-foreground">
							Goal title
						</label>
						<input
							id={renameInputId}
							type="text"
							maxLength={2000}
							value={renameTitle}
							disabled={busy}
							onChange={(event) => setRenameTitle(event.target.value)}
							className={inputClass}
						/>
					</div>
					<div className="flex justify-end gap-2">
						<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setRenameTarget(null)}>
							Cancel
						</Button>
						<Button type="submit" size="sm" disabled={busy || !renameTitle.trim()}>
							Save name
						</Button>
					</div>
				</form>
			</HostDialog>

			{/* Start / Restart Unstarted Lesson Modal (Scoped LearningModePicker) */}
			<HostDialog
				open={Boolean(startLessonTarget)}
				onClose={() => {
					if (!busy) setStartLessonTarget(null);
				}}
				aria-label="Start lesson"
				backdropProps={{ className: "fixed inset-0 flex items-center justify-center bg-background/80 p-4" }}
				frame={
					<div className="settings-dialog-pop w-full max-w-md rounded-xl border border-border bg-background p-5 text-foreground shadow-lg" />
				}
			>
				{startLessonTarget && goal && (
					<div className="space-y-4">
						<div className="space-y-1">
							<h2 className="font-ui text-sm font-semibold text-foreground">
								{goal.lessonProgress?.[startLessonTarget.id]?.canRestart ? "Restart lesson" : "Start lesson"}
							</h2>
							<p className="font-prose text-base font-medium text-foreground">{startLessonTarget.title}</p>
							<p className="font-prose text-sm text-muted-foreground">{startLessonTarget.summary}</p>
						</div>

						<div className="space-y-2">
							<span className="block font-ui text-xs text-muted-foreground">Advancement mode</span>
							<LearningModePicker value={preferredMode} onChange={setPreferredMode} disabled={busy} />
							{preferredMode && (
								<p className="font-prose text-xs text-muted-foreground">
									{learningModes.find((item) => item.value === preferredMode)?.description}
								</p>
							)}
						</div>

						<div className="flex justify-end gap-2 pt-1">
							<Button
								type="button"
								size="sm"
								variant="ghost"
								disabled={busy}
								onClick={() => setStartLessonTarget(null)}
							>
								Cancel
							</Button>
							<Button
								type="button"
								size="sm"
								disabled={busy || !preferredMode}
								onClick={async () => {
									if (!preferredMode) return;
									const target = startLessonTarget;
									const result = await act({
										action: "start",
										id: goal.id,
										revision: goal.revision,
										lessonId: target.id,
										mode: preferredMode,
									});
									if (result.ok) setStartLessonTarget(null);
								}}
							>
								<PlayIcon aria-hidden="true" className="size-3.5" />
								{goal.lessonProgress?.[startLessonTarget.id]?.canRestart ? "Restart lesson" : "Start lesson"}
							</Button>
						</div>
					</div>
				)}
			</HostDialog>

			{/* Citation Preview Drawer */}
			<HostDialog
				open={Boolean(citationDrawer)}
				onClose={() => setCitationDrawer(null)}
				aria-label="Citation preview"
				backdropProps={{ className: "fixed inset-0 bg-background/75" }}
				frame={
					<div
						ref={citationDrawerRef}
						className="fixed inset-y-0 right-0 flex w-full max-w-xl flex-col border-l border-border bg-background text-foreground shadow-2xl"
					/>
				}
			>
				{citationDrawer && (
					<>
						<div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
							<div className="min-w-0 space-y-1">
								<p className="truncate font-ui text-[11px] uppercase tracking-wider text-muted-foreground">
									{citationDrawer.lessonTitle}
								</p>
								{activeCitation ? (
									<>
										<div className="flex items-center gap-2">
											<SourceKindIcon kind={activeCitation.source.kind} className="text-muted-foreground" />
											<h2 className="truncate font-prose text-base font-semibold text-foreground">
												{activeCitation.source.name}
											</h2>
										</div>
										<p className="font-ui text-xs text-muted-foreground">
											{activeCitation.passage.location}
										</p>
									</>
								) : (
									<h2 className="font-prose text-base font-semibold text-foreground">Passage unavailable</h2>
								)}
							</div>
							<button
								type="button"
								aria-label="Close citation preview"
								onClick={() => setCitationDrawer(null)}
								className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
							>
								<XIcon aria-hidden="true" className="size-4" />
							</button>
						</div>

						<div className="flex items-center justify-between gap-2 border-b border-border/70 px-5 py-2.5">
							<SegmentedTabs
								label="Citation view mode"
								size="xs"
								value={readerFormat}
								onChange={setReaderFormat}
								options={[
									{ value: "formatted", label: "Formatted" },
									{ value: "raw", label: "Raw text" },
								]}
							/>
							{citationDrawer.passageIds.length > 1 && (
								<div className="flex items-center gap-1 font-ui text-xs text-muted-foreground tabular-nums">
									<Button
										type="button"
										size="icon-xs"
										variant="ghost"
										aria-label="Previous citation"
										disabled={citationDrawer.index === 0}
										onClick={() =>
											setCitationDrawer((prev) => (prev ? { ...prev, index: Math.max(0, prev.index - 1) } : null))
										}
									>
										<ChevronLeftIcon aria-hidden="true" className="size-3.5" />
									</Button>
									<span>
										{citationDrawer.index + 1} / {citationDrawer.passageIds.length}
									</span>
									<Button
										type="button"
										size="icon-xs"
										variant="ghost"
										aria-label="Next citation"
										disabled={citationDrawer.index >= citationDrawer.passageIds.length - 1}
										onClick={() =>
											setCitationDrawer((prev) =>
												prev ? { ...prev, index: Math.min(prev.passageIds.length - 1, prev.index + 1) } : null,
											)
										}
									>
										<ChevronRightIcon aria-hidden="true" className="size-3.5" />
									</Button>
								</div>
							)}
						</div>

						<div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
							{activeCitation ? (
								readerFormat === "formatted" ? (
									<div className="lh-prose text-foreground">
										<HostMarkdown text={activeCitation.passage.text} />
									</div>
								) : (
									<pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground/90">
										{activeCitation.passage.text}
									</pre>
								)
							) : (
								<p className="font-prose text-sm text-muted-foreground">
									This passage could not be found in the goal’s current sources.
								</p>
							)}
						</div>

						{activeCitation && (
							<div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
								{activeCitation.source.url ? (
									<a
										href={activeCitation.source.url}
										target="_blank"
										rel="noreferrer"
										className="inline-flex items-center gap-1 font-ui text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
									>
										Original webpage
										<ExternalLinkIcon aria-hidden="true" className="size-3" />
									</a>
								) : (
									<span />
								)}
								<Button
									type="button"
									size="sm"
									variant="outline"
									onClick={() => openPassageInMaterials(activeCitation.passage.id, true)}
								>
									Open in Materials
								</Button>
							</div>
						)}
					</>
				)}
			</HostDialog>

			{/* Lock Goal Confirmation Dialog */}
			<ConfirmDialog
				open={lockDialogOpen}
				title="Lock sources and roadmap?"
				description="Locking freezes this goal’s study material and lesson sequence so lessons stay grounded in a stable snapshot."
				details={
					<ul className="space-y-1.5">
						<li>
							<strong className="font-medium text-foreground">Locks permanently:</strong> source materials and
							roadmap lessons for this goal.
						</li>
						<li>
							<strong className="font-medium text-foreground">Still possible:</strong> starting and continuing
							lessons, reading all passages, renaming, archiving, or duplicating into a new editable draft anytime.
						</li>
					</ul>
				}
				confirmLabel="Lock & start learning"
				busy={busy}
				onCancel={() => setLockDialogOpen(false)}
				onConfirm={async () => {
					if (!goal) return;
					const result = await act({ action: "lock", id: goal.id, revision: goal.revision });
					if (result.ok) setLockDialogOpen(false);
				}}
			/>

			{/* Remove Source Confirmation Dialog */}
			<ConfirmDialog
				open={Boolean(removeSourceTarget)}
				title={removeSourceTarget ? `Remove “${removeSourceTarget.name}”?` : "Remove source?"}
				description={
					goal?.roadmap
						? "Removing this source will also clear the current draft roadmap so you can regenerate it from your remaining materials."
						: "This source and its extracted passages will be removed from this draft goal."
				}
				confirmLabel="Remove source"
				destructive
				busy={busy}
				onCancel={() => setRemoveSourceTarget(null)}
				onConfirm={async () => {
					if (!goal || !removeSourceTarget) return;
					const result = await act({
						action: "remove",
						id: goal.id,
						revision: goal.revision,
						sourceId: removeSourceTarget.id,
					});
					if (result.ok) setRemoveSourceTarget(null);
				}}
			/>

			{/* Delete Goal Confirmation Dialog */}
			<ConfirmDialog
				open={Boolean(deleteGoalTarget)}
				title={deleteGoalTarget ? `Delete “${deleteGoalTarget.title}”?` : "Delete goal?"}
				description="This permanently removes the goal, its source materials, and its roadmap. Any lesson chats you already started will stay in your chat history."
				confirmLabel="Delete goal"
				destructive
				busy={busy}
				onCancel={() => setDeleteGoalTarget(null)}
				onConfirm={async () => {
					if (!deleteGoalTarget) return;
					const target = deleteGoalTarget;
					const result = await act({ action: "delete", id: target.id, revision: target.revision });
					if (result.ok) setDeleteGoalTarget(null);
				}}
			/>

			<SetupDialog open={setupOpen} onClose={() => setSetupOpen(false)} onDone={() => setSetupOpen(false)} />
		</div>
	);
}
