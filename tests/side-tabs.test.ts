import assert from "node:assert/strict";
import test from "node:test";
import { selectSideTab, closeSideTab, type SideTabs } from "../components/side-questions/side-tabs.ts";

test("the limit applies to open tabs, not follow-ups or saved conversations", () => {
	let tabs: SideTabs = { open: [] };
	const tab = (n: number) => ({ threadId: String(n), segmentId: "same" });
	for (let i = 0; i < 11; i++) tabs = selectSideTab(tabs, tab(i));
	assert.equal(tabs.open.length, 10);
	assert.equal(tabs.active, "9");
	tabs = selectSideTab(tabs, tab(2));
	assert.equal(tabs.active, "2");
	tabs = closeSideTab(tabs, "2");
	assert.equal(tabs.active, "3");
	assert.equal(selectSideTab(tabs, tab(2)).active, "2");
	assert.equal(selectSideTab(tabs, tab(10)).active, "10");
});
