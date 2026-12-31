import { randomUUID } from "node:crypto";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";
import type { LearningSource, SourcePassage } from "../core/source-library.ts";
import { guessSourceRole, type SourceHeading } from "../core/source-structure.ts";

const LIMIT = 20 * 1024 * 1024;
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

export interface PdfTextLike {
	str?: string;
	hasEOL?: boolean;
	width?: number;
	height?: number;
	transform?: number[];
}

/**
 * Join pdfjs text items using their x/y geometry instead of inserting a space
 * after every item. Letter-spaced runs (adjacent glyphs with zero x-gap) stay
 * joined into words while separated columns/words still get a space.
 */
export function joinPdfTextItems(items: ReadonlyArray<PdfTextLike>): string {
	let out = "";
	let prevEndX: number | undefined;
	let prevY: number | undefined;
	let prevH = 10;
	for (const item of items) {
		if (typeof item.str !== "string") continue;
		const str = item.str;
		const transform = item.transform;
		const x = transform && transform.length >= 6 ? transform[4] : undefined;
		const y = transform && transform.length >= 6 ? transform[5] : undefined;
		const h = item.height && item.height > 0 ? item.height : (transform && transform.length >= 4 ? Math.hypot(transform[2] ?? 0, transform[3] ?? 0) : 0);
		const lineH = Math.max(prevH, h, 8);

		if (str.length > 0) {
			if (prevY !== undefined && y !== undefined && Math.abs(y - prevY) > lineH * 0.6) {
				if (out.length > 0 && !out.endsWith("\n")) out += "\n";
				prevEndX = undefined;
			} else if (prevEndX !== undefined && x !== undefined && out.length > 0 && !/\s$/.test(out) && !/^\s/.test(str)) {
				const gap = x - prevEndX;
				if (gap > lineH * 0.2) out += " ";
			}
			out += str;
			if (x !== undefined) prevEndX = x + (item.width ?? 0);
			if (y !== undefined) prevY = y;
			if (h > 0) prevH = h;
		}
		if (item.hasEOL && out.length > 0 && !out.endsWith("\n")) {
			out += "\n";
			prevEndX = undefined;
		}
	}
	return out;
}

interface PdfOutlineNode {
	title?: string;
	dest?: string | unknown[] | null;
	items?: PdfOutlineNode[];
}

interface PdfDocumentLike {
	getOutline(): Promise<PdfOutlineNode[] | null>;
	getDestination(id: string): Promise<unknown[] | null>;
	getPageIndex(ref: unknown): Promise<number>;
}

async function resolveOutline(document: PdfDocumentLike): Promise<SourceHeading[]> {
	let outline: PdfOutlineNode[] | null = null;
	try { outline = await document.getOutline(); } catch { return []; }
	if (!outline?.length) return [];
	const headings: SourceHeading[] = [];
	const visit = async (nodes: PdfOutlineNode[]) => {
		for (const node of nodes) {
			const title = node.title?.replace(/\s+/g, " ").trim();
			if (title && node.dest) {
				try {
					const dest = typeof node.dest === "string" ? await document.getDestination(node.dest) : node.dest;
					if (Array.isArray(dest) && dest[0]) {
						const page = (await document.getPageIndex(dest[0])) + 1;
						if (Number.isInteger(page) && page >= 1) headings.push({ title, page });
					}
				} catch {
					// Skip unresolvable outline entries rather than failing ingestion.
				}
			}
			if (node.items?.length) await visit(node.items);
		}
	};
	await visit(outline);
	return headings;
}

/** Extract resolved PDF bookmarks from raw bytes; returns [] for non-PDFs or PDFs without bookmarks. */
export async function extractPdfHeadings(raw: Uint8Array): Promise<SourceHeading[]> {
	if (raw.length < PDF_MAGIC.length || !PDF_MAGIC.every((b, i) => raw[i] === b)) return [];
	const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
	const task = pdfjs.getDocument({ data: raw.slice(), useSystemFonts: true });
	try {
		const document = await task.promise;
		return await resolveOutline(document as unknown as PdfDocumentLike);
	} catch {
		return [];
	} finally {
		await task.destroy();
	}
}

export async function ingestSource(input: { text?: string; name?: string; url?: string; file?: File }): Promise<{ source: LearningSource; raw: Uint8Array }> {
	const id = randomUUID();
	let raw: Uint8Array; let name = input.name?.trim() || "Pasted material"; let kind: LearningSource["kind"] = "text";
	let chunks: Array<{ text: string; location: string; page?: number }> = [];
	let headings: SourceHeading[] | undefined;
	if (input.file) {
		if (input.file.size > LIMIT) throw new Error("Files must be 20 MB or smaller.");
		raw = new Uint8Array(await input.file.arrayBuffer()); name = input.file.name; kind = "file";
		if (/\.pdf$/i.test(name) || input.file.type === "application/pdf") {
			const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
			const task = pdfjs.getDocument({ data: raw.slice(), useSystemFonts: true });
			const document = await task.promise;
			try {
				headings = await resolveOutline(document as unknown as PdfDocumentLike);
				for (let n = 1; n <= document.numPages; n++) {
					const page = await document.getPage(n); const content = await page.getTextContent();
					chunks.push({ location: `Page ${n}`, page: n, text: joinPdfTextItems(content.items as PdfTextLike[]) });
				}
			} finally { await task.destroy(); }
		} else {
			const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
			if (text.includes("\0")) throw new Error("Use text/code files, Markdown, or a text-based PDF.");
			chunks = [{ location: name, text }];
		}
	} else if (input.url) {
		const url = new URL(input.url); if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Use an HTTP or HTTPS webpage URL without credentials.");
		const response = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { Accept: "text/html,text/plain" } });
		if (!response.ok) throw new Error(`Source returned HTTP ${response.status}`);
		const reader = response.body?.getReader(); if (!reader) throw new Error("Source returned no content");
		const parts: Uint8Array[] = []; let size = 0;
		try { for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.length; if (size > LIMIT) throw new Error("Webpage exceeds 20 MB"); parts.push(part.value); } } finally { await reader.cancel(); }
		raw = new Uint8Array(size); let offset = 0; for (const part of parts) { raw.set(part, offset); offset += part.length; }
		const html = new TextDecoder().decode(raw); kind = "url"; name = input.name?.trim() || url.hostname;
		if (response.headers.get("content-type")?.includes("text/plain")) chunks = [{ text: html, location: input.url }];
		else {
			const { document } = parseHTML(html); const article = new Readability(document as unknown as Document).parse();
			if (!article?.content) throw new Error("No readable article found. Paste the text instead.");
			name = input.name?.trim() || article.title || name;
			chunks = [{ text: new TurndownService({ codeBlockStyle: "fenced" }).turndown(article.content), location: input.url }];
		}
	} else { raw = new TextEncoder().encode(input.text ?? ""); chunks = [{ text: input.text ?? "", location: "Pasted text" }]; }
	const passages: SourcePassage[] = [];
	for (const chunk of chunks) for (let offset = 0; offset < chunk.text.length; offset += 2400) {
		const text = chunk.text.slice(offset, offset + 2400);
		if (text.trim()) {
			passages.push({
				id: `${id}:${passages.length + 1}`,
				text,
				location: `${chunk.location} · characters ${offset + 1}–${Math.min(offset + 2400, chunk.text.length)}`,
				...(chunk.page !== undefined ? { page: chunk.page } : {}),
			});
		}
	}
	if (!passages.length) throw new Error("No text was extracted. Scanned PDFs need OCR before importing.");
	return {
		source: {
			id,
			name,
			kind,
			url: input.url,
			role: guessSourceRole(name),
			...(headings !== undefined ? { headings } : {}),
			passages,
			createdAt: new Date().toISOString(),
		},
		raw,
	};
}
