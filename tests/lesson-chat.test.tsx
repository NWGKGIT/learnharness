import React from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { Chat } from "../components/chat.tsx";
import { createLessonSession } from "../src/core/learning-session.ts";
import type { LhMessage } from "../src/core/index.ts";
import { mountPluginChrome } from "./helpers/plugin-chrome.tsx";

test("the active lesson action sits under the plan in the transcript, once", async () => {
	const session = createLessonSession("one", "guided");
	session.phase = "outline";
	session.sections = [{ id: "intro", title: "Introduction", objectives: [{ id: "a", description: "Explain the idea" }] }];
	const messages: LhMessage[] = [
		{ ...fauxAssistantMessage("First draft"), id: "first", stopReason: "toolUse",
			content: [{ type: "toolCall", id: "draft", name: "lesson_update", arguments: { action: { type: "set-outline", sections: [{ id: "old", title: "Earlier section", objectives: [{ id: "q", description: "Earlier objective" }] }] } } }] },
		{ id: "saved", role: "toolResult", toolName: "lesson_update", toolCallId: "draft", isError: false, timestamp: 1,
			content: [{ type: "text", text: "Saved" }], details: null },
		{ ...fauxAssistantMessage("Here is your plan."), id: "outline", stopReason: "toolUse",
			content: [{ type: "toolCall", id: "plan", name: "lesson_update", arguments: { action: { type: "set-outline" } } }] },
		{ id: "ack", role: "toolResult", toolName: "lesson_update", toolCallId: "plan", isError: false, timestamp: 2,
			content: [{ type: "text", text: "Saved" }], details: null },
		{ ...fauxAssistantMessage("We’ll begin with an example."), id: "intro" },
	];
	const f = await mountPluginChrome({ activate() {} }, <Chat chatId="one" title="Fixture" isLearningLesson initialMessages={messages} initialConfigured={false} />, {
		pathname: "/chat/one",
		prepareDom(dom) {
			const values = { React, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, location: new URL("http://fixture/chat/one"), ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } };
			const saved = Object.keys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
			Object.assign(globalThis, values);
			Object.defineProperty(dom.window.HTMLElement.prototype, "offsetWidth", { configurable: true, get(this: HTMLElement) { return this.clientWidth; } });
			dom.window.HTMLElement.prototype.getAnimations = () => [];
			return () => {
				for (const [key, descriptor] of saved) {
					if (descriptor) Object.defineProperty(globalThis, key, descriptor);
					else Reflect.deleteProperty(globalThis, key);
				}
			};
		},
		fetch: async input => {
			switch (String(input)) {
				case "/api/lessons/one": return Response.json({ session });
				case "/api/chats/one": return Response.json({ id: "one", messages });
				case "/api/chats/one/side-chats": return Response.json({ threads: [], answering: {} });
				case "/api/jobs?chatId=one": return Response.json({ jobs: [], turnInFlight: false });
				case "/api/models": return Response.json({ providers: [], models: [], slots: {} });
				default: return Response.json({});
			}
		},
	});
	try {
		const controls = f.document.querySelectorAll('[aria-label="Lesson progress"]');
		assert.equal(controls.length, 1);
		const row = controls[0]!;
		assert.ok(row.closest("[data-session-find-root]"));
		assert.match(row.previousElementSibling?.textContent ?? "", /Explain the idea/);
		assert.match(f.document.body.textContent ?? "", /Earlier objective/);
		assert.equal(row.querySelector("button")?.textContent, "Lock objectives");
		assert.ok(f.document.querySelector('[data-testid="side-question-toggle"]'));
	} finally { await f.close(); }
});
