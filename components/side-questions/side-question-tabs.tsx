"use client";

import { useLayoutEffect, useRef } from "react";
import { History, Plus, X } from "lucide-react";
import { Button } from "../ui/button";
import { SegmentedTabs } from "../ui/segmented-tabs";
import type { SideTab } from "./side-tabs";
import type { useSideThread } from "../use-side-thread";

export function SideQuestionTabs({ side, select, create, close }: {
	side: ReturnType<typeof useSideThread>;
	select: (tab: SideTab) => void;
	create: () => void;
	close: () => void;
}) {
	const strip = useRef<HTMLDivElement>(null);
	const { tabs, threads, full } = side;
	const active = tabs.active;
	useLayoutEffect(() => {
		const bar = strip.current;
		const tab = bar?.querySelector<HTMLElement>('[aria-selected="true"]');
		if (!bar || !tab) return;
		const reveal = () => {
			const rect = tab.getBoundingClientRect();
			const bounds = bar.getBoundingClientRect();
			if (rect.left < bounds.left) bar.scrollLeft += rect.left - bounds.left;
			else if (rect.right > bounds.right) bar.scrollLeft += rect.right - bounds.right;
		};
		reveal();
		const observer = new ResizeObserver(reveal);
		observer.observe(bar);
		observer.observe(tab.parentElement!);
		return () => observer.disconnect();
	}, [active]);
	if (!active) return null;
	const saved = new Map(threads.map(thread => [thread.id, thread]));
	const history = threads.filter(thread => !tabs.open.some(tab => tab.threadId === thread.id)).reverse();
	const title = (id: string) => saved.get(id)?.messages.find(message => message.role === "user")?.text.slice(0, 80) || "New question";
	const limit = "Close a tab to open another. You can have 10 open at once.";
	return <>
		<div className="flex min-w-0 shrink-0 items-center gap-1 border-b pb-1">
			<div ref={strip} className="min-w-0 flex-1 overflow-x-auto">
				<SegmentedTabs label="Side questions" value={active} className="border-0 p-0"
					options={tabs.open.map(({ threadId }, index) => ({
						value: threadId, label: <span className="max-w-32 truncate" title={title(threadId)}>{index + 1}. {title(threadId)}</span>,
					}))} onChange={id => select(tabs.open.find(tab => tab.threadId === id)!)} />
			</div>
			<Button size="icon-xs" variant="ghost" aria-label="Close current question tab" title="Close tab" onClick={close}><X /></Button>
			<Button size="icon-xs" variant="ghost" aria-label="New side question" title={full ? limit : "New side question"} disabled={full} onClick={create}><Plus /></Button>
			<label className="relative flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-accent focus-within:ring-2 has-disabled:opacity-40"
				title={full ? limit : history.length ? "Reopen a question" : "No closed questions"}>
				<History className="size-4" aria-hidden />
				<select className="absolute inset-0 w-full cursor-pointer opacity-0" aria-label="Reopen a question" value="" disabled={full || !history.length}
					onChange={event => {
						const thread = saved.get(event.target.value);
						if (thread) select({ threadId: thread.id, segmentId: thread.anchor.messageId });
					}}>
					<option value="" disabled>Closed questions</option>
					{history.map(thread => <option key={thread.id} value={thread.id}>{title(thread.id)}</option>)}
				</select>
			</label>
		</div>
		{side.limit && <p role="status" className="text-sm">{limit}</p>}
	</>;
}
