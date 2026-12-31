import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LessonControls } from "../components/lesson-controls.tsx";
import { LearningModePicker } from "../components/learning-mode.tsx";
import { createLessonSession, type LessonSession } from "../src/core/learning-session.ts";

function render(phase: LessonSession["phase"], mode: LessonSession["mode"] = "guided", entry: LessonSession["entryPoint"] = "lesson") {
	const session = createLessonSession("lesson", mode, entry);
	session.phase = phase;
	session.sections = ["One", "Two"].map(id => ({ id, title: id, objectives: [] }));
	return renderToStaticMarkup(<LessonControls session={session} disabled={false} error="" act={async () => {}} />);
}

test("outline controls give way to the current section and then disappear on completion", () => {
	const outline = render("outline");
	assert.match(outline, /2 sections/);
	assert.match(outline, /Lock objectives/);
	assert.doesNotMatch(outline, /Section 1 of|Review the graphical/);
	assert.match(outline, /Guided/);
	assert.doesNotMatch(outline, /<details/);
	assert.match(render("explanation"), /Section 1 of 2/);
	assert.doesNotMatch(render("explanation"), /Lock objectives/);
	assert.doesNotMatch(render("complete"), /<button|Section 1 of/);
	assert.doesNotMatch(render("grill"), /Start grill/);
});

test("lesson actions respect entry point and mastery requirements", () => {
	assert.match(render("quick-check"), /Skip quick check/);
	assert.match(render("review-gaps"), /Continue with gaps/);
	assert.doesNotMatch(render("review-gaps", "strict"), /Continue with gaps/);
	assert.match(render("outline", "guided", "grill"), /Lock objectives/);
	assert.doesNotMatch(render("outline", "guided", "grill"), /Start explanation/);
});

test("learning mode uses a menu and requires an explicit choice", () => {
	const html = renderToStaticMarkup(<LearningModePicker value="" onChange={() => {}} disabled={false} />);
	assert.match(html, /aria-haspopup="menu"/);
	assert.match(html, /Choose learning mode/);
	assert.doesNotMatch(html, /<select|Guided/);
});
