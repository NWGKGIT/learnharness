"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CheckIcon, CopyIcon, TerminalSquareIcon, XIcon } from "lucide-react";
import type { NoteBlock } from "@/src/core";
import { uncachedMarkdownCode } from "@/components/code-highlighting";
import { HostMarkdown } from "@/components/host-markdown";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { cn } from "@/lib/utils";

interface ShikiToken {
	content: string;
	color?: string;
	htmlStyle?: Record<string, string>;
}

async function copyToClipboard(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		// Fallback for restricted clipboard permissions.
	}
	try {
		const textarea = document.createElement("textarea");
		textarea.value = text;
		textarea.setAttribute("readonly", "");
		textarea.style.position = "fixed";
		textarea.style.opacity = "0";
		document.body.appendChild(textarea);
		textarea.select();
		const ok = document.execCommand("copy");
		textarea.remove();
		return ok;
	} catch {
		return false;
	}
}

function useIsLightTheme(): boolean {
	const [isLight, setIsLight] = useState(false);
	useEffect(() => {
		const read = () => setIsLight(document.documentElement.classList.contains("light"));
		read();
		const observer = new MutationObserver(read);
		observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
		return () => observer.disconnect();
	}, []);
	return isLight;
}

export function NoteBlocks({ blocks, body }: { blocks?: NoteBlock[]; body: string }) {
	const plainRef = useRef<HTMLDivElement>(null);

	useLayoutEffect(() => {
		if (blocks?.length || !plainRef.current) return;
		const headings = plainRef.current.querySelectorAll("h2, h3");
		headings.forEach((el, index) => {
			el.id = `note-heading-${index}`;
			el.classList.add("scroll-mt-6");
		});
	}, [blocks, body]);

	if (!blocks?.length) {
		return (
			<div ref={plainRef} className="lh-prose">
				<HostMarkdown text={body} />
			</div>
		);
	}

	let headingOrdinal = 0;
	return (
		<div className="space-y-5">
			{blocks.map((block, index) => {
				switch (block.type) {
					case "heading": {
						const id = `note-heading-${headingOrdinal++}`;
						return block.level === "2" ? (
							<h2
								key={index}
								id={id}
								className="scroll-mt-6 pt-3 font-prose text-xl font-bold tracking-tight text-foreground"
							>
								{block.text}
							</h2>
						) : (
							<h3
								key={index}
								id={id}
								className="scroll-mt-6 pt-2 font-prose text-lg font-bold tracking-tight text-foreground"
							>
								{block.text}
							</h3>
						);
					}
					case "prose":
						return (
							<div key={index} className="lh-prose">
								<HostMarkdown text={block.text} />
							</div>
						);
					case "code":
						return <NoteCodeBlock key={index} code={block.code} language={block.language} />;
					case "callout":
						return (
							<aside
								key={index}
								className="rounded-lg border border-border/60 bg-card/70 px-4 py-3"
							>
								{block.title.trim() && (
									<p className="mb-1.5 font-ui text-xs font-medium text-foreground">
										{block.title}
									</p>
								)}
								<div className="lh-prose text-foreground/90">
									<HostMarkdown text={block.text} />
								</div>
							</aside>
						);
					case "disclosure":
						return (
							<Disclosure key={index} title={block.title} variant="subtle">
								<div className="lh-prose">
									<HostMarkdown text={block.text} />
								</div>
							</Disclosure>
						);
					case "question":
						return (
							<section
								key={index}
								className="rounded-lg border border-border/60 bg-card/40 px-4 py-3.5"
							>
								<div className="lh-prose font-medium text-foreground">
									<HostMarkdown text={block.question} />
								</div>
								<Disclosure title="Reveal answer" variant="plain" className="mt-2">
									<div className="lh-prose text-foreground/90">
										<HostMarkdown text={block.answer} />
									</div>
								</Disclosure>
							</section>
						);
				}
			})}
		</div>
	);
}

function NoteCodeBlock({ code, language }: { code: string; language: string }) {
	const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
	const [scratchOpen, setScratchOpen] = useState(false);
	const [scratchCode, setScratchCode] = useState(code);
	const [scratchCopied, setScratchCopied] = useState(false);
	const [tokens, setTokens] = useState<ShikiToken[][] | null>(null);
	const copyTimerRef = useRef<number | undefined>(undefined);
	const scratchTimerRef = useRef<number | undefined>(undefined);
	const isLight = useIsLightTheme();

	useEffect(() => {
		setScratchCode(code);
	}, [code]);

	useEffect(() => {
		let cancelled = false;
		setTokens(null);
		uncachedMarkdownCode.highlight(
			{
				code,
				language: (language || "text") as Parameters<typeof uncachedMarkdownCode.highlight>[0]["language"],
				themes: ["github-light", "github-dark"],
			},
			(result) => {
				if (cancelled || !result?.tokens) return;
				setTokens(result.tokens as ShikiToken[][]);
			},
		);
		return () => {
			cancelled = true;
		};
	}, [code, language]);

	useEffect(
		() => () => {
			window.clearTimeout(copyTimerRef.current);
			window.clearTimeout(scratchTimerRef.current);
		},
		[],
	);

	const handleCopy = async () => {
		const ok = await copyToClipboard(code);
		setCopyState(ok ? "copied" : "error");
		window.clearTimeout(copyTimerRef.current);
		copyTimerRef.current = window.setTimeout(() => setCopyState("idle"), 2000);
	};

	const handleCopyScratch = async () => {
		const ok = await copyToClipboard(scratchCode);
		if (!ok) return;
		setScratchCopied(true);
		window.clearTimeout(scratchTimerRef.current);
		scratchTimerRef.current = window.setTimeout(() => setScratchCopied(false), 2000);
	};

	const lines = code.replace(/\r\n/g, "\n").split("\n");
	const displayLines: ShikiToken[][] = tokens ?? lines.map((line) => [{ content: line }]);

	return (
		<section className="overflow-hidden rounded-xl border border-border/70 bg-background">
			<div className="flex items-center justify-between gap-2 border-b border-border/60 bg-card/60 px-3 py-1.5">
				<span className="font-ui text-xs text-muted-foreground">{language.trim() || "text"}</span>
				<div className="flex items-center gap-1">
					<Button
						type="button"
						size="xs"
						variant="ghost"
						onClick={() => setScratchOpen((open) => !open)}
						aria-expanded={scratchOpen}
						className="text-muted-foreground hover:text-foreground"
					>
						<TerminalSquareIcon className="size-3" />
						{scratchOpen ? "Close scratch" : "Open in scratch"}
					</Button>
					<Button
						type="button"
						size="xs"
						variant="ghost"
						onClick={() => void handleCopy()}
						className="text-muted-foreground hover:text-foreground"
					>
						{copyState === "copied" ? <CheckIcon className="size-3 text-success" /> : <CopyIcon className="size-3" />}
						{copyState === "copied" ? "Copied" : copyState === "error" ? "Copy failed" : "Copy"}
					</Button>
				</div>
			</div>
			<div
				className={cn(
					"overflow-x-auto py-3 font-mono text-[13px] leading-relaxed",
					isLight ? "bg-card/40" : "bg-[color-mix(in_oklab,var(--background)_86%,black)]",
				)}
			>
				<table className="w-full border-collapse">
					<tbody>
						{displayLines.map((lineTokens, lineIndex) => (
							<tr key={lineIndex}>
								<td
									aria-hidden="true"
									className="w-10 select-none pr-3 pl-3 text-right align-top text-xs text-muted-foreground/45 tabular-nums"
								>
									{lineIndex + 1}
								</td>
								<td className="pr-4 align-top whitespace-pre">
									{lineTokens.length === 0 ? (
										<span>{" "}</span>
									) : (
										lineTokens.map((token, tokenIndex) => {
											const tokenColor = isLight
												? token.htmlStyle?.color ?? token.color
												: token.htmlStyle?.["--shiki-dark"] ?? token.color ?? token.htmlStyle?.color;
											return (
												<span key={tokenIndex} style={tokenColor ? { color: tokenColor } : undefined}>
													{token.content}
												</span>
											);
										})
									)}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{scratchOpen && (
				<div className="border-t border-border/60 bg-card/50 p-3">
					<div className="mb-2 flex items-center justify-between gap-2">
						<span className="font-ui text-xs text-muted-foreground">
							Scratchpad (local copy — editing here does not change the note)
						</span>
						<div className="flex items-center gap-1">
							{scratchCode !== code && (
								<Button type="button" size="xs" variant="ghost" onClick={() => setScratchCode(code)}>
									Reset
								</Button>
							)}
							<Button type="button" size="xs" variant="outline" onClick={() => void handleCopyScratch()}>
								{scratchCopied ? <CheckIcon className="size-3 text-success" /> : <CopyIcon className="size-3" />}
								{scratchCopied ? "Copied" : "Copy scratch"}
							</Button>
							<Button
								type="button"
								size="icon-xs"
								variant="ghost"
								aria-label="Close scratchpad"
								onClick={() => setScratchOpen(false)}
							>
								<XIcon className="size-3" />
							</Button>
						</div>
					</div>
					<textarea
						aria-label="Code scratchpad"
						value={scratchCode}
						onChange={(event) => setScratchCode(event.target.value)}
						rows={Math.min(14, Math.max(4, scratchCode.split("\n").length + 1))}
						spellCheck={false}
						className="w-full resize-y rounded-lg border border-border/70 bg-background p-3 font-mono text-[13px] leading-relaxed text-foreground"
					/>
				</div>
			)}
			<span className="sr-only" role="status">
				{copyState === "copied" ? "Code copied to clipboard" : copyState === "error" ? "Could not copy code" : ""}
			</span>
		</section>
	);
}
