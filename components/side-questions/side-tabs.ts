import { isSideTabId } from "@/src/core";

export const MAX_SIDE_TABS = 10;
export interface SideTab { threadId: string; segmentId: string }
export interface SideTabs { open: SideTab[]; active?: string }

export function selectSideTab(tabs: SideTabs, tab: SideTab): SideTabs {
	if (tabs.open.some(t => t.threadId === tab.threadId)) return { ...tabs, active: tab.threadId };
	if (tabs.open.length >= MAX_SIDE_TABS) return tabs;
	return { open: [...tabs.open, tab], active: tab.threadId };
}

export function closeSideTab(tabs: SideTabs, id: string): SideTabs {
	const index = tabs.open.findIndex(t => t.threadId === id);
	const open = tabs.open.filter(t => t.threadId !== id);
	return { open, active: tabs.active === id ? (open[index] ?? open.at(-1))?.threadId : tabs.active };
}

// Persist only identifiers. Text and quotations stay in the lesson store.
export function readSideTabs(chatId: string): SideTabs {
	try {
		const saved: SideTabs = JSON.parse(localStorage.getItem("lh:side-tabs:" + chatId) ?? "null");
		if (Array.isArray(saved?.open)) {
			let tabs: SideTabs = { open: [] };
			for (const tab of saved.open.slice(0, MAX_SIDE_TABS)) {
				if (typeof tab?.segmentId === "string" && typeof tab.threadId === "string" &&
					(isSideTabId(tab.threadId) || tab.threadId === "side_" + tab.segmentId)) tabs = selectSideTab(tabs, tab);
			}
			if (tabs.open.some(t => t.threadId === saved.active)) tabs.active = saved.active;
			return tabs;
		}
	} catch { /* Storage can be unavailable in a private browser. */ }
	return { open: [] };
}
