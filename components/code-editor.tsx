"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Compartment, EditorState, Prec, type Extension } from "@codemirror/state";
import {
	EditorView,
	highlightActiveLine,
	highlightActiveLineGutter,
	keymap,
	lineNumbers,
	type KeyBinding,
} from "@codemirror/view";
import {
	defaultKeymap,
	history,
	historyKeymap,
	indentWithTab,
	simplifySelection,
	temporarilySetTabFocusMode,
} from "@codemirror/commands";
import {
	HighlightStyle,
	bracketMatching,
	foldGutter,
	foldKeymap,
	indentOnInput,
	syntaxHighlighting,
} from "@codemirror/language";
import {
	acceptCompletion,
	autocompletion,
	closeBrackets,
	closeBracketsKeymap,
	closeCompletion,
	completionKeymap,
	completionStatus,
	hasNextSnippetField,
	hasPrevSnippetField,
	nextSnippetField,
	prevSnippetField,
	snippetCompletion,
	startCompletion,
	type CompletionContext,
	type CompletionResult,
	type CompletionSource,
} from "@codemirror/autocomplete";
import {
	closeSearchPanel,
	highlightSelectionMatches,
	openSearchPanel,
	search,
	searchKeymap,
	searchPanelOpen,
} from "@codemirror/search";
import { lintGutter, lintKeymap, linter, setDiagnostics } from "@codemirror/lint";
import { go } from "@codemirror/lang-go";
import { java } from "@codemirror/lang-java";
import { python } from "@codemirror/lang-python";
import { javascript } from "@codemirror/lang-javascript";
import { tags } from "@lezer/highlight";
import type { ExerciseLanguage } from "@/src/core";
import { createLocalCompletionSource, type CodeCompletion } from "@/lib/code-intelligence/completions";
import { toCodeMirrorDiagnostics, type ParsedDiagnostic } from "@/lib/code-intelligence/diagnostics";
import { formatCodeLocally } from "@/lib/code-intelligence/format";

export interface CodeEditorCursor {
	line: number;
	col: number;
	selectionLength: number;
}

export interface CodeEditorHandle {
	focus(): void;
	jumpTo(line: number, col?: number): void;
	openSearch(): void;
	format(): Promise<void>;
}

export interface CodeEditorProps {
	source: string;
	language: ExerciseLanguage;
	onChange: (value: string) => void;
	diagnostics?: readonly ParsedDiagnostic[];
	fontSize?: number;
	lineWrap?: boolean;
	readOnly?: boolean;
	className?: string;
	ariaLabel?: string;
	ariaDescribedBy?: string;
	/** Enables optional hybrid Go completion & gofmt via /api/exercises/tooling (default: true). */
	enableGoTooling?: boolean;
	onCursorChange?: (cursor: CodeEditorCursor) => void;
	onFormat?: () => void | Promise<void>;
	onRun?: () => void;
	onSubmit?: () => void;
}

/**
 * High-contrast syntax highlight styles for LearnHarness dark (#141414/#1c1c1c)
 * and light (#eff1f5/#f5f5f3) themes. Every token pair targets >= 4.5:1 WCAG contrast.
 */
const darkHighlightStyle = HighlightStyle.define([
	{ tag: [tags.keyword, tags.modifier, tags.operatorKeyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword], color: "#cfa3ff", fontWeight: "500" },
	{ tag: [tags.typeName, tags.className, tags.namespace, tags.macroName], color: "#6fd6cc" },
	{ tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: "#79c0ff" },
	{ tag: [tags.string, tags.special(tags.string), tags.character, tags.regexp], color: "#a5d6a7" },
	{ tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom, tags.constant(tags.variableName)], color: "#f6b26b" },
	{ tag: [tags.propertyName, tags.attributeName], color: "#d2e4ff" },
	{ tag: [tags.variableName, tags.self], color: "var(--foreground)" },
	{ tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: "#8e95a3", fontStyle: "italic" },
	{ tag: [tags.operator, tags.punctuation, tags.bracket, tags.separator], color: "#b4bcc8" },
	{ tag: [tags.meta, tags.annotation], color: "#f2a2d4" },
	{ tag: tags.invalid, color: "var(--lh-error)", textDecoration: "underline wavy var(--lh-error)" },
]);

const lightHighlightStyle = HighlightStyle.define([
	{ tag: [tags.keyword, tags.modifier, tags.operatorKeyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword], color: "#7c2ae8", fontWeight: "500" },
	{ tag: [tags.typeName, tags.className, tags.namespace, tags.macroName], color: "#0b6b6b" },
	{ tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: "#0550ae" },
	{ tag: [tags.string, tags.special(tags.string), tags.character, tags.regexp], color: "#116329" },
	{ tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom, tags.constant(tags.variableName)], color: "#9a4700" },
	{ tag: [tags.propertyName, tags.attributeName], color: "#1f4e8c" },
	{ tag: [tags.variableName, tags.self], color: "var(--foreground)" },
	{ tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: "#57606a", fontStyle: "italic" },
	{ tag: [tags.operator, tags.punctuation, tags.bracket, tags.separator], color: "#4a5568" },
	{ tag: [tags.meta, tags.annotation], color: "#953800" },
	{ tag: tags.invalid, color: "var(--lh-error)", textDecoration: "underline wavy var(--lh-error)" },
]);

function createLearnHarnessTheme(isLight: boolean): Extension {
	const chrome = EditorView.theme(
		{
			"&": {
				height: "100%",
				backgroundColor: "var(--background)",
				color: "var(--foreground)",
				fontFamily: "var(--font-mono)",
				fontVariantLigatures: "var(--lh-code-ligatures, none)",
			},
			"&.cm-focused": {
				outline: "none",
			},
			".cm-scroller": {
				overflow: "auto",
				fontFamily: "var(--font-mono)",
				lineHeight: "1.55",
			},
			".cm-content": {
				minHeight: "240px",
				caretColor: "var(--foreground)",
				padding: "8px 0",
			},
			".cm-line": {
				padding: "0 12px 0 8px",
			},
			".cm-cursor, .cm-dropCursor": {
				borderLeftColor: "var(--foreground)",
				borderLeftWidth: "2px",
			},
			".cm-gutters": {
				backgroundColor: "var(--card)",
				color: "var(--muted-foreground)",
				borderRight: "1px solid var(--border)",
				userSelect: "none",
			},
			".cm-gutterElement": {
				padding: "0 8px 0 10px",
			},
			".cm-activeLine": {
				backgroundColor: "color-mix(in oklab, var(--accent) 50%, transparent)",
			},
			".cm-activeLineGutter": {
				backgroundColor: "var(--accent)",
				color: "var(--foreground)",
			},
			"&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
				backgroundColor: "color-mix(in oklab, var(--lh-accent) 32%, transparent)",
			},
			".cm-selectionMatch": {
				backgroundColor: "color-mix(in oklab, var(--lh-accent) 22%, transparent)",
				borderRadius: "2px",
			},
			".cm-matchingBracket": {
				backgroundColor: "color-mix(in oklab, var(--lh-accent) 28%, transparent)",
				outline: "1px solid color-mix(in oklab, var(--lh-accent) 65%, transparent)",
				color: "var(--foreground)",
			},
			".cm-nonmatchingBracket": {
				backgroundColor: "color-mix(in oklab, var(--lh-error) 25%, transparent)",
				color: "var(--lh-error)",
			},
			".cm-foldPlaceholder": {
				backgroundColor: "var(--card)",
				border: "1px solid var(--border)",
				color: "var(--muted-foreground)",
				padding: "0 4px",
				borderRadius: "4px",
			},
			".cm-tooltip": {
				backgroundColor: "var(--card)",
				color: "var(--foreground)",
				border: "1px solid var(--border)",
				borderRadius: "var(--radius)",
				boxShadow: isLight
					? "0 8px 24px rgba(0, 0, 0, 0.12)"
					: "0 10px 28px rgba(0, 0, 0, 0.45)",
				overflow: "hidden",
			},
			".cm-tooltip-autocomplete": {
				fontFamily: "var(--font-mono)",
				fontSize: "12px",
			},
			".cm-tooltip-autocomplete > ul": {
				maxHeight: "240px",
				minWidth: "220px",
			},
			".cm-tooltip-autocomplete > ul > li": {
				padding: "4px 8px",
				display: "flex",
				alignItems: "center",
				gap: "8px",
			},
			".cm-tooltip-autocomplete > ul > li[aria-selected]": {
				backgroundColor: "var(--accent)",
				color: "var(--foreground)",
			},
			".cm-tooltip-autocomplete > ul > completion-section": {
				fontSize: "10px",
				letterSpacing: "0.04em",
				textTransform: "uppercase",
				color: "var(--muted-foreground)",
				backgroundColor: "var(--background)",
				borderBottom: "1px solid var(--border)",
				padding: "3px 8px",
			},
			".cm-completionLabel": {
				color: "var(--foreground)",
			},
			".cm-completionMatchedText": {
				color: "var(--lh-accent)",
				fontWeight: "600",
				textDecoration: "none",
			},
			".cm-completionDetail": {
				marginLeft: "auto",
				color: "var(--muted-foreground)",
				fontSize: "11px",
				fontStyle: "normal",
				maxWidth: "200px",
				overflow: "hidden",
				textOverflow: "ellipsis",
				whiteSpace: "nowrap",
			},
			".cm-completionInfo": {
				backgroundColor: "var(--card)",
				color: "var(--foreground)",
				borderLeft: "1px solid var(--border)",
				padding: "8px 10px",
				fontSize: "12px",
				lineHeight: "1.45",
				maxWidth: "320px",
				whiteSpace: "pre-wrap",
			},
			".cm-panels": {
				backgroundColor: "var(--card)",
				color: "var(--foreground)",
				borderTop: "1px solid var(--border)",
				borderBottom: "1px solid var(--border)",
			},
			".cm-search": {
				padding: "6px 8px",
				fontSize: "12px",
				display: "flex",
				flexWrap: "wrap",
				alignItems: "center",
				gap: "6px",
			},
			".cm-search input, .cm-search button": {
				backgroundColor: "var(--background)",
				color: "var(--foreground)",
				border: "1px solid var(--border)",
				borderRadius: "4px",
				padding: "2px 6px",
				fontSize: "12px",
			},
			".cm-search button:hover": {
				backgroundColor: "var(--accent)",
			},
			".cm-lintRange-error": {
				backgroundImage: "none",
				textDecoration: "underline wavy var(--lh-error)",
				textUnderlineOffset: "3px",
			},
			".cm-lintRange-warning": {
				backgroundImage: "none",
				textDecoration: "underline wavy var(--lh-warning)",
				textUnderlineOffset: "3px",
			},
			".cm-diagnostic-error": {
				borderLeft: "3px solid var(--lh-error)",
				paddingLeft: "8px",
			},
			".cm-diagnostic-warning": {
				borderLeft: "3px solid var(--lh-warning)",
				paddingLeft: "8px",
			},
			".cm-lint-marker-error": {
				color: "var(--lh-error)",
			},
			".cm-lint-marker-warning": {
				color: "var(--lh-warning)",
			},
		},
		{ dark: !isLight },
	);

	return [chrome, syntaxHighlighting(isLight ? lightHighlightStyle : darkHighlightStyle)];
}

function languageParser(language: ExerciseLanguage): Extension {
	switch (language) {
		case "go":
			return go();
		case "java":
			return java();
		case "python":
			return python();
		case "javascript":
			return javascript({ typescript: false });
		case "typescript":
			return javascript({ typescript: true });
	}
}

interface RemoteToolingCompletionItem {
	label: string;
	kind?: string;
	detail?: string;
	documentation?: string;
	insertText?: string;
	isSnippet?: boolean;
}

const SECTION_GOPLS = { name: "Go tooling", rank: 2 };

function lspSnippetToCm(snippetText: string): string {
	return snippetText.replace(/\$0\b/g, "${}").replace(/\$\{0\}/g, "${}");
}

function createRemoteGoCompletionSource(
	localSource: CompletionSource,
	enabledRef: React.MutableRefObject<boolean>,
): CompletionSource {
	let requestSeq = 0;
	let unavailableUntil = 0;

	return async (context: CompletionContext): Promise<CompletionResult | null> => {
		if (!enabledRef.current) return null;
		const now = Date.now();
		if (!context.explicit && now < unavailableUntil) return null;

		const dotMatch = context.matchBefore(/([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\.([A-Za-z_]\w*)?$/);
		const wordMatch = context.matchBefore(/[A-Za-z_]\w*$/);
		if (!dotMatch && !wordMatch && !context.explicit) return null;
		if (!dotMatch && wordMatch && wordMatch.to - wordMatch.from < 2 && !context.explicit) return null;

		const from = dotMatch
			? dotMatch.from + dotMatch.text.lastIndexOf(".") + 1
			: wordMatch
				? wordMatch.from
				: context.pos;

		// Collect local labels synchronously so gopls only enriches with non-duplicate entries
		const localRes = localSource(context);
		const localLabels = new Set<string>();
		if (localRes && !("then" in localRes) && localRes.options) {
			for (const opt of localRes.options) localLabels.add(opt.label);
		}

		const seq = ++requestSeq;
		const controller = new AbortController();
		const abortTimer = setTimeout(() => controller.abort(), 1_400);
		context.addEventListener("abort", () => controller.abort());

		const lineInfo = context.state.doc.lineAt(context.pos);
		const line = lineInfo.number - 1;
		const col = context.pos - lineInfo.from;

		try {
			const response = await fetch("/api/exercises/tooling", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					language: "go",
					action: "complete",
					source: context.state.doc.toString(),
					line,
					col,
				}),
				signal: controller.signal,
			});
			clearTimeout(abortTimer);
			if (context.aborted || seq !== requestSeq || !response.ok) return null;

			const data = (await response.json()) as {
				available?: boolean;
				items?: RemoteToolingCompletionItem[];
			};
			if (context.aborted || seq !== requestSeq) return null;
			if (!data.available) {
				unavailableUntil = Date.now() + 30_000;
				return null;
			}
			if (!Array.isArray(data.items) || data.items.length === 0) return null;

			const options: CodeCompletion[] = [];
			for (const item of data.items) {
				if (!item.label || localLabels.has(item.label)) continue;
				const base: CodeCompletion = {
					label: item.label,
					type: item.kind ?? "variable",
					detail: item.detail,
					info: item.documentation ?? item.detail,
					boost: 35,
					section: SECTION_GOPLS,
					sourceKind: "gopls",
				};
				if (item.isSnippet && item.insertText) {
					const c = snippetCompletion(lspSnippetToCm(item.insertText), base) as CodeCompletion;
					c.sourceKind = "gopls";
					options.push(c);
				} else if (item.insertText && item.insertText !== item.label) {
					options.push({ ...base, apply: item.insertText });
				} else {
					options.push(base);
				}
			}

			if (options.length === 0) return null;
			return {
				from,
				options,
				validFor: /^[A-Za-z_]\w*$/,
			};
		} catch {
			clearTimeout(abortTimer);
			return null;
		}
	};
}

function readIsLightMode(): boolean {
	if (typeof document === "undefined") return false;
	return document.documentElement.classList.contains("light");
}

function readCursor(state: EditorState): CodeEditorCursor {
	const sel = state.selection.main;
	const lineInfo = state.doc.lineAt(sel.head);
	return {
		line: lineInfo.number,
		col: sel.head - lineInfo.from + 1,
		selectionLength: Math.abs(sel.to - sel.from),
	};
}

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
	{
		source,
		language,
		onChange,
		diagnostics = [],
		fontSize = 13,
		lineWrap = false,
		readOnly = false,
		className = "",
		ariaLabel = "Exercise source code",
		ariaDescribedBy = "exercise-editor-keys",
		enableGoTooling = true,
		onCursorChange,
		onFormat,
		onRun,
		onSubmit,
	},
	ref,
) {
	const hostRef = useRef<HTMLDivElement>(null);
	const viewRef = useRef<EditorView | null>(null);

	// Compartments keep a single EditorView alive across prop/theme/diagnostic updates (preserving undo history)
	const compartmentsRef = useRef({
		language: new Compartment(),
		theme: new Compartment(),
		fontSize: new Compartment(),
		lineWrap: new Compartment(),
		lint: new Compartment(),
		readOnly: new Compartment(),
	});

	const onChangeRef = useRef(onChange);
	onChangeRef.current = onChange;
	const onCursorRef = useRef(onCursorChange);
	onCursorRef.current = onCursorChange;
	const onFormatRef = useRef(onFormat);
	onFormatRef.current = onFormat;
	const onRunRef = useRef(onRun);
	onRunRef.current = onRun;
	const onSubmitRef = useRef(onSubmit);
	onSubmitRef.current = onSubmit;
	const languageRef = useRef(language);
	languageRef.current = language;
	const readOnlyRef = useRef(readOnly);
	readOnlyRef.current = readOnly;
	const enableGoToolingRef = useRef(enableGoTooling);
	enableGoToolingRef.current = enableGoTooling;
	const diagnosticsRef = useRef<readonly ParsedDiagnostic[]>(diagnostics);
	diagnosticsRef.current = diagnostics;
	const initialSourceRef = useRef(source);

	const runFormat = async () => {
		if (readOnlyRef.current) return;
		if (onFormatRef.current) {
			await onFormatRef.current();
			return;
		}
		const view = viewRef.current;
		if (!view) return;
		const currentDoc = view.state.doc.toString();
		const lang = languageRef.current;
		let nextText: string | null = null;

		if (lang === "go" && enableGoToolingRef.current) {
			try {
				const res = await fetch("/api/exercises/tooling", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ language: "go", action: "format", source: currentDoc }),
				});
				if (res.ok) {
					const data = (await res.json()) as { available?: boolean; formatted?: string; error?: string };
					if (data.available && typeof data.formatted === "string" && !data.error) {
						nextText = data.formatted;
					}
				}
			} catch {
				// Fall back to local formatter
			}
		}

		if (nextText === null) {
			nextText = formatCodeLocally(lang, currentDoc).formatted;
		}

		if (viewRef.current === view && view.state.doc.toString() === currentDoc && nextText !== currentDoc) {
			const head = Math.min(view.state.selection.main.head, nextText.length);
			view.dispatch({
				changes: { from: 0, to: currentDoc.length, insert: nextText },
				selection: { anchor: head },
			});
		}
	};

	const runFormatRef = useRef(runFormat);
	runFormatRef.current = runFormat;

	useImperativeHandle(
		ref,
		() => ({
			focus() {
				viewRef.current?.focus();
			},
			jumpTo(line: number, col = 1) {
				const view = viewRef.current;
				if (!view) return;
				const clampedLine = Math.max(1, Math.min(line, view.state.doc.lines));
				const lineInfo = view.state.doc.line(clampedLine);
				const pos = Math.max(lineInfo.from, Math.min(lineInfo.from + Math.max(0, col - 1), lineInfo.to));
				view.dispatch({
					selection: { anchor: pos },
					effects: EditorView.scrollIntoView(pos, { y: "center" }),
				});
				view.focus();
			},
			openSearch() {
				const view = viewRef.current;
				if (!view) return;
				openSearchPanel(view);
			},
			async format() {
				await runFormatRef.current();
			},
		}),
		[],
	);

	function buildLanguageExtension(lang: ExerciseLanguage): Extension {
		const localSource = createLocalCompletionSource(lang);
		const sources: CompletionSource[] =
			lang === "go"
				? [localSource, createRemoteGoCompletionSource(localSource, enableGoToolingRef)]
				: [localSource];

		return [
			languageParser(lang),
			autocompletion({
				override: sources,
				activateOnTyping: true,
				closeOnBlur: true,
				icons: true,
			}),
		];
	}

	// Mount EditorView ONCE — never recreate on prop changes
	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		const comp = compartmentsRef.current;

		const ergonomicKeys: KeyBinding[] = [
			{
				key: "Ctrl-Space",
				run: startCompletion,
			},
			{
				key: "Tab",
				run: (view) => {
					if (completionStatus(view.state) === "active") {
						return acceptCompletion(view);
					}
					if (hasNextSnippetField(view.state)) {
						return nextSnippetField(view);
					}
					return indentWithTab.run ? indentWithTab.run(view) : false;
				},
				shift: (view) => {
					if (hasPrevSnippetField(view.state)) {
						return prevSnippetField(view);
					}
					return indentWithTab.shift ? indentWithTab.shift(view) : false;
				},
			},
			{
				key: "Escape",
				run: (view) => {
					if (completionStatus(view.state) !== null) {
						return closeCompletion(view);
					}
					if (searchPanelOpen(view.state)) {
						return closeSearchPanel(view);
					}
					simplifySelection(view);
					return temporarilySetTabFocusMode(view);
				},
			},
			{
				key: "Mod-Shift-f",
				preventDefault: true,
				run: () => {
					void runFormatRef.current();
					return true;
				},
			},
			{
				key: "Shift-Alt-f",
				preventDefault: true,
				run: () => {
					void runFormatRef.current();
					return true;
				},
			},
			{
				key: "Mod-Enter",
				preventDefault: true,
				run: () => {
					if (!onRunRef.current) return false;
					onRunRef.current();
					return true;
				},
			},
			{
				key: "Mod-Shift-Enter",
				preventDefault: true,
				run: () => {
					if (!onSubmitRef.current) return false;
					onSubmitRef.current();
					return true;
				},
			},
		];

		const isLight = readIsLightMode();
		const state = EditorState.create({
			doc: initialSourceRef.current,
			extensions: [
				lineNumbers(),
				highlightActiveLine(),
				highlightActiveLineGutter(),
				foldGutter(),
				bracketMatching(),
				closeBrackets(),
				indentOnInput(),
				history(),
				search({ top: true }),
				highlightSelectionMatches(),
				lintGutter(),
				comp.lint.of(
					linter((view) => toCodeMirrorDiagnostics(view.state.doc, diagnosticsRef.current), {
						delay: 150,
					}),
				),
				comp.language.of(buildLanguageExtension(languageRef.current)),
				comp.theme.of(createLearnHarnessTheme(isLight)),
				comp.fontSize.of(EditorView.theme({ "&": { fontSize: `${fontSize}px` } })),
				comp.lineWrap.of(lineWrap ? EditorView.lineWrapping : []),
				comp.readOnly.of([EditorState.readOnly.of(readOnlyRef.current), EditorView.editable.of(!readOnlyRef.current)]),
				Prec.high(keymap.of(ergonomicKeys)),
				keymap.of([
					...closeBracketsKeymap,
					...completionKeymap,
					...searchKeymap,
					...foldKeymap,
					...lintKeymap,
					...defaultKeymap,
					...historyKeymap,
				]),
				EditorView.contentAttributes.of({
					"aria-label": ariaLabel,
					...(ariaDescribedBy ? { "aria-describedby": ariaDescribedBy } : {}),
				}),
				EditorView.updateListener.of((update) => {
					if (update.docChanged) {
						onChangeRef.current(update.state.doc.toString());
					}
					if (update.selectionSet || update.docChanged) {
						onCursorRef.current?.(readCursor(update.state));
					}
				}),
			],
		});

		const view = new EditorView({ state, parent: host });
		viewRef.current = view;
		onCursorRef.current?.(readCursor(view.state));

		// Live theme tracking via MutationObserver on <html> without recreating EditorView
		let lastIsLight = isLight;
		const observer = new MutationObserver(() => {
			const nextIsLight = readIsLightMode();
			if (nextIsLight !== lastIsLight) {
				lastIsLight = nextIsLight;
				view.dispatch({
					effects: comp.theme.reconfigure(createLearnHarnessTheme(nextIsLight)),
				});
			}
		});
		observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["class", "style"],
		});

		return () => {
			observer.disconnect();
			view.destroy();
			viewRef.current = null;
		};
	}, []);

	// Sync external source updates without destroying view
	useEffect(() => {
		const view = viewRef.current;
		if (!view) return;
		const current = view.state.doc.toString();
		if (current !== source) {
			const clampedHead = Math.min(view.state.selection.main.head, source.length);
			view.dispatch({
				changes: { from: 0, to: current.length, insert: source },
				selection: { anchor: clampedHead },
			});
		}
	}, [source]);

	// Reconfigure language & completion compartment
	useEffect(() => {
		const view = viewRef.current;
		if (!view) return;
		view.dispatch({
			effects: compartmentsRef.current.language.reconfigure(buildLanguageExtension(language)),
		});
	}, [language]);

	// Reconfigure font size compartment
	useEffect(() => {
		const view = viewRef.current;
		if (!view) return;
		view.dispatch({
			effects: compartmentsRef.current.fontSize.reconfigure(
				EditorView.theme({ "&": { fontSize: `${fontSize}px` } }),
			),
		});
	}, [fontSize]);

	// Reconfigure line wrap compartment
	useEffect(() => {
		const view = viewRef.current;
		if (!view) return;
		view.dispatch({
			effects: compartmentsRef.current.lineWrap.reconfigure(lineWrap ? EditorView.lineWrapping : []),
		});
	}, [lineWrap]);

	// Reconfigure readOnly compartment
	useEffect(() => {
		const view = viewRef.current;
		if (!view) return;
		view.dispatch({
			effects: compartmentsRef.current.readOnly.reconfigure([
				EditorState.readOnly.of(readOnly),
				EditorView.editable.of(!readOnly),
			]),
		});
	}, [readOnly]);

	// Push lint diagnostics via compartment & immediate setDiagnostics transaction
	useEffect(() => {
		const view = viewRef.current;
		if (!view) return;
		const cmDiagnostics = toCodeMirrorDiagnostics(view.state.doc, diagnostics);
		view.dispatch(setDiagnostics(view.state, cmDiagnostics));
	}, [diagnostics]);

	return (
		<div
			ref={hostRef}
			data-testid="code-editor"
			className={`min-h-60 flex-1 overflow-hidden rounded border border-border bg-background ${className}`.trim()}
		/>
	);
});
