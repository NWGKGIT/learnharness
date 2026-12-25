/**
 * Keyboard shortcuts (shortcut wave, 2026-09-17) — the single source of truth
 * for every app action that has a binding. This module is PURE (no React, no
 * window access at module scope beyond the guarded helpers) so it can render
 * a cheat sheet, match events, and — at the settings milestone — drive a
 * user-editable key map without touching any component.
 *
 * Design (owner-approved plan):
 * - Tab and Shift+Tab navigate focus unless a focused widget handles them.
 * - Esc is a layered dismiss: topmost popover (each popover stopPropagation's
 *   its own Esc) → dictation stop → abort in-flight turn.
 * - The key map persists overrides in localStorage (`lh:keymap`, overrides
 *   only) merged over DEFAULT_BINDINGS — the settings wave adds the editor.
 *
 * Binding strings are normalized, cross-platform:
 *   "mod+d"    — mod = ⌘ on macOS, Ctrl elsewhere (both are accepted live)
 *   "shift+tab", "alt+arrowdown", "mod+shift+f", "?", "f2", "escape"
 * Order is fixed: mod, alt, shift, then the key.
 */

export type KeyAction =
	| "toggle-dictation"
	| "open-model-picker"
	| "cycle-thinking"
	| "cycle-fields"
	| "toggle-sidebar"
	| "toggle-right-panel"
	| "close-right-panel-tab"
	| "sessions-search"
	| "jump-graph"
	| "go-sources"
	| "go-notes"
	| "go-learn"
	| "go-grill"
	| "go-practice"
	| "new-session"
	| "rename-session"
	| "toggle-code-workspace"
	| "toggle-lesson-outline"
	| "toggle-code-maximize"
	| "toggle-plan-popup"
	| "cheat-sheet"
	| "find"
	| "question-next-row"
	| "question-prev-row"
	| "question-pick-row"
	| "question-pick-number"
	| "question-submit"
	| "open-settings"
	| "toggle-user-thinking"
	| "toggle-why"
	| "toggle-agent-thinking"
	| "toggle-question-thread"
	| "code-complete"
	| "code-run"
	| "code-submit"
	| "code-format"
	| "code-brief"
	| "code-results"
	| "code-scratch"
	| "notes-search"
	| "notes-navigate"
	| "notes-edit"
	| "notes-new"
	| "notes-organize"
	| "notes-graph-toggle"
	| "notes-pin"
	| "notes-history"
	| "notes-save"
	| "graph-layouts"
	| "graph-fit"
	| "sources-tabs"
	| "sources-new-goal"
	| "sources-reader-format"
	| "sources-citations";

/** Where Settings and the cheat sheet group an action. The dispatcher and
 *  mounted surfaces enforce each action's runtime scope. */
export type KeyScope = "global" | "chat" | "code" | "notes" | "sources" | "graph" | "right-panel";

export interface KeyActionDef {
	id: KeyAction;
	/** Cheat-sheet label. */
	label: string;
	scope: KeyScope;
	/** "" = unbound until the user assigns a key in Settings → Keyboard. */
	binding: string;
	/** Display-only (cheat sheet) — contextual keys a SURFACE owns (the
	 *  question dock's row machine); never dispatched from the registry,
	 *  so they can't leak to pages where the surface isn't mounted. */
	displayOnly?: boolean;
}

export const KEYBOARD_ACTIONS: readonly KeyActionDef[] = [
	{ id: "toggle-dictation", label: "Toggle dictation", scope: "global", binding: "mod+d" },
	{ id: "open-settings", label: "Open settings", scope: "global", binding: "mod+," },
	{ id: "open-model-picker", label: "Model selector", scope: "global", binding: "mod+k" },
	{ id: "cycle-thinking", label: "Cycle thinking level", scope: "global", binding: "alt+shift+k" },
	{ id: "cycle-fields", label: "Cycle composer fields", scope: "global", binding: "alt+shift+j" },
	{ id: "toggle-sidebar", label: "Toggle sessions sidebar", scope: "global", binding: "mod+b" },
	{ id: "toggle-right-panel", label: "Toggle right panel", scope: "global", binding: "mod+shift+b" },
	{ id: "close-right-panel-tab", label: "Close right panel tab", scope: "right-panel", binding: "mod+w" },
	{ id: "sessions-search", label: "Search sessions", scope: "global", binding: "mod+shift+f" },
	// (The Alt+↑/↓/↵ session cycle was RETIRED, owner 2026-10-10: barely
	// used, felt laggy. Session navigation lives IN the search now — ↑/↓
	// walk the filtered list, Enter opens (first match when nothing
	// walked) — see sidebar.tsx's search input.)
	{ id: "jump-graph", label: "Graph view", scope: "global", binding: "mod+g" },
	{ id: "go-sources", label: "Go to Sources", scope: "global", binding: "alt+1" },
	{ id: "go-notes", label: "Go to Notes", scope: "global", binding: "alt+2" },
	{ id: "go-learn", label: "New lesson (Learn)", scope: "global", binding: "alt+3" },
	{ id: "go-grill", label: "New grill session", scope: "global", binding: "alt+4" },
	{ id: "go-practice", label: "New practice session", scope: "global", binding: "alt+5" },
	{ id: "new-session", label: "New session", scope: "global", binding: "mod+n" },
	{ id: "rename-session", label: "Rename session", scope: "chat", binding: "f2" },
	{ id: "toggle-code-workspace", label: "Toggle code workspace", scope: "chat", binding: "mod+e" },
	{ id: "toggle-lesson-outline", label: "Toggle lesson outline", scope: "chat", binding: "mod+shift+o" },
	{ id: "toggle-code-maximize", label: "Maximize / restore code workspace", scope: "code", binding: "mod+shift+m" },
	{ id: "toggle-plan-popup", label: "Toggle full plan diagram", scope: "chat", binding: "mod+shift+p" },
	{ id: "toggle-user-thinking", label: "Toggle all your thinking", scope: "chat", binding: "mod+t" },
	{ id: "toggle-why", label: "Toggle all Why", scope: "chat", binding: "mod+y" },
	{ id: "toggle-agent-thinking", label: "Toggle all agent thinking", scope: "chat", binding: "" },
	{ id: "toggle-question-thread", label: "Question · ask for a nudge (side thread)", scope: "chat", binding: "mod+j" },
	// Mod+F is surface-scoped: graph node search and session text Find share
	// one action/binding. Only the currently mounted surface listens.
	{ id: "find", label: "Find", scope: "global", binding: "mod+f" },
	{ id: "cheat-sheet", label: "Shortcut cheat sheet", scope: "global", binding: "?" },
	// The question dock's row machine (wave B) — displayOnly: the dock owns
	// the keys while a question is expanded; the registry never dispatches
	// them, so bare arrows stay free everywhere else.
	// (The model-menu entries — "walk results" ↑/↓, "pick result" ↵ — were
	// REMOVED, owner 2026-10-10: obvious in-field menu navigation, never
	// dispatched, never rebindable — not settings material. The menu's own
	// arrow machine (menu-shell.tsx) is unchanged.)
	{ id: "question-next-row", label: "Question · next row", scope: "chat", binding: "arrowdown", displayOnly: true },
	{ id: "question-prev-row", label: "Question · previous row", scope: "chat", binding: "arrowup", displayOnly: true },
	{ id: "question-pick-row", label: "Question · pick row", scope: "chat", binding: "space", displayOnly: true },
	{ id: "question-pick-number", label: "Question · select row by number", scope: "chat", binding: "1–9", displayOnly: true },
	{ id: "question-submit", label: "Question · submit", scope: "chat", binding: "enter", displayOnly: true },
	// Code workspace contextual shortcuts
	{ id: "code-complete", label: "Trigger autocomplete", scope: "code", binding: "ctrl+space", displayOnly: true },
	{ id: "code-run", label: "Run examples / code", scope: "code", binding: "mod+enter", displayOnly: true },
	{ id: "code-submit", label: "Submit answer", scope: "code", binding: "mod+shift+enter", displayOnly: true },
	{ id: "code-format", label: "Format code", scope: "code", binding: "alt+shift+f", displayOnly: true },
	{ id: "code-brief", label: "Toggle task brief", scope: "code", binding: "alt+b", displayOnly: true },
	{ id: "code-results", label: "Toggle execution results", scope: "code", binding: "alt+r", displayOnly: true },
	{ id: "code-scratch", label: "Switch Task / Scratch", scope: "code", binding: "alt+s", displayOnly: true },
	// Notes contextual shortcuts
	{ id: "notes-search", label: "Focus notes search", scope: "notes", binding: "/", displayOnly: true },
	{ id: "notes-navigate", label: "Next / previous note", scope: "notes", binding: "j / k", displayOnly: true },
	{ id: "notes-edit", label: "Edit selected note", scope: "notes", binding: "e", displayOnly: true },
	{ id: "notes-new", label: "New local note", scope: "notes", binding: "n", displayOnly: true },
	{ id: "notes-organize", label: "Organize snippet", scope: "notes", binding: "o", displayOnly: true },
	{ id: "notes-graph-toggle", label: "Switch Notes / Graph", scope: "notes", binding: "g", displayOnly: true },
	{ id: "notes-pin", label: "Pin / unpin note", scope: "notes", binding: "p", displayOnly: true },
	{ id: "notes-history", label: "Open Activity & History", scope: "notes", binding: "h", displayOnly: true },
	{ id: "notes-save", label: "Save note draft", scope: "notes", binding: "mod+s" },
	// Graph contextual shortcuts (Knowledge Graph & Notes Graph)
	{ id: "graph-layouts", label: "Switch layout preset", scope: "graph", binding: "1–5", displayOnly: true },
	{ id: "graph-fit", label: "Fit graph to view", scope: "graph", binding: "0", displayOnly: true },
	// Sources contextual shortcuts
	{ id: "sources-tabs", label: "Switch Roadmap / Materials / Add", scope: "sources", binding: "1–3", displayOnly: true },
	{ id: "sources-new-goal", label: "New learning goal", scope: "sources", binding: "n", displayOnly: true },
	{ id: "sources-reader-format", label: "Toggle Formatted / Raw reader", scope: "sources", binding: "m", displayOnly: true },
	{ id: "sources-citations", label: "Previous / next citation", scope: "sources", binding: "[ / ]", displayOnly: true },
];

export type KeymapAction = KeyAction | `plugin:${string}:${string}`;
export type KeymapOverrides = Partial<Record<KeymapAction, string>>;
export const KEYMAP_CHANGED_EVENT = "lh:keymap-changed";
const STORAGE_KEY = "lh:keymap";

/** localStorage overrides ({actionId: binding}) — read once per module
 *  instance; the settings editor will write this key. Guarded: SSR and a
 *  corrupt/absent store both fall back to defaults. */
export function loadOverrides(): KeymapOverrides {
	if (typeof window === "undefined") return {};
	try {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		if (!raw) return {};
		const parsed = JSON.parse(raw) as KeymapOverrides;
		if (parsed && typeof parsed === "object") return parsed;
	} catch {
		/* corrupt store = defaults */
	}
	return {};
}

/** Write the full overrides map ({actionId: binding}) — the settings
 *  editor's rebind/reset persistence. Guarded: SSR no-ops. An empty
 *  map clears the store entirely (all-defaults). */
export function saveOverrides(overrides: KeymapOverrides): void {
	if (typeof window === "undefined") return;
	try {
		if (Object.keys(overrides).length) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
		else window.localStorage.removeItem(STORAGE_KEY);
	} catch {
		/* storage unavailable = overrides don't persist, defaults keep working */
	}
	window.dispatchEvent?.(new window.Event(KEYMAP_CHANGED_EVENT));
}

/** The live key map: defaults with user overrides applied. */
export function effectiveKeymap(): Map<string, KeyAction> {
	const overrides = loadOverrides();
	const map = new Map<string, KeyAction>();
	for (const def of KEYBOARD_ACTIONS) {
		if (def.displayOnly) continue; // surface-owned, never dispatched
		const binding = bindingForAction(def.id, overrides);
		if (typeof binding === "string" && binding) map.set(binding, def.id);
	}
	return map;
}

/** Which action a normalized binding fires, if any (override-aware). */
export function actionForBinding(binding: string): KeyAction | undefined {
	return effectiveKeymap().get(binding);
}

/** The effective (override-aware) binding for one action — display use. */
export function bindingForAction(id: KeyAction, overrides = loadOverrides()): string {
	const def = KEYBOARD_ACTIONS.find((a) => a.id === id);
	if (!def) return "";
	const override = overrides[id];
	return override === "tab" || override === "shift+tab" ? def.binding : override ?? def.binding;
}

/**
 * Normalize a KeyboardEvent to a canonical binding string. Rules:
 * - mod matches BOTH meta (⌘) and ctrl — Ctrl+K works on a Mac keyboard too.
 * - a printable key ("?") bakes its shift in: "shift+/?" collapses to "?".
 * - with mod or alt held, a single non-ASCII character falls back to its
 *   physical A–Z/comma position (Russian Ctrl+"л" → mod+k). ASCII characters
 *   keep following `key`, including AZERTY/Dvorak mappings.
 */
export function eventBinding(e: KeyboardEvent): string {
	const mod = e.metaKey || e.ctrlKey;
	// A bare printable key bakes its shift into the character ("?" not
	// "shift+/"), so it returns alone. With a real modifier riding along,
	// shift is explicit (⌘⇧F = "mod+shift+f"); non-printable keys (Tab,
	// arrows) always keep their shift (Shift+Tab = "shift+tab").
	if (e.key.length === 1 && !mod && !e.altKey) return e.key.toLowerCase();
	const mods: string[] = [];
	if (mod) mods.push("mod");
	if (e.altKey) mods.push("alt");
	if (e.shiftKey) mods.push("shift");
	return [...mods, modifiedKey(e)].join("+");
}

/** The key part of a modified binding. A non-ASCII `key` (the layout's own
 *  letter) falls back to `code` — KeyK → "k", Comma → "," — the only keys the
 *  registry binds by character. */
function modifiedKey(e: KeyboardEvent): string {
	const key = e.key.toLowerCase();
	// Inspect the reported character: lowercasing can expand it (İ → i̇).
	if (e.key.length !== 1 || e.key <= "\x7f" || !(e.metaKey || e.ctrlKey || e.altKey)) return key;
	if (e.code === "Comma") return ",";
	const letter = /^Key([A-Z])$/.exec(e.code);
	return letter?.[1] ? letter[1].toLowerCase() : key;
}

/** The window event name a registry action dispatches/answers on —
 *  the ONE spelling shared by the dispatcher (keyboard-shortcuts) and
 *  every surface listener. Born from the ⌘B bug (owner interlude
 *  2026-09-25): the sidebar listened on the pre-convention name
 *  "lh:toggle-sidebar" while the dispatcher sent "lh:kbd-toggle-sidebar",
 *  so ⌘B silently did nothing. With both sides composing through this
 *  helper the mismatch is structurally impossible.
 */
export function kbdEventForAction(action: KeyAction): string {
	return `lh:kbd-${action}`;
}

/** True when the event lands in a typing surface (input, textarea, or a
 *  contentEditable). In one, only mod/alt shortcuts may fire. */
export function isTypingSurface(e: KeyboardEvent): boolean {
	const target = e.target as HTMLElement | null;
	if (!target) return false;
	const tag = target.tagName;
	if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
	return target.isContentEditable;
}

/** macOS styling for binding display ("⌘D", "⇧⇥", "⌥↑"). */
export const IS_MAC =
	typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);

const MOD_GLYPH = IS_MAC ? "⌘" : "Ctrl+";
const ALT_GLYPH = IS_MAC ? "⌥" : "Alt+";
const SHIFT_GLYPH = IS_MAC ? "⇧" : "Shift+";

const KEY_GLYPH: Record<string, string> = {
	arrowup: "↑",
	arrowdown: "↓",
	arrowleft: "←",
	arrowright: "→",
	enter: "↵",
	tab: "⇥",
	escape: "Esc",
	space: "Space",
	" ": "Space",
};

/** Format a binding for display: "mod+shift+f" → "⌘⇧F". */
export function formatBinding(binding: string): string {
	if (!binding) return "";
	const glyphs: string[] = [];
	let rest = binding;
	while (true) {
		if (rest.startsWith("mod+") && rest.length > 4) {
			glyphs.push(MOD_GLYPH);
			rest = rest.slice(4);
		} else if (rest.startsWith("alt+") && rest.length > 4) {
			glyphs.push(ALT_GLYPH);
			rest = rest.slice(4);
		} else if (rest.startsWith("shift+") && rest.length > 6) {
			glyphs.push(SHIFT_GLYPH);
			rest = rest.slice(6);
		} else {
			break;
		}
	}
	const keyGlyph = KEY_GLYPH[rest] ?? rest.toUpperCase();
	return glyphs.join("") + keyGlyph;
}
