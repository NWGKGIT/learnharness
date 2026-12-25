import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Text } from "@codemirror/state";
import {
	extractBufferSymbols,
	getLocalCompletions,
	mergeCompletions,
	type CodeCompletion,
} from "../lib/code-intelligence/completions.ts";
import { parseCompilerDiagnostics, toCodeMirrorDiagnostics } from "../lib/code-intelligence/diagnostics.ts";
import { formatCodeLocally } from "../lib/code-intelligence/format.ts";
import {
	completeGoSource,
	formatGoSource,
	handleCodeToolingRequest,
	probeGoTool,
	resetGoToolProbeCache,
} from "../src/server/code-tooling.ts";

function labelsOf(res: ReturnType<typeof getLocalCompletions>): string[] {
	return (res?.options ?? []).map((o) => o.label);
}

describe("Go local code completions", () => {
	it("completes stdlib package members on dot (fmt., strings., sync., context., binary., io., bufio., sort., slices., maps., errors., time., os., strconv., math., bytes., json.)", () => {
		const cases: Array<[string, string[]]> = [
			["package main\nimport \"fmt\"\nfunc main() { fmt.", ["Println", "Printf", "Sprintf", "Scan", "Scanln", "Scanf", "Errorf", "Fprintf"]],
			["package main\nfunc main() { strings.", ["Split", "Join", "Fields", "Contains", "HasPrefix", "TrimSpace", "Builder"]],
			["package main\nfunc main() { sync.", ["Mutex", "RWMutex", "WaitGroup", "Once", "Map"]],
			["package main\nfunc main() { context.", ["Background", "TODO", "WithCancel", "WithTimeout", "WithDeadline"]],
			["package main\nfunc main() { binary.", ["BigEndian", "LittleEndian", "Read", "Write"]],
			["package main\nfunc main() { binary.BigEndian.", ["Uint32", "Uint64", "PutUint32"]],
			["package main\nfunc main() { io.", ["ReadFull", "ReadAll", "Copy", "EOF"]],
			["package main\nfunc main() { bufio.", ["NewScanner", "NewReader", "NewWriter"]],
			["package main\nfunc main() { sort.", ["Slice", "Ints", "Strings"]],
			["package main\nfunc main() { slices.", ["Sort", "Contains", "BinarySearch"]],
			["package main\nfunc main() { maps.", ["Clone", "Copy", "Equal"]],
			["package main\nfunc main() { errors.", ["New", "Is", "As"]],
			["package main\nfunc main() { time.", ["Now", "Since", "Sleep", "Second"]],
			["package main\nfunc main() { os.", ["Stdin", "Stdout", "Args", "ReadFile"]],
			["package main\nfunc main() { strconv.", ["Atoi", "Itoa", "ParseInt"]],
			["package main\nfunc main() { math.", ["Abs", "Max", "Min", "Sqrt"]],
			["package main\nfunc main() { bytes.", ["Buffer", "NewBuffer", "Split"]],
			["package main\nimport \"encoding/json\"\nfunc main() { json.", ["Marshal", "Unmarshal", "NewDecoder"]],
		];

		for (const [doc, expected] of cases) {
			const res = getLocalCompletions("go", doc, doc.length, false);
			assert.ok(res, `Expected completions for: ${doc}`);
			const labels = labelsOf(res);
			for (const name of expected) {
				assert.ok(labels.includes(name), `Expected '${name}' in [${labels.slice(0, 12).join(", ")}] for ${doc}`);
			}
		}
	});

	it("resolves aliased Go imports and typed local receivers (bytes.Buffer, bufio.Scanner, sync.Mutex, sync.WaitGroup, chan, custom struct)", () => {
		const doc = `package main
import (
	f "fmt"
	"bufio"
	"bytes"
	"os"
	"sync"
)
type Node struct {
	Value int
}
func (n *Node) Label() string { return "" }
func main() {
	var buf bytes.Buffer
	sc := bufio.NewScanner(os.Stdin)
	var mu sync.Mutex
	var wg sync.WaitGroup
	ch := make(chan int, 4)
	n := Node{Value: 1}
	f.
}`;
		const fDot = doc.indexOf("f.") + 2;
		assert.ok(labelsOf(getLocalCompletions("go", doc, fDot)).includes("Println"));

		const withBuf = `${doc}\n// test\nfunc t() { buf.`;
		const bufLabels = labelsOf(getLocalCompletions("go", withBuf, withBuf.length));
		assert.ok(bufLabels.includes("WriteString"));
		assert.ok(bufLabels.includes("Bytes"));
		assert.ok(bufLabels.includes("String"));

		const withSc = `${doc}\nfunc t() { sc.`;
		const scLabels = labelsOf(getLocalCompletions("go", withSc, withSc.length));
		assert.ok(scLabels.includes("Scan"));
		assert.ok(scLabels.includes("Text"));
		assert.ok(scLabels.includes("Err"));

		const withMu = `${doc}\nfunc t() { mu.`;
		const muLabels = labelsOf(getLocalCompletions("go", withMu, withMu.length));
		assert.ok(muLabels.includes("Lock"));
		assert.ok(muLabels.includes("Unlock"));

		const withWg = `${doc}\nfunc t() { wg.`;
		const wgLabels = labelsOf(getLocalCompletions("go", withWg, withWg.length));
		assert.ok(wgLabels.includes("Add"));
		assert.ok(wgLabels.includes("Done"));
		assert.ok(wgLabels.includes("Wait"));

		const withNode = `${doc}\nfunc t() { n.`;
		const nodeLabels = labelsOf(getLocalCompletions("go", withNode, withNode.length));
		assert.ok(nodeLabels.includes("Value"));
		assert.ok(nodeLabels.includes("Label"));

		const extracted = extractBufferSymbols("go", doc);
		assert.equal(extracted.varTypes.get("ch"), "chan int");
	});

	it("tags language-aware vs lexical completions and supports explicit Ctrl+Space on empty prefix", () => {
		const doc = [
			"package main",
			"func main() {",
			"\t// customTokenInComment",
			"\t",
			"}",
		].join("\n");
		const emptyLinePos = doc.indexOf("\t\n}") + 1;
		assert.equal(getLocalCompletions("go", doc, emptyLinePos, false), null);
		const explicitRes = getLocalCompletions("go", doc, emptyLinePos, true);
		assert.ok(explicitRes && explicitRes.options.length > 0);
		const opts = explicitRes.options as CodeCompletion[];
		const fmtOpt = opts.find((o) => o.label === "fmt");
		const lexOpt = opts.find((o) => o.label === "customTokenInComment");
		assert.equal(fmtOpt?.sourceKind, "language");
		assert.equal(lexOpt?.sourceKind, "lexical");
	});
});

describe("Java local code completions", () => {
	it("infers LinkedHashMap (var & typed) and Scanner receiver methods on dot", () => {
		const doc = `import java.util.*;
public class Main {
    public static void main(String[] args) {
        var cache = new LinkedHashMap<String, Boolean>(16, 0.75f, true);
        Scanner in = new Scanner(System.in);
        String line = "hello";
        cache.
    }
}`;
		const cacheDot = doc.indexOf("cache.") + "cache.".length;
		const cacheRes = getLocalCompletions("java", doc, cacheDot);
		const cacheLabels = labelsOf(cacheRes);
		for (const m of [
			"get",
			"put",
			"getOrDefault",
			"containsKey",
			"remove",
			"size",
			"isEmpty",
			"keySet",
			"values",
			"entrySet",
			"pollFirstEntry",
			"pollLastEntry",
			"firstEntry",
			"clear",
			"computeIfAbsent",
		]) {
			assert.ok(cacheLabels.includes(m), `Expected LinkedHashMap method '${m}'`);
		}

		const withIn = doc.replace("cache.", "in.");
		const inDot = withIn.indexOf("in.") + "in.".length;
		const inLabels = labelsOf(getLocalCompletions("java", withIn, inDot));
		for (const m of ["next", "nextInt", "nextLong", "nextLine", "hasNext", "hasNextInt", "close"]) {
			assert.ok(inLabels.includes(m), `Expected Scanner method '${m}'`);
		}

		const withLine = doc.replace("cache.", "line.");
		const lineDot = withLine.indexOf("line.") + "line.".length;
		const lineLabels = labelsOf(getLocalCompletions("java", withLine, lineDot));
		for (const m of ["length", "charAt", "substring", "split", "equals", "trim", "indexOf", "startsWith", "toCharArray"]) {
			assert.ok(lineLabels.includes(m), `Expected String method '${m}'`);
		}
	});

	it("completes System.out., String., Arrays., Collections., Math., Integer., and provides autoImport metadata", () => {
		const cases: Array<[string, string[]]> = [
			["class Main { void f() { System.out.", ["println", "print", "printf"]],
			["class Main { void f() { String.", ["join", "format", "valueOf"]],
			["class Main { void f() { Arrays.", ["sort", "binarySearch", "copyOf"]],
			["class Main { void f() { Collections.", ["sort", "reverse", "max", "min"]],
			["class Main { void f() { Math.", ["max", "min", "abs", "sqrt"]],
			["class Main { void f() { Integer.", ["parseInt", "valueOf", "MAX_VALUE"]],
		];
		for (const [doc, expected] of cases) {
			const labels = labelsOf(getLocalCompletions("java", doc, doc.length));
			for (const name of expected) {
				assert.ok(labels.includes(name), `Expected '${name}' for ${doc}`);
			}
		}

		const identDoc = "class Main { void f() { LinkedHash";
		const res = getLocalCompletions("java", identDoc, identDoc.length);
		const lhm = (res?.options as CodeCompletion[] | undefined)?.find((o) => o.label === "LinkedHashMap");
		assert.equal(lhm?.autoImport, "import java.util.LinkedHashMap;");
	});
});

describe("Python and JS/TS local completions", () => {
	it("completes Python modules, aliases, builtins, and inferred instance methods", () => {
		const doc = `import collections as col
import heapq
def solve(s: str, nums: list[int]):
    q = col.deque()
    counts = col.Counter()
    col.`;
		assert.ok(labelsOf(getLocalCompletions("python", doc, doc.length)).includes("deque"));

		const withHeapq = `${doc}\n    heapq.`;
		assert.ok(labelsOf(getLocalCompletions("python", withHeapq, withHeapq.length)).includes("heappush"));

		const withStr = `${doc}\n    s.`;
		assert.ok(labelsOf(getLocalCompletions("python", withStr, withStr.length)).includes("split"));

		const withList = `${doc}\n    nums.`;
		assert.ok(labelsOf(getLocalCompletions("python", withList, withList.length)).includes("append"));

		const withDeque = `${doc}\n    q.`;
		assert.ok(labelsOf(getLocalCompletions("python", withDeque, withDeque.length)).includes("popleft"));

		const withCounter = `${doc}\n    counts.`;
		const counterLabels = labelsOf(getLocalCompletions("python", withCounter, withCounter.length));
		assert.ok(counterLabels.includes("most_common"));
		assert.ok(counterLabels.includes("get"));
	});

	it("completes JS/TS global namespaces, typed instances, TS utility types, and deduplicates merged completions", () => {
		const doc = `const items: number[] = [1, 2, 3];
const lookup = new Map<string, number>();
const seen = new Set<string>();
console.`;
		assert.ok(labelsOf(getLocalCompletions("typescript", doc, doc.length)).includes("log"));

		const withItems = `${doc}\nitems.`;
		const arrLabels = labelsOf(getLocalCompletions("typescript", withItems, withItems.length));
		assert.ok(arrLabels.includes("map"));
		assert.ok(arrLabels.includes("filter"));

		const withMap = `${doc}\nlookup.`;
		assert.ok(labelsOf(getLocalCompletions("typescript", withMap, withMap.length)).includes("get"));

		const withSet = `${doc}\nseen.`;
		assert.ok(labelsOf(getLocalCompletions("typescript", withSet, withSet.length)).includes("add"));

		const tsTypeDoc = "type M = Rec";
		const tsLabels = labelsOf(getLocalCompletions("typescript", tsTypeDoc, tsTypeDoc.length));
		assert.ok(tsLabels.includes("Record"));

		const merged = mergeCompletions(
			[{ label: "Println", sourceKind: "language" }],
			[
				{ label: "Println", sourceKind: "gopls" },
				{ label: "Append", sourceKind: "gopls" },
			],
		);
		assert.deepEqual(
			merged.map((m) => m.label),
			["Println", "Append"],
		);
	});
});

describe("Compiler diagnostics parsing & CodeMirror conversion", () => {
	it("parses Go build errors including multi-line continuations", () => {
		const stderr = `# command-line-arguments
./main.go:12:5: undefined: foo
main.go:8:2: syntax error: unexpected newline, expecting comma or )
\thave (int)
\twant (string)`;
		const parsed = parseCompilerDiagnostics("go", stderr);
		assert.equal(parsed.length, 2);
		assert.deepEqual(parsed[0], {
			line: 12,
			col: 5,
			severity: "error",
			message: "undefined: foo",
			source: "go",
		});
		assert.equal(parsed[1]?.line, 8);
		assert.equal(parsed[1]?.col, 2);
		assert.match(parsed[1]!.message, /have \(int\)/);
		assert.match(parsed[1]!.message, /want \(string\)/);
	});

	it("parses javac errors with caret column and multi-line symbol/location context", () => {
		const stderr = `Main.java:14: error: cannot find symbol
        cache.putt("a", true);
             ^
  symbol:   method putt(String,boolean)
  location: variable cache of type LinkedHashMap<String,Boolean>
Main.java:20: warning: [unchecked] unchecked cast
1 error
1 warning`;
		const parsed = parseCompilerDiagnostics("java", stderr);
		assert.equal(parsed.length, 2);
		assert.equal(parsed[0]?.line, 14);
		assert.equal(parsed[0]?.col, 14);
		assert.equal(parsed[0]?.severity, "error");
		assert.match(parsed[0]!.message, /cannot find symbol/);
		assert.match(parsed[0]!.message, /symbol: method putt/);
		assert.match(parsed[0]!.message, /location: variable cache/);
		assert.equal(parsed[1]?.line, 20);
		assert.equal(parsed[1]?.severity, "warning");
	});

	it("parses both tsc error formats", () => {
		const stderr = `main.ts(10,5): error TS2322: Type 'string' is not assignable to type 'number'.
main.ts:15:9 - error TS2304: Cannot find name 'foo'.`;
		const parsed = parseCompilerDiagnostics("typescript", stderr);
		assert.equal(parsed.length, 2);
		assert.deepEqual(parsed[0], {
			line: 10,
			col: 5,
			severity: "error",
			message: "TS2322: Type 'string' is not assignable to type 'number'.",
			source: "tsc",
		});
		assert.deepEqual(parsed[1], {
			line: 15,
			col: 9,
			severity: "error",
			message: "TS2304: Cannot find name 'foo'.",
			source: "tsc",
		});
	});

	it("parses Python syntax and runtime tracebacks", () => {
		const syntaxErr = `  File "main.py", line 7
    if x == 1
             ^
SyntaxError: expected ':'`;
		const parsedSyntax = parseCompilerDiagnostics("python", syntaxErr);
		assert.equal(parsedSyntax.length, 1);
		assert.equal(parsedSyntax[0]?.line, 7);
		assert.equal(parsedSyntax[0]?.col, 10);
		assert.equal(parsedSyntax[0]?.message, "SyntaxError: expected ':'");

		const runtimeErr = `Traceback (most recent call last):
  File "main.py", line 11, in <module>
    print(missing_var)
          ^^^^^^^^^^^
NameError: name 'missing_var' is not defined`;
		const parsedRuntime = parseCompilerDiagnostics("python", runtimeErr);
		assert.equal(parsedRuntime.length, 1);
		assert.equal(parsedRuntime[0]?.line, 11);
		assert.equal(parsedRuntime[0]?.message, "NameError: name 'missing_var' is not defined");
		assert.ok((parsedRuntime[0]?.endCol ?? 0) > parsedRuntime[0]!.col);
	});

	it("safely clamps out-of-bounds diagnostics to document bounds in toCodeMirrorDiagnostics", () => {
		const doc = Text.of(["line 1", "line 2"]);
		const cm = toCodeMirrorDiagnostics(doc, [
			{ line: 99, col: 250, severity: "error", message: "past EOF", source: "go" },
			{ line: 1, col: 1, endCol: 500, severity: "warning", message: "past EOL", source: "tsc" },
		]);
		assert.equal(cm.length, 2);
		for (const d of cm) {
			assert.ok(d.from >= 0 && d.from <= doc.length);
			assert.ok(d.to >= d.from && d.to <= doc.length);
		}
	});
});

describe("Local fallback formatter", () => {
	it("normalizes brace-language indentation while ignoring braces inside strings and comments", () => {
		const messyJava = `public class Main {
public static void main(String[] args) {
String s = "{not a brace}"; // { also ignored
if (true) {
System.out.println(s);${"   "}
} else {
System.out.println("done");
}
}
}`;
		const { formatted, changed } = formatCodeLocally("java", messyJava);
		assert.equal(changed, true);
		assert.equal(
			formatted,
			`public class Main {
    public static void main(String[] args) {
        String s = "{not a brace}"; // { also ignored
        if (true) {
            System.out.println(s);
        } else {
            System.out.println("done");
        }
    }
}
`,
		);
	});

	it("cleans Python leading tabs and trailing whitespace without corrupting semantic indentation or triple-quoted strings", () => {
		const messyPy = 'def f():   \r\n\tx = """keep   \r\n\tinside"""\r\n\treturn x  \r\n';
		const { formatted, changed } = formatCodeLocally("python", messyPy);
		assert.equal(changed, true);
		assert.equal(formatted, 'def f():\n    x = """keep   \n\tinside"""\n    return x\n');
	});
});

describe("Server Go tooling bridge", () => {
	it("formats Go buffers with gofmt when installed and handles syntax errors safely", async () => {
		resetGoToolProbeCache();
		const gofmtBin = await probeGoTool("gofmt");
		if (gofmtBin) {
			const res = await formatGoSource('package main\nimport "fmt"\nfunc main(){fmt.Println(1)}\n');
			assert.equal(res.available, true);
			assert.equal(res.changed, true);
			assert.equal(res.formatted, 'package main\n\nimport "fmt"\n\nfunc main() { fmt.Println(1) }\n');

			const bad = await formatGoSource("package main\nfunc main( {\n");
			assert.equal(bad.available, true);
			assert.equal(bad.changed, false);
			assert.ok(bad.error && bad.error.length > 0);
		}
	});

	it("gracefully falls back when gofmt/gopls binary is unavailable or aborted", async () => {
		const missingFmt = await formatGoSource("package main\n", { gofmtPath: "/nonexistent/gofmt-missing" });
		assert.deepEqual(missingFmt, { available: false });

		const missingPls = await completeGoSource("package main\n", 0, 0, { goplsPath: "/nonexistent/gopls-missing" });
		assert.deepEqual(missingPls, { available: false, items: [] });

		const ac = new AbortController();
		ac.abort();
		const abortedPls = await completeGoSource("package main\n", 0, 0, { signal: ac.signal });
		assert.deepEqual(abortedPls, { available: false, items: [] });
	});

	it("validates HTTP requests with zod and returns clean fallback for non-Go languages", async () => {
		const badRes = await handleCodeToolingRequest(
			new Request("http://localhost/api/exercises/tooling", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ language: "go", action: "complete", source: "package main" }),
			}),
		);
		assert.equal(badRes.status, 400);

		const hugeRes = await handleCodeToolingRequest(
			new Request("http://localhost/api/exercises/tooling", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ language: "go", action: "format", source: "a".repeat(201 * 1024) }),
			}),
		);
		assert.equal(hugeRes.status, 400);

		const pyRes = await handleCodeToolingRequest(
			new Request("http://localhost/api/exercises/tooling", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ language: "python", action: "format", source: "x = 1\n" }),
			}),
		);
		assert.equal(pyRes.status, 200);
		assert.deepEqual(await pyRes.json(), { available: false });
	});
});
