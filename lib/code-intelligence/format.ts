import type { ExerciseLanguage } from "@/src/core";

export interface LocalFormatResult {
	formatted: string;
	changed: boolean;
}

interface BraceScanState {
	inBlockComment: boolean;
	inBacktick: boolean;
}

/**
 * Strips comments and string literals from a single line of brace-language code
 * while tracking multi-line block comment and raw/template string state.
 */
function stripCodeLine(line: string, state: BraceScanState): string {
	let out = "";
	let i = 0;
	while (i < line.length) {
		const ch = line[i]!;
		const next = line[i + 1];

		if (state.inBlockComment) {
			if (ch === "*" && next === "/") {
				state.inBlockComment = false;
				i += 2;
			} else {
				i++;
			}
			continue;
		}

		if (state.inBacktick) {
			if (ch === "\\") {
				i += 2;
				continue;
			}
			if (ch === "`") {
				state.inBacktick = false;
			}
			i++;
			continue;
		}

		if (ch === "/" && next === "/") {
			break;
		}
		if (ch === "/" && next === "*") {
			state.inBlockComment = true;
			i += 2;
			continue;
		}
		if (ch === "`") {
			state.inBacktick = true;
			i++;
			continue;
		}
		if (ch === '"' || ch === "'") {
			const quote = ch;
			i++;
			while (i < line.length) {
				if (line[i] === "\\") {
					i += 2;
					continue;
				}
				if (line[i] === quote) {
					i++;
					break;
				}
				i++;
			}
			continue;
		}

		out += ch;
		i++;
	}
	return out;
}

function formatBraceLanguage(source: string, indentUnit: string, isGo: boolean): string {
	const normalized = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
	const rawLines = normalized.split("\n");
	const hadTrailingNewline = normalized.endsWith("\n");
	if (hadTrailingNewline) rawLines.pop();

	const state: BraceScanState = { inBlockComment: false, inBacktick: false };
	let depth = 0;
	let consecutiveBlanks = 0;
	const output: string[] = [];

	for (const rawLine of rawLines) {
		const startedInBacktick = state.inBacktick;
		const startedInBlockComment = state.inBlockComment;

		// Preserve raw/template string interior lines verbatim
		if (startedInBacktick) {
			stripCodeLine(rawLine, state);
			output.push(rawLine);
			consecutiveBlanks = 0;
			continue;
		}

		const trimmedRight = rawLine.replace(/[ \t]+$/, "");
		const trimmed = trimmedRight.trim();

		if (trimmed === "") {
			consecutiveBlanks++;
			if (consecutiveBlanks <= 1 && output.length > 0) {
				output.push("");
			}
			continue;
		}
		consecutiveBlanks = 0;

		if (startedInBlockComment) {
			stripCodeLine(trimmedRight, state);
			const prefix = indentUnit.repeat(depth);
			const commentPad = trimmed.startsWith("*") ? " " : "";
			output.push(`${prefix}${commentPad}${trimmed}`);
			continue;
		}

		const code = stripCodeLine(trimmed, state);

		// Count leading closing braces/brackets/parens on this line
		let leadingClose = 0;
		for (let i = 0; i < code.length; i++) {
			const ch = code[i]!;
			if (ch === " " || ch === "\t") continue;
			if (ch === "}") leadingClose++;
			else break;
		}

		// Case/default labels inside switch dedent one level when depth > 0
		const isSwitchLabel = /^(?:case\b[^:]*:|default\s*:)/.test(code.trim());
		const lineDepth = Math.max(0, depth - leadingClose - (isSwitchLabel && depth > 0 && isGo ? 1 : 0));

		output.push(`${indentUnit.repeat(lineDepth)}${trimmed}`);

		// Update brace depth for subsequent lines
		let opens = 0;
		let closes = 0;
		for (const ch of code) {
			if (ch === "{") opens++;
			else if (ch === "}") closes++;
		}
		depth = Math.max(0, depth + opens - closes);
	}

	// Remove trailing blank lines
	while (output.length > 0 && output[output.length - 1] === "") {
		output.pop();
	}

	if (output.length === 0) return "";
	return `${output.join("\n")}\n`;
}

function formatPython(source: string): string {
	const normalized = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
	const rawLines = normalized.split("\n");
	if (normalized.endsWith("\n")) rawLines.pop();

	let inTripleQuote: '"""' | "'''" | null = null;
	let consecutiveBlanks = 0;
	const output: string[] = [];

	for (const rawLine of rawLines) {
		if (inTripleQuote) {
			output.push(rawLine);
			consecutiveBlanks = 0;
			// Toggle off if closing delimiter appears an odd number of times
			const occurrences = rawLine.split(inTripleQuote).length - 1;
			if (occurrences % 2 === 1) inTripleQuote = null;
			continue;
		}

		// Convert leading tabs to 4 spaces without altering semantic indentation level
		const expandedIndent = rawLine.replace(/^[ \t]+/, (ws) => ws.replace(/\t/g, "    "));
		const dqCount = expandedIndent.split('"""').length - 1;
		const sqCount = expandedIndent.split("'''").length - 1;
		const opensTripleQuote: '"""' | "'''" | null =
			dqCount % 2 === 1 ? '"""' : sqCount % 2 === 1 ? "'''" : null;

		// Preserve trailing spaces inside an opening multi-line triple-quoted string
		const cleaned = opensTripleQuote ? expandedIndent : expandedIndent.replace(/[ \t]+$/, "");

		if (cleaned === "") {
			consecutiveBlanks++;
			if (consecutiveBlanks <= 2 && output.length > 0) {
				output.push("");
			}
			continue;
		}
		consecutiveBlanks = 0;
		output.push(cleaned);

		if (opensTripleQuote) inTripleQuote = opensTripleQuote;
	}

	while (output.length > 0 && output[output.length - 1] === "") {
		output.pop();
	}

	if (output.length === 0) return "";
	return `${output.join("\n")}\n`;
}

/**
 * Client-side fallback code formatter for all supported LearnHarness exercise languages.
 * Normalizes indentation cleanly for brace languages (Go, Java, JS, TS) and normalizes
 * tabs/trailing whitespace for Python while preserving semantic indentation.
 */
export function formatCodeLocally(language: ExerciseLanguage, source: string): LocalFormatResult {
	let formatted: string;
	switch (language) {
		case "go":
			formatted = formatBraceLanguage(source, "\t", true);
			break;
		case "java":
			formatted = formatBraceLanguage(source, "    ", false);
			break;
		case "javascript":
		case "typescript":
			formatted = formatBraceLanguage(source, "  ", false);
			break;
		case "python":
			formatted = formatPython(source);
			break;
	}
	return { formatted, changed: formatted !== source };
}
