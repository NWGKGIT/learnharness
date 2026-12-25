import test from "node:test";
import assert from "node:assert/strict";
import { parseExerciseSubmission } from "../components/exercise-submission-card.tsx";

test("parseExerciseSubmission extracts structured code and test results from tutor submission text", () => {
	const raw = `My solution for coding task lru-cache:

\`\`\`java
public class Main {}
\`\`\`
Run run-123: failed. Hidden tests were not revealed before this attempt.
Results: [{"id":"c1","label":"Refresh on hit","passed":false,"expected":"A B","actual":"B A"}]
Passing tests alone does not establish conceptual mastery.`;

	const parsed = parseExerciseSubmission(raw);
	assert.ok(parsed);
	assert.equal(parsed.taskId, "lru-cache");
	assert.equal(parsed.language, "java");
	assert.equal(parsed.status, "failed");
	assert.equal(parsed.source, "public class Main {}");
	assert.ok(Array.isArray(parsed.results));
	assert.equal(parsed.results.length, 1);
	assert.equal(parsed.results[0]?.label, "Refresh on hit");
});

test("parseExerciseSubmission returns null for ordinary user messages", () => {
	assert.equal(parseExerciseSubmission("Why does LinkedHashMap reorder on get?"), null);
});
