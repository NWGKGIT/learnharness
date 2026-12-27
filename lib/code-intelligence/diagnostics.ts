import type { Diagnostic } from "@codemirror/lint";
import type { Text } from "@codemirror/state";
import type { ExerciseLanguage } from "@/src/core";

export interface ParsedDiagnostic {
	/** 1-indexed line number */
	line: number;
	/** 1-indexed column number */
	col: number;
	/** Optional 1-indexed exclusive end column */
	endCol?: number;
	severity: "error" | "warning";
	message: string;
	source: string;
}

function parseGoDiagnostics(stderr: string): ParsedDiagnostic[] {
	const diagnostics: ParsedDiagnostic[] = [];
	const lines = stderr.replace(/\r\n/g, "\n").split("\n");
	// Matches: `./main.go:12:5: undefined: foo` or `main.go:8: syntax error: ...`
	const pattern = /^\s*(?:\.\/)?(?:[^\s:]+\/)?([^:\s]+\.go):(\d+)(?::(\d+))?:\s*(.+)$/;

	for (const rawLine of lines) {
		const m = rawLine.match(pattern);
		if (m) {
			const lineNum = Number.parseInt(m[2]!, 10);
			const colNum = m[3] ? Number.parseInt(m[3], 10) : 1;
			const msg = m[4]!.trim();
			const severity: "error" | "warning" = /\bwarning\b/i.test(msg) ? "warning" : "error";
			diagnostics.push({
				line: Math.max(1, lineNum),
				col: Math.max(1, colNum),
				severity,
				message: msg,
				source: "go",
			});
			continue;
		}
		// Attach indented compiler continuation lines (e.g. `\thave (...)` / `\twant (...)`)
		if (diagnostics.length > 0 && /^\t+/.test(rawLine) && rawLine.trim()) {
			const prev = diagnostics[diagnostics.length - 1]!;
			prev.message = `${prev.message}\n${rawLine.trim()}`;
		}
	}

	return diagnostics;
}

function parseJavaDiagnostics(stderr: string): ParsedDiagnostic[] {
	const diagnostics: ParsedDiagnostic[] = [];
	const lines = stderr.replace(/\r\n/g, "\n").split("\n");
	// Matches: `Main.java:14: error: cannot find symbol` or `Main.java:14: warning: ...`
	const headerPattern = /^\s*(?:[^\s:]+\/)?([^:\s]+\.java):(\d+):\s*(error|warning):\s*(.+)$/;

	for (let i = 0; i < lines.length; i++) {
		const rawLine = lines[i]!;
		const m = rawLine.match(headerPattern);
		if (m) {
			const lineNum = Number.parseInt(m[2]!, 10);
			const severity = m[3] === "warning" ? "warning" : "error";
			const messageParts = [m[4]!.trim()];
			let colNum = 1;
			let endCol: number | undefined;

			// Scan subsequent context lines: source snippet, caret `^`, and `symbol:` / `location:` / `required:` / `found:` / `reason:`
			let j = i + 1;
			let sawCaret = false;
			while (j < lines.length) {
				const next = lines[j]!;
				if (headerPattern.test(next) || /^\d+\s+(?:error|warning)s?$/.test(next.trim())) break;

				if (!sawCaret && /^\s*\^/.test(next)) {
					const caretIdx = next.indexOf("^");
					if (caretIdx >= 0) {
						colNum = caretIdx + 1;
						const tildeMatch = next.slice(caretIdx).match(/^\^~*/);
						if (tildeMatch && tildeMatch[0].length > 1) {
							endCol = colNum + tildeMatch[0].length;
						}
					}
					sawCaret = true;
					j++;
					continue;
				}

				const detailMatch = next.match(/^\s+(symbol|location|required|found|reason|where):\s*(.+)$/);
				if (detailMatch) {
					messageParts.push(`${detailMatch[1]}: ${detailMatch[2]!.trim()}`);
					j++;
					continue;
				}

				// One source code line immediately before caret is expected
				if (!sawCaret && j === i + 1) {
					j++;
					continue;
				}

				break;
			}
			i = j - 1;

			diagnostics.push({
				line: Math.max(1, lineNum),
				col: Math.max(1, colNum),
				...(endCol !== undefined ? { endCol } : {}),
				severity,
				message: messageParts.join("\n"),
				source: "javac",
			});
		}
	}

	// Fallback: Java runtime exception stack trace (`Exception in thread "main" ... at Main.main(Main.java:12)`)
	if (diagnostics.length === 0) {
		const excMatch = stderr.match(/Exception in thread "[^"]+"\s+([^\n]+)/);
		const frameMatch = stderr.match(/\bat\s+[\w.$]+\(([^:\s]+\.java):(\d+)\)/);
		if (excMatch && frameMatch) {
			diagnostics.push({
				line: Math.max(1, Number.parseInt(frameMatch[2]!, 10)),
				col: 1,
				severity: "error",
				message: excMatch[1]!.trim(),
				source: "java",
			});
		}
	}

	return diagnostics;
}

function parseTypeScriptDiagnostics(stderr: string): ParsedDiagnostic[] {
	const diagnostics: ParsedDiagnostic[] = [];
	const lines = stderr.replace(/\r\n/g, "\n").split("\n");
	// Format A: `main.ts(10,5): error TS2322: Type 'string' is not assignable to type 'number'.`
	const parenPattern = /^\s*(?:[^\s(]+\/)?([^(\s]+\.(?:ts|tsx|js|jsx))\((\d+),(\d+)\):\s*(error|warning)\s+(TS\d+):\s*(.+)$/;
	// Format B (--pretty): `main.ts:10:5 - error TS2304: Cannot find name 'foo'.`
	const colonPattern = /^\s*(?:[^\s:]+\/)?([^:\s]+\.(?:ts|tsx|js|jsx)):(\d+):(\d+)\s*-\s*(error|warning)\s+(TS\d+):\s*(.+)$/;

	for (const rawLine of lines) {
		const m = rawLine.match(parenPattern) ?? rawLine.match(colonPattern);
		if (m) {
			const lineNum = Number.parseInt(m[2]!, 10);
			const colNum = Number.parseInt(m[3]!, 10);
			const severity = m[4] === "warning" ? "warning" : "error";
			const code = m[5]!;
			const msg = m[6]!.trim();
			diagnostics.push({
				line: Math.max(1, lineNum),
				col: Math.max(1, colNum),
				severity,
				message: `${code}: ${msg}`,
				source: "tsc",
			});
			continue;
		}
		// Indented multi-line detail under previous TS error
		if (diagnostics.length > 0 && /^  \S/.test(rawLine) && !/^\s*\d+\s/.test(rawLine)) {
			const prev = diagnostics[diagnostics.length - 1]!;
			prev.message = `${prev.message}\n${rawLine.trim()}`;
		}
	}

	return diagnostics;
}

function parsePythonDiagnostics(stderr: string): ParsedDiagnostic[] {
	const diagnostics: ParsedDiagnostic[] = [];
	const lines = stderr.replace(/\r\n/g, "\n").split("\n");
	const filePattern = /^\s*File\s+"([^"]+)",\s+line\s+(\d+)(?:,\s+in\s+(.+))?/;
	const errorPattern = /^([A-Za-z_][\w.]*(?:Error|Exception|Warning))(?::\s*(.*))?$/;

	let lastFrame: { file: string; line: number; col: number; endCol?: number } | null = null;
	let preferredFrame: { file: string; line: number; col: number; endCol?: number } | null = null;

	for (let i = 0; i < lines.length; i++) {
		const rawLine = lines[i]!;
		const fm = rawLine.match(filePattern);
		if (fm) {
			const file = fm[1]!;
			const lineNum = Math.max(1, Number.parseInt(fm[2]!, 10));
			let col = 1;
			let endCol: number | undefined;

			// Look ahead for source snippet + caret/tilde indicator line (Python 3.10+ prints `~~~^~~~` or `^`)
			const sourceLine = lines[i + 1];
			const markerLine = lines[i + 2];
			if (sourceLine !== undefined && markerLine !== undefined && /^\s*[~^]+\s*$/.test(markerLine)) {
				// Python indents both the source snippet and marker line by 4 spaces
				const leadingSource = sourceLine.match(/^(\s*)/)?.[1]?.length ?? 0;
				const indentDelta = Math.min(4, leadingSource);
				const markerStart = markerLine.search(/[~^]/);
				const markerEnd = markerLine.trimEnd().length;
				if (markerStart >= 0) {
					col = Math.max(1, markerStart - indentDelta + 1);
					if (markerEnd > markerStart + 1) {
						endCol = Math.max(col + 1, markerEnd - indentDelta + 1);
					}
				}
			}

			const frame = { file, line: lineNum, col, ...(endCol !== undefined ? { endCol } : {}) };
			lastFrame = frame;
			if (/main\.py$|<string>/.test(file)) {
				preferredFrame = frame;
			}
			continue;
		}

		const em = rawLine.match(errorPattern);
		if (em && (preferredFrame || lastFrame)) {
			const target = preferredFrame ?? lastFrame!;
			const errName = em[1]!;
			const errDetail = em[2]?.trim();
			const severity: "error" | "warning" = errName.endsWith("Warning") ? "warning" : "error";
			diagnostics.push({
				line: target.line,
				col: target.col,
				...(target.endCol !== undefined ? { endCol: target.endCol } : {}),
				severity,
				message: errDetail ? `${errName}: ${errDetail}` : errName,
				source: "python",
			});
			lastFrame = null;
			preferredFrame = null;
		}
	}

	return diagnostics;
}

function parseJavaScriptDiagnostics(stderr: string): ParsedDiagnostic[] {
	const diagnostics: ParsedDiagnostic[] = [];
	const lines = stderr.replace(/\r\n/g, "\n").split("\n");

	// Node syntax/runtime header: `/workspace/main.js:5` + snippet + `^` + `SyntaxError: ...`
	for (let i = 0; i < lines.length; i++) {
		const m = lines[i]!.match(/^\s*(?:[^\s:]+\/)?([^:\s]+\.(?:js|mjs|cjs)):(\d+)(?::(\d+))?\s*$/);
		if (m) {
			const lineNum = Math.max(1, Number.parseInt(m[2]!, 10));
			let colNum = m[3] ? Math.max(1, Number.parseInt(m[3], 10)) : 1;
			let message = "Runtime error";
			for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
				const l = lines[j]!;
				if (/^\s*\^\s*$/.test(l)) {
					colNum = l.indexOf("^") + 1;
					continue;
				}
				const errMatch = l.match(/^([A-Za-z_]\w*Error):\s*(.+)$/);
				if (errMatch) {
					message = `${errMatch[1]}: ${errMatch[2]!.trim()}`;
					break;
				}
			}
			diagnostics.push({
				line: lineNum,
				col: colNum,
				severity: "error",
				message,
				source: "node",
			});
			break;
		}
	}

	// Fallback: stack trace `ReferenceError: ...` + `at ... (main.js:5:13)`
	if (diagnostics.length === 0) {
		const errMatch = stderr.match(/^([A-Za-z_]\w*Error:\s*.+)$/m);
		const frameMatch = stderr.match(/\bat\s+.*?(?:main\.(?:js|mjs|cjs)):(\d+):(\d+)/);
		if (errMatch && frameMatch) {
			diagnostics.push({
				line: Math.max(1, Number.parseInt(frameMatch[1]!, 10)),
				col: Math.max(1, Number.parseInt(frameMatch[2]!, 10)),
				severity: "error",
				message: errMatch[1]!.trim(),
				source: "node",
			});
		}
	}

	return diagnostics;
}

/**
 * Parses real compiler/runtime error output from Go, Java, TypeScript, Python, or JavaScript
 * into structured diagnostic entries.
 */
export function parseCompilerDiagnostics(language: ExerciseLanguage, stderr: string): ParsedDiagnostic[] {
	if (!stderr || !stderr.trim()) return [];
	switch (language) {
		case "go":
			return parseGoDiagnostics(stderr);
		case "java":
			return parseJavaDiagnostics(stderr);
		case "typescript":
			return parseTypeScriptDiagnostics(stderr);
		case "python":
			return parsePythonDiagnostics(stderr);
		case "javascript":
			return parseJavaScriptDiagnostics(stderr);
	}
}

/**
 * Converts structured diagnostics into CodeMirror `@codemirror/lint` Diagnostics,
 * safely clamping all line and column offsets to the current document bounds.
 */
export function toCodeMirrorDiagnostics(doc: Text, diagnostics: readonly ParsedDiagnostic[]): Diagnostic[] {
	if (diagnostics.length === 0 || doc.lines === 0) return [];
	const docLen = doc.length;
	const result: Diagnostic[] = [];

	for (const d of diagnostics) {
		const safeLineNum = Math.max(1, Math.min(d.line, doc.lines));
		const lineInfo = doc.line(safeLineNum);
		const lineLen = lineInfo.to - lineInfo.from;
		const startOffset = Math.max(0, Math.min(d.col - 1, lineLen));
		const from = Math.max(0, Math.min(lineInfo.from + startOffset, docLen));

		let to: number;
		if (d.endCol !== undefined && d.endCol > d.col) {
			const endOffset = Math.max(startOffset + 1, Math.min(d.endCol - 1, lineLen));
			to = Math.max(from, Math.min(lineInfo.from + endOffset, docLen));
		} else {
			// Highlight the token at `from` when available, otherwise highlight to end of line / 1 char
			const rest = lineInfo.text.slice(startOffset);
			const tokenMatch = rest.match(/^[A-Za-z_$][\w$]*|^\S+/);
			const span = tokenMatch ? tokenMatch[0].length : Math.max(0, lineLen - startOffset);
			to = Math.max(from, Math.min(from + Math.max(span, lineLen > startOffset ? 1 : 0), docLen));
		}

		result.push({
			from,
			to,
			severity: d.severity,
			message: d.message,
			source: d.source,
		});
	}

	return result;
}
