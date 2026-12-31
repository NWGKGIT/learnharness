/**
 * Coordinated multi-panel layout solver for lesson sessions (B01–B09).
 *
 * Guarantees a readable main transcript column across every viewport width
 * (680px–1760px+) and every combination of Sidebar, Lesson Drawer, Code
 * Workspace, and Side Questions — eliminating the 144px collapse and the xl
 * breakpoint space-loss cliff.
 */

export const MIN_CHAT_WIDTH_DESKTOP = 420;
export const MIN_CHAT_WIDTH_COMPACT = 340;
export const MIN_CODE_WIDTH = 340;
export const DEFAULT_CODE_WIDTH = 480;
export const MAX_CODE_WIDTH_RATIO = 0.62;
export const LESSON_DRAWER_WIDTH = 264;
export const SIDE_PANEL_DEFAULT_WIDTH = 352;
/** Below this frame width, Code Workspace opens as a full-frame sheet so neither chat nor editor is crushed. */
export const CODE_SHEET_THRESHOLD = 700;
/** Minimum frame width to show Code Workspace and docked Side Questions simultaneously beside the transcript. */
export const DUAL_RIGHT_COMPANION_MIN_FRAME = 1280;
/** Minimum frame width to dock the Lesson Drawer inline alongside the transcript (only when Code is closed). */
export const INLINE_LESSON_DRAWER_MIN_FRAME = 960;

export type CodeLayoutMode = "closed" | "split" | "sheet" | "maximized";
export type LessonDrawerMode = "closed" | "inline" | "overlay";
export type RightCompanionMode = "none" | "single" | "tabbed" | "dual";

export interface LessonLayoutInput {
	/** Inner width of the session frame (viewport width minus inline global sidebar). */
	frameWidth: number;
	codeOpen: boolean;
	codeMaximized: boolean;
	preferredCodeWidth: number;
	/** True when Side Questions (or another right panel) is open and docked. */
	sideDocked: boolean;
	/** Measured or default width of the docked right panel. */
	sidePanelWidth?: number;
	lessonDrawerOpen: boolean;
	drawerWidth?: number;
	/** Which companion tab is active when Code + Side Questions share a single right slot. */
	activeCompanionTab: "code" | "side";
}

export interface LessonLayoutResult {
	codeMode: CodeLayoutMode;
	codeWidth: number;
	codeMinWidth: number;
	codeMaxWidth: number;
	lessonDrawerMode: LessonDrawerMode;
	lessonDrawerWidth: number;
	drawerMaxWidth: number;
	companionMode: RightCompanionMode;
	showCodePane: boolean;
	showSidePane: boolean;
	showChatPane: boolean;
	/** Guaranteed width available to the main chat column (0 only when full-frame sheet/maximized covers it). */
	chatWidth: number;
	/** Compact topbar mode when main chat column is tight (< 540px). */
	compactHeader: boolean;
}

export function computeLessonWorkspaceLayout(input: LessonLayoutInput): LessonLayoutResult {
	const frame = Math.max(320, Math.round(input.frameWidth));
	const sideWidth = input.sideDocked ? Math.max(240, Math.min(frame - MIN_CHAT_WIDTH_COMPACT, Math.round(input.sidePanelWidth ?? SIDE_PANEL_DEFAULT_WIDTH))) : 0;

	// Lesson drawer docks inline only when Code is closed and the frame has ample room.
	// Otherwise it opens as a non-crushing overlay drawer, reachable at every viewport width.
	const lessonDrawerMode: LessonDrawerMode = !input.lessonDrawerOpen
		? "closed"
		: !input.codeOpen && frame >= Math.max(INLINE_LESSON_DRAWER_MIN_FRAME, sideWidth + 240 + MIN_CHAT_WIDTH_COMPACT)
			? "inline"
			: "overlay";
	const drawerMaxWidth = Math.min(560, frame - (lessonDrawerMode === "inline" ? sideWidth + MIN_CHAT_WIDTH_COMPACT : 32));
	const lessonDrawerWidth = Math.min(drawerMaxWidth, Math.max(240, input.drawerWidth ?? LESSON_DRAWER_WIDTH));
	const inlineLessonWidth = lessonDrawerMode === "inline" ? lessonDrawerWidth : 0;

	if (!input.codeOpen) {
		const effectiveSide = input.sideDocked ? Math.min(sideWidth, Math.max(240, frame - inlineLessonWidth - MIN_CHAT_WIDTH_COMPACT)) : 0;
		const chatWidth = Math.max(0, frame - inlineLessonWidth - effectiveSide);
		return {
			codeMode: "closed",
			codeWidth: 0,
			codeMinWidth: MIN_CODE_WIDTH,
			codeMaxWidth: MIN_CODE_WIDTH,
			lessonDrawerMode,
			lessonDrawerWidth, drawerMaxWidth,
			companionMode: input.sideDocked ? "single" : "none",
			showCodePane: false,
			showSidePane: input.sideDocked,
			showChatPane: true,
			chatWidth,
			compactHeader: chatWidth < 720,
		};
	}

	// Code is open and maximized by user choice.
	if (input.codeMaximized) {
		return {
			codeMode: "maximized",
			codeWidth: frame,
			codeMinWidth: MIN_CODE_WIDTH,
			codeMaxWidth: frame,
			lessonDrawerMode,
			lessonDrawerWidth, drawerMaxWidth,
			companionMode: input.sideDocked ? "tabbed" : "single",
			showCodePane: !input.sideDocked || input.activeCompanionTab === "code",
			showSidePane: input.sideDocked && input.activeCompanionTab === "side",
			showChatPane: false,
			chatWidth: 0,
			compactHeader: false,
		};
	}

	// Compact frames (e.g. 680px): full-frame sheet so neither editor nor chat is crushed.
	if (frame < CODE_SHEET_THRESHOLD) {
		const showingSide = input.sideDocked && input.activeCompanionTab === "side";
		return {
			codeMode: "sheet",
			codeWidth: frame,
			codeMinWidth: frame,
			codeMaxWidth: frame,
			lessonDrawerMode,
			lessonDrawerWidth, drawerMaxWidth,
			companionMode: input.sideDocked ? "tabbed" : "single",
			showCodePane: !showingSide,
			showSidePane: showingSide,
			showChatPane: false,
			chatWidth: 0,
			compactHeader: true,
		};
	}

	// Can Code and docked Side Questions sit side-by-side while protecting the desktop chat floor?
	const dualPossible =
		input.sideDocked &&
		frame >= DUAL_RIGHT_COMPANION_MIN_FRAME &&
		frame - sideWidth - MIN_CODE_WIDTH >= MIN_CHAT_WIDTH_DESKTOP;

	const companionMode: RightCompanionMode = !input.sideDocked
		? "single"
		: dualPossible
			? "dual"
			: "tabbed";

	const showSidePane = input.sideDocked && (dualPossible || input.activeCompanionTab === "side");
	const showCodePane = !input.sideDocked || dualPossible || input.activeCompanionTab === "code";

	const minChat = frame >= 840 ? MIN_CHAT_WIDTH_DESKTOP : MIN_CHAT_WIDTH_COMPACT;
	const reservedSide = dualPossible ? sideWidth : 0;
	const maxCode = Math.max(
		MIN_CODE_WIDTH,
		Math.min(Math.round(frame * MAX_CODE_WIDTH_RATIO), frame - reservedSide - minChat),
	);
	const clampedCodeWidth = Math.max(MIN_CODE_WIDTH, Math.min(maxCode, Math.round(input.preferredCodeWidth)));

	const rightClaim = dualPossible
		? clampedCodeWidth + reservedSide
		: showCodePane
			? clampedCodeWidth
			: Math.min(sideWidth, frame - minChat);
	const chatWidth = Math.max(minChat, frame - rightClaim);

	return {
		codeMode: "split",
		codeWidth: clampedCodeWidth,
		codeMinWidth: MIN_CODE_WIDTH,
		codeMaxWidth: maxCode,
		lessonDrawerMode,
		lessonDrawerWidth, drawerMaxWidth,
		companionMode,
		showCodePane,
		showSidePane,
		showChatPane: true,
		chatWidth,
		compactHeader: chatWidth < 720,
	};
}

const CODE_WIDTH_STORAGE_KEY = "lh:code-workspace-width";

export function readStoredCodeWidth(): number {
	if (typeof window === "undefined") return DEFAULT_CODE_WIDTH;
	try {
		const raw = Number(window.localStorage.getItem(CODE_WIDTH_STORAGE_KEY));
		return Number.isFinite(raw) && raw >= MIN_CODE_WIDTH && raw <= 1200 ? raw : DEFAULT_CODE_WIDTH;
	} catch {
		return DEFAULT_CODE_WIDTH;
	}
}

export function writeStoredCodeWidth(width: number): void {
	if (typeof window === "undefined") return;
	try {
		window.localStorage.setItem(CODE_WIDTH_STORAGE_KEY, String(Math.round(width)));
	} catch {
		// Ignore storage quota / private mode failures.
	}
}
