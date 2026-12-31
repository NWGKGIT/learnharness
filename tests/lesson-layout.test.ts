import test from "node:test";
import assert from "node:assert/strict";
import {
	computeLessonWorkspaceLayout,
	DEFAULT_CODE_WIDTH,
	MIN_CHAT_WIDTH_COMPACT,
	MIN_CHAT_WIDTH_DESKTOP,
	MIN_CODE_WIDTH,
} from "../components/lesson-layout.ts";

test("1440px viewport with Sidebar + Code + Side Questions never collapses chat (replaces 144px bug)", () => {
	// 1440 viewport - 288 sidebar = 1152 frameWidth
	const layout = computeLessonWorkspaceLayout({
		frameWidth: 1152,
		codeOpen: true,
		codeMaximized: false,
		preferredCodeWidth: DEFAULT_CODE_WIDTH,
		sideDocked: true,
		sidePanelWidth: 352,
		lessonDrawerOpen: true,
		activeCompanionTab: "code",
	});
	assert.equal(layout.companionMode, "tabbed");
	assert.equal(layout.lessonDrawerMode, "overlay");
	assert.ok(layout.chatWidth >= MIN_CHAT_WIDTH_DESKTOP, `expected chat >= ${MIN_CHAT_WIDTH_DESKTOP}, got ${layout.chatWidth}`);
	assert.ok(layout.codeWidth >= MIN_CODE_WIDTH);
	assert.equal(layout.showCodePane, true);
	assert.equal(layout.showSidePane, false);
});

test("1280px and 1366px viewports with Sidebar + Code preserve generous chat width (no xl cliff)", () => {
	// 1280 - 288 = 992; 1366 - 288 = 1078
	for (const frameWidth of [992, 1078]) {
		const layout = computeLessonWorkspaceLayout({
			frameWidth,
			codeOpen: true,
			codeMaximized: false,
			preferredCodeWidth: DEFAULT_CODE_WIDTH,
			sideDocked: false,
			lessonDrawerOpen: false,
			activeCompanionTab: "code",
		});
		assert.equal(layout.codeMode, "split");
		assert.ok(layout.chatWidth >= 480, `expected chat >= 480 at frame ${frameWidth}, got ${layout.chatWidth}`);
	}
});

test("1024px viewport with Sidebar + Code maintains readable split", () => {
	// 1024 - 288 = 736
	const layout = computeLessonWorkspaceLayout({
		frameWidth: 736,
		codeOpen: true,
		codeMaximized: false,
		preferredCodeWidth: DEFAULT_CODE_WIDTH,
		sideDocked: false,
		lessonDrawerOpen: false,
		activeCompanionTab: "code",
	});
	assert.equal(layout.codeMode, "split");
	assert.ok(layout.chatWidth >= MIN_CHAT_WIDTH_COMPACT, `got ${layout.chatWidth}`);
	assert.ok(layout.codeWidth >= MIN_CODE_WIDTH, `got ${layout.codeWidth}`);
	assert.equal(layout.chatWidth + layout.codeWidth, 736);
});

test("680px compact viewport uses full-frame sheet for Code instead of crushing chat", () => {
	const layout = computeLessonWorkspaceLayout({
		frameWidth: 680,
		codeOpen: true,
		codeMaximized: false,
		preferredCodeWidth: DEFAULT_CODE_WIDTH,
		sideDocked: false,
		lessonDrawerOpen: false,
		activeCompanionTab: "code",
	});
	assert.equal(layout.codeMode, "sheet");
	assert.equal(layout.codeWidth, 680);
	assert.equal(layout.showChatPane, false);
	assert.equal(layout.showCodePane, true);
});

test("1760px wide viewport supports Chat + Code + Side Questions simultaneously", () => {
	// 1760 - 288 = 1472
	const layout = computeLessonWorkspaceLayout({
		frameWidth: 1472,
		codeOpen: true,
		codeMaximized: false,
		preferredCodeWidth: 500,
		sideDocked: true,
		sidePanelWidth: 352,
		lessonDrawerOpen: false,
		activeCompanionTab: "code",
	});
	assert.equal(layout.companionMode, "dual");
	assert.equal(layout.showChatPane, true);
	assert.equal(layout.showCodePane, true);
	assert.equal(layout.showSidePane, true);
	assert.ok(layout.chatWidth >= 600, `got ${layout.chatWidth}`);
});

test("resizing the map leaves room for the transcript and side questions", () => {
	const base = { codeOpen: false, codeMaximized: false, preferredCodeWidth: DEFAULT_CODE_WIDTH,
		sideDocked: true, sidePanelWidth: 352, lessonDrawerOpen: true, activeCompanionTab: "side" as const, drawerWidth: 540 };
	const wide = computeLessonWorkspaceLayout({ ...base, frameWidth: 1500 });
	assert.equal(wide.lessonDrawerWidth, 540);
	const narrow = computeLessonWorkspaceLayout({ ...base, frameWidth: 980 });
	assert.ok(narrow.chatWidth >= MIN_CHAT_WIDTH_COMPACT);
	assert.equal(narrow.chatWidth + narrow.lessonDrawerWidth + 352, 980);
});

test("a wide user-resized companion counts at its actual width", () => {
	const layout = computeLessonWorkspaceLayout({ frameWidth: 1280, codeOpen: true, codeMaximized: false,
		preferredCodeWidth: DEFAULT_CODE_WIDTH, sideDocked: true, sidePanelWidth: 720, lessonDrawerOpen: false, activeCompanionTab: "code" });
	assert.equal(layout.companionMode, "tabbed");
	assert.equal(layout.showSidePane, false);
});
