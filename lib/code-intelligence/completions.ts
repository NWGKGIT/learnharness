import type { Completion, CompletionContext, CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import { snippetCompletion } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import type { ExerciseLanguage } from "@/src/core";

export type CompletionOrigin = "language" | "lexical" | "gopls";

export interface CodeCompletion extends Completion {
	/** Distinguishes language-aware stdlib/type completions from lexical buffer symbols or gopls. */
	sourceKind?: CompletionOrigin;
	/** Suggested import statement when completing an unimported stdlib symbol. */
	autoImport?: string;
	/** Full call or member signature for tooltip/documentation consumers. */
	signature?: string;
}

interface MemberSpec {
	label: string;
	type: "method" | "function" | "property" | "constant" | "type" | "class" | "interface" | "variable";
	detail?: string;
	signature?: string;
	info?: string;
	snippet?: string;
	boost?: number;
	autoImport?: string;
}

interface BufferSymbol {
	name: string;
	kind: "variable" | "parameter" | "function" | "method" | "class" | "type" | "property" | "constant" | "namespace";
	inferredType?: string;
	detail?: string;
	signature?: string;
	ownerType?: string;
}

interface ExtractedBuffer {
	symbols: BufferSymbol[];
	varTypes: Map<string, string>;
	imports: Map<string, string>;
	userTypeMembers: Map<string, MemberSpec[]>;
}

const SECTION_MEMBERS = { name: "Members", rank: 1 };
const SECTION_SCOPE = { name: "In scope", rank: 2 };
const SECTION_STDLIB = { name: "Standard library", rank: 3 };
const SECTION_SNIPPETS = { name: "Snippets", rank: 4 };
const SECTION_KEYWORDS = { name: "Keywords", rank: 5 };
const SECTION_LEXICAL = { name: "Buffer words", rank: 6 };

function makeCompletion(
	spec: MemberSpec,
	sourceKind: CompletionOrigin,
	section: { name: string; rank: number },
): CodeCompletion {
	const base: CodeCompletion = {
		label: spec.label,
		type: spec.type,
		detail: spec.detail ?? spec.signature,
		info: spec.info ?? (spec.autoImport ? `${spec.signature ?? spec.label}\nImport: ${spec.autoImport}` : spec.signature),
		boost: spec.boost,
		section,
		sourceKind,
		autoImport: spec.autoImport,
		signature: spec.signature,
	};
	if (spec.snippet) {
		const c = snippetCompletion(spec.snippet, base) as CodeCompletion;
		c.sourceKind = sourceKind;
		c.autoImport = spec.autoImport;
		c.signature = spec.signature;
		return c;
	}
	return base;
}

function fnSpec(
	label: string,
	snippet: string,
	signature: string,
	info?: string,
	type: MemberSpec["type"] = "function",
	autoImport?: string,
): MemberSpec {
	return { label, type, detail: signature, signature, info, snippet, autoImport };
}

function methodSpec(label: string, snippet: string, signature: string, info?: string): MemberSpec {
	return { label, type: "method", detail: signature, signature, info, snippet };
}

function propSpec(label: string, detail: string, info?: string, type: MemberSpec["type"] = "property"): MemberSpec {
	return { label, type, detail, signature: detail, info };
}

function typeSpec(label: string, detail: string, info?: string, autoImport?: string): MemberSpec {
	return { label, type: "type", detail, signature: detail, info, autoImport };
}

// ============================================================================
// GO STANDARD LIBRARY & BUILTIN CATALOG
// ============================================================================

const GO_PACKAGES: Record<string, MemberSpec[]> = {
	fmt: [
		fnSpec("Println", "Println(${1})", "func(a ...any) (int, error)", "Formats using default formats and writes to stdout with a newline."),
		fnSpec("Printf", 'Printf("${1:%v}\\n", ${2})', "func(format string, a ...any) (int, error)", "Formats according to a format specifier and writes to stdout."),
		fnSpec("Print", "Print(${1})", "func(a ...any) (int, error)", "Formats using default formats and writes to stdout."),
		fnSpec("Sprintf", 'Sprintf("${1:%v}", ${2})', "func(format string, a ...any) string", "Formats according to a format specifier and returns the resulting string."),
		fnSpec("Sprint", "Sprint(${1})", "func(a ...any) string", "Formats using default formats and returns the resulting string."),
		fnSpec("Sprintln", "Sprintln(${1})", "func(a ...any) string", "Formats using default formats with spaces and trailing newline."),
		fnSpec("Fprintf", 'Fprintf(${1:w}, "${2:%v}\\n", ${3})', "func(w io.Writer, format string, a ...any) (int, error)", "Formats according to a format specifier and writes to w."),
		fnSpec("Fprintln", "Fprintln(${1:w}, ${2})", "func(w io.Writer, a ...any) (int, error)", "Formats using default formats and writes to w with a newline."),
		fnSpec("Fprint", "Fprint(${1:w}, ${2})", "func(w io.Writer, a ...any) (int, error)", "Formats using default formats and writes to w."),
		fnSpec("Errorf", 'Errorf("${1:msg}: %w", ${2:err})', "func(format string, a ...any) error", "Formats according to a format specifier and returns a value satisfying error."),
		fnSpec("Scan", "Scan(&${1:v})", "func(a ...any) (int, error)", "Scans space-separated values from standard input."),
		fnSpec("Scanln", "Scanln(&${1:v})", "func(a ...any) (int, error)", "Scans space-separated values from stdin, stopping at newline."),
		fnSpec("Scanf", 'Scanf("${1:%d}", &${2:v})', "func(format string, a ...any) (int, error)", "Scans formatted text from standard input."),
		fnSpec("Fscan", "Fscan(${1:r}, &${2:v})", "func(r io.Reader, a ...any) (int, error)", "Scans space-separated values from r."),
		fnSpec("Fscanf", 'Fscanf(${1:r}, "${2:%d}", &${3:v})', "func(r io.Reader, format string, a ...any) (int, error)", "Scans formatted text from r."),
		fnSpec("Sscan", "Sscan(${1:str}, &${2:v})", "func(str string, a ...any) (int, error)", "Scans space-separated values from str."),
		fnSpec("Sscanf", 'Sscanf(${1:str}, "${2:%d}", &${3:v})', "func(str string, format string, a ...any) (int, error)", "Scans formatted text from str."),
		typeSpec("Stringer", "interface { String() string }", "Implemented by any value that has a String method."),
	],
	strings: [
		fnSpec("Split", 'Split(${1:s}, "${2: }")', "func(s, sep string) []string", "Slices s into all substrings separated by sep."),
		fnSpec("SplitN", 'SplitN(${1:s}, "${2: }", ${3:n})', "func(s, sep string, n int) []string", "Slices s into at most n substrings separated by sep."),
		fnSpec("Join", 'Join(${1:elems}, "${2: }")', "func(elems []string, sep string) string", "Concatenates elements with sep between them."),
		fnSpec("Fields", "Fields(${1:s})", "func(s string) []string", "Splits s around each instance of one or more whitespace characters."),
		fnSpec("Contains", "Contains(${1:s}, ${2:substr})", "func(s, substr string) bool", "Reports whether substr is within s."),
		fnSpec("ContainsAny", "ContainsAny(${1:s}, ${2:chars})", "func(s, chars string) bool", "Reports whether any Unicode code points in chars are within s."),
		fnSpec("HasPrefix", "HasPrefix(${1:s}, ${2:prefix})", "func(s, prefix string) bool", "Tests whether s begins with prefix."),
		fnSpec("HasSuffix", "HasSuffix(${1:s}, ${2:suffix})", "func(s, suffix string) bool", "Tests whether s ends with suffix."),
		fnSpec("TrimSpace", "TrimSpace(${1:s})", "func(s string) string", "Returns a slice of s with all leading and trailing white space removed."),
		fnSpec("Trim", "Trim(${1:s}, ${2:cutset})", "func(s, cutset string) string", "Returns a slice of s with leading and trailing characters in cutset removed."),
		fnSpec("TrimPrefix", "TrimPrefix(${1:s}, ${2:prefix})", "func(s, prefix string) string", "Returns s without the provided leading prefix string."),
		fnSpec("TrimSuffix", "TrimSuffix(${1:s}, ${2:suffix})", "func(s, suffix string) string", "Returns s without the provided trailing suffix string."),
		fnSpec("Replace", "Replace(${1:s}, ${2:old}, ${3:new}, ${4:n})", "func(s, old, new string, n int) string", "Replaces the first n non-overlapping instances of old with new."),
		fnSpec("ReplaceAll", "ReplaceAll(${1:s}, ${2:old}, ${3:new})", "func(s, old, new string) string", "Replaces all non-overlapping instances of old with new."),
		fnSpec("Index", "Index(${1:s}, ${2:substr})", "func(s, substr string) int", "Returns the index of the first instance of substr in s, or -1."),
		fnSpec("LastIndex", "LastIndex(${1:s}, ${2:substr})", "func(s, substr string) int", "Returns the index of the last instance of substr in s, or -1."),
		fnSpec("Count", "Count(${1:s}, ${2:substr})", "func(s, substr string) int", "Counts the number of non-overlapping instances of substr in s."),
		fnSpec("ToLower", "ToLower(${1:s})", "func(s string) string", "Returns s with all Unicode letters mapped to lower case."),
		fnSpec("ToUpper", "ToUpper(${1:s})", "func(s string) string", "Returns s with all Unicode letters mapped to upper case."),
		fnSpec("Repeat", "Repeat(${1:s}, ${2:count})", "func(s string, count int) string", "Returns a new string consisting of count copies of s."),
		fnSpec("Cut", "Cut(${1:s}, ${2:sep})", "func(s, sep string) (before, after string, found bool)", "Slices s around the first instance of sep."),
		fnSpec("CutPrefix", "CutPrefix(${1:s}, ${2:prefix})", "func(s, prefix string) (after string, found bool)", "Returns s without prefix and whether prefix was found."),
		fnSpec("CutSuffix", "CutSuffix(${1:s}, ${2:suffix})", "func(s, suffix string) (before string, found bool)", "Returns s without suffix and whether suffix was found."),
		fnSpec("EqualFold", "EqualFold(${1:s}, ${2:t})", "func(s, t string) bool", "Reports whether s and t are equal under simple Unicode case-folding."),
		fnSpec("NewReader", "NewReader(${1:s})", "func(s string) *strings.Reader", "Returns a new Reader reading from s."),
		typeSpec("Builder", "struct", "Efficiently builds a string using Write methods."),
	],
	sync: [
		typeSpec("Mutex", "struct", "A mutual exclusion lock (zero value is unlocked)."),
		typeSpec("RWMutex", "struct", "A reader/writer mutual exclusion lock."),
		typeSpec("WaitGroup", "struct", "Waits for a collection of goroutines to finish."),
		typeSpec("Once", "struct", "An object that will perform exactly one action."),
		typeSpec("Map", "struct", "A concurrency-safe map[any]any."),
		typeSpec("Pool", "struct", "A set of temporary objects that may be individually saved and retrieved."),
		typeSpec("Cond", "struct", "Implements a condition variable for goroutines."),
		typeSpec("Locker", "interface { Lock(); Unlock() }", "Represents an object that can be locked and unlocked."),
		fnSpec("NewCond", "NewCond(${1:l})", "func(l Locker) *Cond", "Returns a new Cond with Locker l."),
	],
	context: [
		fnSpec("Background", "Background()", "func() context.Context", "Returns a non-nil, empty Context."),
		fnSpec("TODO", "TODO()", "func() context.Context", "Returns a non-nil, empty Context when unclear which Context to use."),
		fnSpec("WithCancel", "WithCancel(${1:parent})", "func(parent Context) (ctx Context, cancel CancelFunc)", "Returns a copy of parent with a new Done channel and cancel func."),
		fnSpec("WithCancelCause", "WithCancelCause(${1:parent})", "func(parent Context) (ctx Context, cancel CancelCauseFunc)", "Behaves like WithCancel but sets a cancellation cause."),
		fnSpec("WithTimeout", "WithTimeout(${1:parent}, ${2:timeout})", "func(parent Context, timeout time.Duration) (Context, CancelFunc)", "Returns WithDeadline(parent, time.Now().Add(timeout))."),
		fnSpec("WithDeadline", "WithDeadline(${1:parent}, ${2:deadline})", "func(parent Context, d time.Time) (Context, CancelFunc)", "Returns a copy of parent whose deadline is adjusted to be no later than d."),
		fnSpec("WithValue", "WithValue(${1:parent}, ${2:key}, ${3:val})", "func(parent Context, key, val any) Context", "Returns a copy of parent associated with key and val."),
		typeSpec("Context", "interface", "Carries deadlines, cancellation signals, and request-scoped values."),
		propSpec("Canceled", "error", "Error returned by Context.Err when the context is canceled.", "constant"),
		propSpec("DeadlineExceeded", "error", "Error returned by Context.Err when the context's deadline passes.", "constant"),
	],
	binary: [
		propSpec("BigEndian", "bigEndian (ByteOrder)", "Big-endian implementation of ByteOrder.", "variable"),
		propSpec("LittleEndian", "littleEndian (ByteOrder)", "Little-endian implementation of ByteOrder.", "variable"),
		propSpec("NativeEndian", "nativeEndian (ByteOrder)", "Native-endian implementation of ByteOrder.", "variable"),
		fnSpec("Read", "Read(${1:r}, ${2:binary.BigEndian}, &${3:data})", "func(r io.Reader, order ByteOrder, data any) error", "Reads structured binary data from r into data."),
		fnSpec("Write", "Write(${1:w}, ${2:binary.BigEndian}, ${3:data})", "func(w io.Writer, order ByteOrder, data any) error", "Writes the binary representation of data into w."),
		fnSpec("Size", "Size(${1:v})", "func(v any) int", "Returns how many bytes Write would generate to encode v."),
		fnSpec("PutVarint", "PutVarint(${1:buf}, ${2:x})", "func(buf []byte, x int64) int", "Encodes an int64 into buf and returns the number of bytes written."),
		fnSpec("Varint", "Varint(${1:buf})", "func(buf []byte) (int64, int)", "Decodes an int64 from buf and returns that value and byte count."),
		fnSpec("PutUvarint", "PutUvarint(${1:buf}, ${2:x})", "func(buf []byte, x uint64) int", "Encodes a uint64 into buf and returns the number of bytes written."),
		fnSpec("Uvarint", "Uvarint(${1:buf})", "func(buf []byte) (uint64, int)", "Decodes a uint64 from buf and returns that value and byte count."),
		fnSpec("AppendUvarint", "AppendUvarint(${1:buf}, ${2:x})", "func(buf []byte, x uint64) []byte", "Appends the varint-encoded form of x to buf."),
	],
	io: [
		fnSpec("ReadFull", "ReadFull(${1:r}, ${2:buf})", "func(r Reader, buf []byte) (n int, err error)", "Reads exactly len(buf) bytes from r into buf."),
		fnSpec("ReadAll", "ReadAll(${1:r})", "func(r Reader) ([]byte, error)", "Reads from r until an error or EOF and returns the data read."),
		fnSpec("Copy", "Copy(${1:dst}, ${2:src})", "func(dst Writer, src Reader) (written int64, err error)", "Copies from src to dst until either EOF is reached or an error occurs."),
		fnSpec("CopyN", "CopyN(${1:dst}, ${2:src}, ${3:n})", "func(dst Writer, src Reader, n int64) (written int64, err error)", "Copies n bytes (or until an error) from src to dst."),
		fnSpec("WriteString", "WriteString(${1:w}, ${2:s})", "func(w Writer, s string) (n int, err error)", "Writes the contents of the string s to w."),
		fnSpec("LimitReader", "LimitReader(${1:r}, ${2:n})", "func(r Reader, n int64) Reader", "Returns a Reader that reads from r but stops with EOF after n bytes."),
		fnSpec("MultiReader", "MultiReader(${1:readers})", "func(readers ...Reader) Reader", "Returns a Reader that is the logical concatenation of the provided readers."),
		fnSpec("MultiWriter", "MultiWriter(${1:writers})", "func(writers ...Writer) Writer", "Creates a writer that duplicates its writes to all provided writers."),
		fnSpec("Pipe", "Pipe()", "func() (*PipeReader, *PipeWriter)", "Creates a synchronous in-memory pipe."),
		propSpec("EOF", "error", "Error returned by Read when no more input is available.", "constant"),
		propSpec("ErrUnexpectedEOF", "error", "EOF was encountered in the middle of reading a fixed-size block.", "constant"),
		propSpec("Discard", "Writer", "A Writer on which all Write calls succeed without doing anything.", "variable"),
		typeSpec("Reader", "interface { Read(p []byte) (int, error) }", "Wraps the basic Read method."),
		typeSpec("Writer", "interface { Write(p []byte) (int, error) }", "Wraps the basic Write method."),
		typeSpec("Closer", "interface { Close() error }", "Wraps the basic Close method."),
		typeSpec("ReadWriter", "interface { Reader; Writer }", "Groups the basic Read and Write methods."),
		typeSpec("ReadCloser", "interface { Reader; Closer }", "Groups the basic Read and Close methods."),
	],
	bufio: [
		fnSpec("NewScanner", "NewScanner(${1:os.Stdin})", "func(r io.Reader) *bufio.Scanner", "Returns a new Scanner to read from r."),
		fnSpec("NewReader", "NewReader(${1:os.Stdin})", "func(rd io.Reader) *bufio.Reader", "Returns a new Reader whose buffer has the default size."),
		fnSpec("NewReaderSize", "NewReaderSize(${1:rd}, ${2:size})", "func(rd io.Reader, size int) *bufio.Reader", "Returns a new Reader whose buffer has at least the specified size."),
		fnSpec("NewWriter", "NewWriter(${1:os.Stdout})", "func(w io.Writer) *bufio.Writer", "Returns a new Writer whose buffer has the default size."),
		fnSpec("NewWriterSize", "NewWriterSize(${1:w}, ${2:size})", "func(w io.Writer, size int) *bufio.Writer", "Returns a new Writer whose buffer has at least the specified size."),
		fnSpec("NewReadWriter", "NewReadWriter(${1:r}, ${2:w})", "func(r *Reader, w *Writer) *ReadWriter", "Allocates a new ReadWriter that dispatches to r and w."),
		propSpec("ScanLines", "SplitFunc", "Split function that returns each line of text, stripped of end-of-line marker.", "function"),
		propSpec("ScanWords", "SplitFunc", "Split function that returns each space-separated word of text.", "function"),
		propSpec("ScanRunes", "SplitFunc", "Split function that returns each UTF-8-encoded rune as a token.", "function"),
		propSpec("ScanBytes", "SplitFunc", "Split function that returns each byte as a token.", "function"),
		typeSpec("Scanner", "struct", "Convenient interface for reading data such as newline-delimited lines."),
		typeSpec("Reader", "struct", "Implements buffering for an io.Reader object."),
		typeSpec("Writer", "struct", "Implements buffering for an io.Writer object."),
	],
	sort: [
		fnSpec("Slice", "Slice(${1:x}, func(i, j int) bool { return ${2:x[i] < x[j]} })", "func(x any, less func(i, j int) bool)", "Sorts the slice x given the provided less function."),
		fnSpec("SliceStable", "SliceStable(${1:x}, func(i, j int) bool { return ${2:x[i] < x[j]} })", "func(x any, less func(i, j int) bool)", "Sorts the slice x keeping equal elements in original order."),
		fnSpec("SliceIsSorted", "SliceIsSorted(${1:x}, func(i, j int) bool { return ${2:x[i] < x[j]} })", "func(x any, less func(i, j int) bool) bool", "Reports whether the slice x is sorted according to less."),
		fnSpec("Ints", "Ints(${1:x})", "func(x []int)", "Sorts a slice of ints in increasing order."),
		fnSpec("Strings", "Strings(${1:x})", "func(x []string)", "Sorts a slice of strings in increasing order."),
		fnSpec("Float64s", "Float64s(${1:x})", "func(x []float64)", "Sorts a slice of float64s in increasing order."),
		fnSpec("IntsAreSorted", "IntsAreSorted(${1:x})", "func(x []int) bool", "Reports whether the slice x is sorted in increasing order."),
		fnSpec("StringsAreSorted", "StringsAreSorted(${1:x})", "func(x []string) bool", "Reports whether the slice x is sorted in increasing order."),
		fnSpec("Search", "Search(${1:n}, func(i int) bool { return ${2} })", "func(n int, f func(int) bool) int", "Binary search for the smallest index i in [0, n) at which f(i) is true."),
		fnSpec("SearchInts", "SearchInts(${1:a}, ${2:x})", "func(a []int, x int) int", "Searches for x in a sorted slice of ints and returns the insertion index."),
		fnSpec("SearchStrings", "SearchStrings(${1:a}, ${2:x})", "func(a []string, x string) int", "Searches for x in a sorted slice of strings."),
		fnSpec("Sort", "Sort(${1:data})", "func(data Interface)", "Sorts data in ascending order as determined by Less."),
		fnSpec("Reverse", "Reverse(${1:data})", "func(data Interface) Interface", "Returns the reverse order for data."),
	],
	slices: [
		fnSpec("Sort", "Sort(${1:x})", "func[S ~[]E, E cmp.Ordered](x S)", "Sorts a slice of any ordered type in ascending order."),
		fnSpec("SortFunc", "SortFunc(${1:x}, func(a, b ${2:T}) int { return ${3} })", "func[S ~[]E, E any](x S, cmp func(a, b E) int)", "Sorts the slice x in ascending order as determined by cmp."),
		fnSpec("SortStableFunc", "SortStableFunc(${1:x}, func(a, b ${2:T}) int { return ${3} })", "func[S ~[]E, E any](x S, cmp func(a, b E) int)", "Stable sort using cmp."),
		fnSpec("IsSorted", "IsSorted(${1:x})", "func[S ~[]E, E cmp.Ordered](x S) bool", "Reports whether x is sorted in ascending order."),
		fnSpec("Contains", "Contains(${1:s}, ${2:v})", "func[S ~[]E, E comparable](s S, v E) bool", "Reports whether v is present in s."),
		fnSpec("Index", "Index(${1:s}, ${2:v})", "func[S ~[]E, E comparable](s S, v E) int", "Returns the index of the first occurrence of v in s, or -1."),
		fnSpec("IndexFunc", "IndexFunc(${1:s}, func(e ${2:T}) bool { return ${3} })", "func[S ~[]E, E any](s S, f func(E) bool) int", "Returns the first index i satisfying f(s[i]), or -1."),
		fnSpec("BinarySearch", "BinarySearch(${1:x}, ${2:target})", "func[S ~[]E, E cmp.Ordered](x S, target E) (int, bool)", "Searches for target in a sorted slice."),
		fnSpec("BinarySearchFunc", "BinarySearchFunc(${1:x}, ${2:target}, ${3:cmp})", "func(x S, target T, cmp func(E, T) int) (int, bool)", "Binary search using custom comparator."),
		fnSpec("Reverse", "Reverse(${1:s})", "func[S ~[]E, E any](s S)", "Reverses the elements of the slice in place."),
		fnSpec("Clone", "Clone(${1:s})", "func[S ~[]E, E any](s S) S", "Returns a shallow copy of the slice."),
		fnSpec("Compact", "Compact(${1:s})", "func[S ~[]E, E comparable](s S) S", "Replaces consecutive runs of equal elements with a single copy."),
		fnSpec("Delete", "Delete(${1:s}, ${2:i}, ${3:j})", "func[S ~[]E, E any](s S, i, j int) S", "Removes elements s[i:j] from s, returning the modified slice."),
		fnSpec("Insert", "Insert(${1:s}, ${2:i}, ${3:v})", "func[S ~[]E, E any](s S, i int, v ...E) S", "Inserts values v... into s at index i."),
		fnSpec("Equal", "Equal(${1:s1}, ${2:s2})", "func[S ~[]E, E comparable](s1, s2 S) bool", "Reports whether two slices are equal."),
		fnSpec("Max", "Max(${1:x})", "func[S ~[]E, E cmp.Ordered](x S) E", "Returns the maximal value in x."),
		fnSpec("Min", "Min(${1:x})", "func[S ~[]E, E cmp.Ordered](x S) E", "Returns the minimal value in x."),
		fnSpec("Concat", "Concat(${1:slices})", "func[S ~[]E, E any](slices ...S) S", "Returns a new slice concatenating the passed-in slices."),
	],
	maps: [
		fnSpec("Clone", "Clone(${1:m})", "func[M ~map[K]V, K comparable, V any](m M) M", "Returns a shallow copy of m."),
		fnSpec("Copy", "Copy(${1:dst}, ${2:src})", "func[M1 ~map[K]V, M2 ~map[K]V](dst M1, src M2)", "Copies all key/value pairs in src adding them to dst."),
		fnSpec("DeleteFunc", "DeleteFunc(${1:m}, func(k ${2:K}, v ${3:V}) bool { return ${4} })", "func(m M, del func(K, V) bool)", "Deletes any key/value pairs from m for which del returns true."),
		fnSpec("Equal", "Equal(${1:m1}, ${2:m2})", "func(m1 M1, m2 M2) bool", "Reports whether two maps contain the same key/value pairs."),
		fnSpec("Keys", "Keys(${1:m})", "func[Map ~map[K]V](m Map) iter.Seq[K]", "Returns an iterator over keys in m."),
		fnSpec("Values", "Values(${1:m})", "func[Map ~map[K]V](m Map) iter.Seq[V]", "Returns an iterator over values in m."),
	],
	errors: [
		fnSpec("New", 'New("${1:text}")', "func(text string) error", "Returns an error that formats as the given text."),
		fnSpec("Is", "Is(${1:err}, ${2:target})", "func(err, target error) bool", "Reports whether any error in err's tree matches target."),
		fnSpec("As", "As(${1:err}, &${2:target})", "func(err error, target any) bool", "Finds the first error in err's tree that matches target."),
		fnSpec("Join", "Join(${1:errs})", "func(errs ...error) error", "Returns an error that wraps the given errors."),
		fnSpec("Unwrap", "Unwrap(${1:err})", "func(err error) error", "Returns the result of calling the Unwrap method on err."),
	],
	time: [
		fnSpec("Now", "Now()", "func() time.Time", "Returns the current local time."),
		fnSpec("Since", "Since(${1:t})", "func(t Time) Duration", "Returns the time elapsed since t."),
		fnSpec("Until", "Until(${1:t})", "func(t Time) Duration", "Returns the duration until t."),
		fnSpec("Sleep", "Sleep(${1:d})", "func(d Duration)", "Pauses the current goroutine for at least duration d."),
		fnSpec("After", "After(${1:d})", "func(d Duration) <-chan Time", "Waits for duration d and then sends the current time on the returned channel."),
		fnSpec("NewTimer", "NewTimer(${1:d})", "func(d Duration) *Timer", "Creates a new Timer that will send the current time after duration d."),
		fnSpec("NewTicker", "NewTicker(${1:d})", "func(d Duration) *Ticker", "Returns a new Ticker containing a channel that sends after each tick."),
		fnSpec("Parse", "Parse(${1:layout}, ${2:value})", "func(layout, value string) (Time, error)", "Parses a formatted string and returns the time value it represents."),
		fnSpec("ParseDuration", 'ParseDuration("${1:1s}")', "func(s string) (Duration, error)", "Parses a duration string."),
		typeSpec("Duration", "int64", "Represents the elapsed time between two instants as an int64 nanosecond count."),
		typeSpec("Time", "struct", "Represents an instant in time with nanosecond precision."),
		propSpec("Nanosecond", "Duration", "1 nanosecond.", "constant"),
		propSpec("Microsecond", "Duration", "1000 nanoseconds.", "constant"),
		propSpec("Millisecond", "Duration", "1000 microseconds.", "constant"),
		propSpec("Second", "Duration", "1000 milliseconds.", "constant"),
		propSpec("Minute", "Duration", "60 seconds.", "constant"),
		propSpec("Hour", "Duration", "60 minutes.", "constant"),
		propSpec("RFC3339", "string", "Standard RFC 3339 timestamp layout.", "constant"),
	],
	os: [
		propSpec("Stdin", "*os.File", "Standard input file descriptor.", "variable"),
		propSpec("Stdout", "*os.File", "Standard output file descriptor.", "variable"),
		propSpec("Stderr", "*os.File", "Standard error file descriptor.", "variable"),
		propSpec("Args", "[]string", "Command-line arguments, starting with the program name.", "variable"),
		fnSpec("Exit", "Exit(${1:code})", "func(code int)", "Causes the current program to exit with the given status code."),
		fnSpec("Open", "Open(${1:name})", "func(name string) (*File, error)", "Opens the named file for reading."),
		fnSpec("Create", "Create(${1:name})", "func(name string) (*File, error)", "Creates or truncates the named file."),
		fnSpec("ReadFile", "ReadFile(${1:name})", "func(name string) ([]byte, error)", "Reads the named file and returns the contents."),
		fnSpec("WriteFile", "WriteFile(${1:name}, ${2:data}, ${3:0644})", "func(name string, data []byte, perm FileMode) error", "Writes data to the named file, creating it if necessary."),
		fnSpec("Getenv", 'Getenv("${1:KEY}")', "func(key string) string", "Retrieves the value of the environment variable named by the key."),
		fnSpec("LookupEnv", 'LookupEnv("${1:KEY}")', "func(key string) (string, bool)", "Retrieves the value and presence of the environment variable."),
		fnSpec("Stat", "Stat(${1:name})", "func(name string) (FileInfo, error)", "Returns a FileInfo describing the named file."),
	],
	strconv: [
		fnSpec("Atoi", "Atoi(${1:s})", "func(s string) (int, error)", "Equivalent to ParseInt(s, 10, 0), converted to type int."),
		fnSpec("Itoa", "Itoa(${1:i})", "func(i int) string", "Equivalent to FormatInt(int64(i), 10)."),
		fnSpec("ParseInt", "ParseInt(${1:s}, ${2:10}, ${3:64})", "func(s string, base int, bitSize int) (int64, error)", "Interprets a string s in the given base and returns the value."),
		fnSpec("ParseUint", "ParseUint(${1:s}, ${2:10}, ${3:64})", "func(s string, base int, bitSize int) (uint64, error)", "Like ParseInt but for unsigned numbers."),
		fnSpec("ParseFloat", "ParseFloat(${1:s}, ${2:64})", "func(s string, bitSize int) (float64, error)", "Converts the string s to a floating-point number."),
		fnSpec("ParseBool", "ParseBool(${1:str})", "func(str string) (bool, error)", "Returns the boolean value represented by the string."),
		fnSpec("FormatInt", "FormatInt(${1:i}, ${2:10})", "func(i int64, base int) string", "Returns the string representation of i in the given base."),
		fnSpec("FormatUint", "FormatUint(${1:i}, ${2:10})", "func(i uint64, base int) string", "Returns the string representation of uint64 i in the given base."),
		fnSpec("FormatFloat", "FormatFloat(${1:f}, 'f', ${2:-1}, ${3:64})", "func(f float64, fmt byte, prec, bitSize int) string", "Converts floating-point number f to a string."),
		fnSpec("FormatBool", "FormatBool(${1:b})", "func(b bool) string", 'Returns "true" or "false" according to the value of b.'),
		fnSpec("Quote", "Quote(${1:s})", "func(s string) string", "Returns a double-quoted Go string literal representing s."),
	],
	math: [
		fnSpec("Abs", "Abs(${1:x})", "func(x float64) float64", "Returns the absolute value of x."),
		fnSpec("Max", "Max(${1:x}, ${2:y})", "func(x, y float64) float64", "Returns the larger of x or y."),
		fnSpec("Min", "Min(${1:x}, ${2:y})", "func(x, y float64) float64", "Returns the smaller of x or y."),
		fnSpec("Floor", "Floor(${1:x})", "func(x float64) float64", "Returns the greatest integer value less than or equal to x."),
		fnSpec("Ceil", "Ceil(${1:x})", "func(x float64) float64", "Returns the least integer value greater than or equal to x."),
		fnSpec("Round", "Round(${1:x})", "func(x float64) float64", "Returns the nearest integer, rounding half away from zero."),
		fnSpec("Sqrt", "Sqrt(${1:x})", "func(x float64) float64", "Returns the square root of x."),
		fnSpec("Pow", "Pow(${1:x}, ${2:y})", "func(x, y float64) float64", "Returns x**y, the base-x exponential of y."),
		fnSpec("Log", "Log(${1:x})", "func(x float64) float64", "Returns the natural logarithm of x."),
		fnSpec("Log2", "Log2(${1:x})", "func(x float64) float64", "Returns the binary logarithm of x."),
		fnSpec("Log10", "Log10(${1:x})", "func(x float64) float64", "Returns the decimal logarithm of x."),
		fnSpec("Inf", "Inf(${1:1})", "func(sign int) float64", "Returns positive infinity if sign >= 0, negative infinity if sign < 0."),
		fnSpec("IsNaN", "IsNaN(${1:f})", "func(f float64) bool", "Reports whether f is an IEEE 754 not-a-number value."),
		fnSpec("IsInf", "IsInf(${1:f}, ${2:0})", "func(f float64, sign int) bool", "Reports whether f is an infinity."),
		propSpec("MaxInt", "int", "Maximum value of int.", "constant"),
		propSpec("MinInt", "int", "Minimum value of int.", "constant"),
		propSpec("MaxInt64", "int64", "Maximum value of int64.", "constant"),
		propSpec("MinInt64", "int64", "Minimum value of int64.", "constant"),
		propSpec("MaxInt32", "int32", "Maximum value of int32.", "constant"),
		propSpec("MinInt32", "int32", "Minimum value of int32.", "constant"),
		propSpec("MaxFloat64", "float64", "Maximum finite float64 value.", "constant"),
		propSpec("Pi", "float64", "Mathematical constant pi.", "constant"),
	],
	bytes: [
		typeSpec("Buffer", "struct", "A variable-sized buffer of bytes with Read and Write methods."),
		fnSpec("NewBuffer", "NewBuffer(${1:buf})", "func(buf []byte) *bytes.Buffer", "Creates and initializes a new Buffer using buf as its initial contents."),
		fnSpec("NewBufferString", "NewBufferString(${1:s})", "func(s string) *bytes.Buffer", "Creates and initializes a new Buffer using string s."),
		fnSpec("NewReader", "NewReader(${1:b})", "func(b []byte) *bytes.Reader", "Returns a new Reader reading from b."),
		fnSpec("Split", "Split(${1:s}, ${2:sep})", "func(s, sep []byte) [][]byte", "Slices s into all subslices separated by sep."),
		fnSpec("Join", "Join(${1:s}, ${2:sep})", "func(s [][]byte, sep []byte) []byte", "Concatenates the elements of s to create a new byte slice."),
		fnSpec("Contains", "Contains(${1:b}, ${2:subslice})", "func(b, subslice []byte) bool", "Reports whether subslice is within b."),
		fnSpec("HasPrefix", "HasPrefix(${1:s}, ${2:prefix})", "func(s, prefix []byte) bool", "Tests whether byte slice s begins with prefix."),
		fnSpec("HasSuffix", "HasSuffix(${1:s}, ${2:suffix})", "func(s, suffix []byte) bool", "Tests whether byte slice s ends with suffix."),
		fnSpec("TrimSpace", "TrimSpace(${1:s})", "func(s []byte) []byte", "Returns a subslice of s removing all leading and trailing white space."),
		fnSpec("Equal", "Equal(${1:a}, ${2:b})", "func(a, b []byte) bool", "Reports whether a and b are the same length and contain the same bytes."),
		fnSpec("Compare", "Compare(${1:a}, ${2:b})", "func(a, b []byte) int", "Returns an integer comparing two byte slices lexicographically."),
		fnSpec("Index", "Index(${1:s}, ${2:sep})", "func(s, sep []byte) int", "Returns the index of the first instance of sep in s, or -1."),
		fnSpec("ReplaceAll", "ReplaceAll(${1:s}, ${2:old}, ${3:new})", "func(s, old, new []byte) []byte", "Replaces all non-overlapping instances of old with new."),
		fnSpec("Clone", "Clone(${1:b})", "func(b []byte) []byte", "Returns a copy of b[:len(b):len(b)]."),
	],
	json: [
		fnSpec("Marshal", "Marshal(${1:v})", "func(v any) ([]byte, error)", "Returns the JSON encoding of v."),
		fnSpec("MarshalIndent", 'MarshalIndent(${1:v}, "", "  ")', "func(v any, prefix, indent string) ([]byte, error)", "Like Marshal but applies Indent to format the output."),
		fnSpec("Unmarshal", "Unmarshal(${1:data}, &${2:v})", "func(data []byte, v any) error", "Parses the JSON-encoded data and stores the result in v."),
		fnSpec("NewEncoder", "NewEncoder(${1:w})", "func(w io.Writer) *json.Encoder", "Returns a new encoder that writes to w."),
		fnSpec("NewDecoder", "NewDecoder(${1:r})", "func(r io.Reader) *json.Decoder", "Returns a new decoder that reads from r."),
		fnSpec("Valid", "Valid(${1:data})", "func(data []byte) bool", "Reports whether data is a valid JSON encoding."),
		typeSpec("RawMessage", "[]byte", "A raw encoded JSON value."),
	],
	heap: [
		fnSpec("Init", "Init(${1:h})", "func(h heap.Interface)", "Establishes the heap invariants."),
		fnSpec("Push", "Push(${1:h}, ${2:x})", "func(h heap.Interface, x any)", "Pushes the element x onto the heap."),
		fnSpec("Pop", "Pop(${1:h})", "func(h heap.Interface) any", "Removes and returns the minimum element from the heap."),
		fnSpec("Fix", "Fix(${1:h}, ${2:i})", "func(h heap.Interface, i int)", "Re-establishes the heap ordering after element at index i has changed."),
		fnSpec("Remove", "Remove(${1:h}, ${2:i})", "func(h heap.Interface, i int) any", "Removes and returns the element at index i from the heap."),
		typeSpec("Interface", "interface", "Describes the requirements for a type using heap routines."),
	],
	regexp: [
		fnSpec("MustCompile", 'MustCompile(`${1:pattern}`)', "func(str string) *regexp.Regexp", "Compiles a regular expression and panics if invalid."),
		fnSpec("Compile", 'Compile(`${1:pattern}`)', "func(expr string) (*regexp.Regexp, error)", "Parses a regular expression and returns a Regexp object."),
		fnSpec("MatchString", 'MatchString(`${1:pattern}`, ${2:s})', "func(pattern string, s string) (bool, error)", "Reports whether the string s contains any match of pattern."),
		typeSpec("Regexp", "struct", "Representation of a compiled regular expression."),
	],
};

const GO_TYPE_METHODS: Record<string, MemberSpec[]> = {
	"bytes.Buffer": [
		methodSpec("Write", "Write(${1:p})", "func(p []byte) (int, error)", "Appends the contents of p to the buffer."),
		methodSpec("WriteString", "WriteString(${1:s})", "func(s string) (int, error)", "Appends the contents of s to the buffer."),
		methodSpec("WriteByte", "WriteByte(${1:c})", "func(c byte) error", "Appends byte c to the buffer."),
		methodSpec("WriteRune", "WriteRune(${1:r})", "func(r rune) (int, error)", "Appends the UTF-8 encoding of Unicode code point r to the buffer."),
		methodSpec("Bytes", "Bytes()", "func() []byte", "Returns a slice holding the unread portion of the buffer."),
		methodSpec("String", "String()", "func() string", "Returns the contents of the unread portion of the buffer as a string."),
		methodSpec("Len", "Len()", "func() int", "Returns the number of bytes of the unread portion of the buffer."),
		methodSpec("Cap", "Cap()", "func() int", "Returns the capacity of the buffer's underlying byte slice."),
		methodSpec("Reset", "Reset()", "func()", "Resets the buffer to be empty, retaining underlying storage."),
		methodSpec("Grow", "Grow(${1:n})", "func(n int)", "Grows the buffer's capacity to guarantee space for another n bytes."),
		methodSpec("Read", "Read(${1:p})", "func(p []byte) (int, error)", "Reads the next len(p) bytes from the buffer."),
		methodSpec("ReadByte", "ReadByte()", "func() (byte, error)", "Reads and returns the next byte from the buffer."),
		methodSpec("ReadString", "ReadString(${1:'\\n'})", "func(delim byte) (string, error)", "Reads until the first occurrence of delim in the input."),
		methodSpec("Next", "Next(${1:n})", "func(n int) []byte", "Returns a slice containing the next n bytes from the buffer."),
		methodSpec("Truncate", "Truncate(${1:n})", "func(n int)", "Discards all but the first n unread bytes from the buffer."),
	],
	"strings.Builder": [
		methodSpec("WriteString", "WriteString(${1:s})", "func(s string) (int, error)", "Appends the contents of s to the builder's buffer."),
		methodSpec("WriteByte", "WriteByte(${1:c})", "func(c byte) error", "Appends byte c to the builder's buffer."),
		methodSpec("WriteRune", "WriteRune(${1:r})", "func(r rune) (int, error)", "Appends the UTF-8 encoding of r to the builder's buffer."),
		methodSpec("Write", "Write(${1:p})", "func(p []byte) (int, error)", "Appends the contents of p to the builder's buffer."),
		methodSpec("String", "String()", "func() string", "Returns the accumulated string."),
		methodSpec("Len", "Len()", "func() int", "Returns the number of accumulated bytes."),
		methodSpec("Cap", "Cap()", "func() int", "Returns the capacity of the builder's underlying byte slice."),
		methodSpec("Reset", "Reset()", "func()", "Resets the Builder to be empty."),
		methodSpec("Grow", "Grow(${1:n})", "func(n int)", "Grows the builder's capacity to guarantee space for n more bytes."),
	],
	"bufio.Scanner": [
		methodSpec("Scan", "Scan()", "func() bool", "Advances the Scanner to the next token."),
		methodSpec("Text", "Text()", "func() string", "Returns the most recent token generated by Scan as a string."),
		methodSpec("Bytes", "Bytes()", "func() []byte", "Returns the most recent token generated by Scan as a byte slice."),
		methodSpec("Err", "Err()", "func() error", "Returns the first non-EOF error encountered by the Scanner."),
		methodSpec("Buffer", "Buffer(${1:buf}, ${2:max})", "func(buf []byte, max int)", "Sets the initial buffer and maximum token size."),
		methodSpec("Split", "Split(${1:bufio.ScanWords})", "func(split bufio.SplitFunc)", "Sets the split function for the Scanner."),
	],
	"bufio.Reader": [
		methodSpec("ReadString", "ReadString(${1:'\\n'})", "func(delim byte) (string, error)", "Reads until the first occurrence of delim."),
		methodSpec("ReadBytes", "ReadBytes(${1:'\\n'})", "func(delim byte) ([]byte, error)", "Reads until the first occurrence of delim as bytes."),
		methodSpec("ReadLine", "ReadLine()", "func() (line []byte, isPrefix bool, err error)", "Low-level line-reading primitive."),
		methodSpec("ReadByte", "ReadByte()", "func() (byte, error)", "Reads and returns a single byte."),
		methodSpec("ReadRune", "ReadRune()", "func() (r rune, size int, err error)", "Reads a single UTF-8 encoded Unicode character."),
		methodSpec("Read", "Read(${1:p})", "func(p []byte) (int, error)", "Reads data into p."),
		methodSpec("Peek", "Peek(${1:n})", "func(n int) ([]byte, error)", "Returns the next n bytes without advancing the reader."),
		methodSpec("Buffered", "Buffered()", "func() int", "Returns the number of bytes that can be read from the current buffer."),
	],
	"bufio.Writer": [
		methodSpec("WriteString", "WriteString(${1:s})", "func(s string) (int, error)", "Writes a string into the buffer."),
		methodSpec("WriteByte", "WriteByte(${1:c})", "func(c byte) error", "Writes a single byte into the buffer."),
		methodSpec("WriteRune", "WriteRune(${1:r})", "func(r rune) (int, error)", "Writes a single Unicode code point."),
		methodSpec("Write", "Write(${1:p})", "func(p []byte) (int, error)", "Writes the contents of p into the buffer."),
		methodSpec("Flush", "Flush()", "func() error", "Writes any buffered data to the underlying io.Writer."),
		methodSpec("Buffered", "Buffered()", "func() int", "Returns the number of bytes written into the current buffer."),
		methodSpec("Available", "Available()", "func() int", "Returns how many bytes are unused in the buffer."),
		methodSpec("Reset", "Reset(${1:w})", "func(w io.Writer)", "Discards unflushed data and resets to write to w."),
	],
	"sync.Mutex": [
		methodSpec("Lock", "Lock()", "func()", "Locks m; blocks if already locked."),
		methodSpec("Unlock", "Unlock()", "func()", "Unlocks m."),
		methodSpec("TryLock", "TryLock()", "func() bool", "Tries to lock m and reports whether it succeeded."),
	],
	"sync.RWMutex": [
		methodSpec("Lock", "Lock()", "func()", "Locks rw for writing."),
		methodSpec("Unlock", "Unlock()", "func()", "Unlocks rw for writing."),
		methodSpec("RLock", "RLock()", "func()", "Locks rw for reading."),
		methodSpec("RUnlock", "RUnlock()", "func()", "Undoes a single RLock call."),
		methodSpec("TryLock", "TryLock()", "func() bool", "Tries to lock rw for writing."),
		methodSpec("TryRLock", "TryRLock()", "func() bool", "Tries to lock rw for reading."),
	],
	"sync.WaitGroup": [
		methodSpec("Add", "Add(${1:1})", "func(delta int)", "Adds delta to the WaitGroup counter."),
		methodSpec("Done", "Done()", "func()", "Decrements the WaitGroup counter by one."),
		methodSpec("Wait", "Wait()", "func()", "Blocks until the WaitGroup counter is zero."),
	],
	"sync.Once": [
		methodSpec("Do", "Do(func() {\n\t${1}\n})", "func(f func())", "Calls f if and only if Do is being called for the first time."),
	],
	"sync.Map": [
		methodSpec("Load", "Load(${1:key})", "func(key any) (value any, ok bool)", "Returns the value stored in the map for a key."),
		methodSpec("Store", "Store(${1:key}, ${2:value})", "func(key, value any)", "Sets the value for a key."),
		methodSpec("LoadOrStore", "LoadOrStore(${1:key}, ${2:value})", "func(key, value any) (actual any, loaded bool)", "Returns existing value if present, else stores and returns value."),
		methodSpec("LoadAndDelete", "LoadAndDelete(${1:key})", "func(key any) (value any, loaded bool)", "Deletes the value for a key, returning previous value if any."),
		methodSpec("Delete", "Delete(${1:key})", "func(key any)", "Deletes the value for a key."),
		methodSpec("Range", "Range(func(k, v any) bool {\n\t${1:return true}\n})", "func(f func(key, value any) bool)", "Calls f sequentially for each key and value present in the map."),
	],
	"context.Context": [
		methodSpec("Done", "Done()", "func() <-chan struct{}", "Returns a channel that's closed when work done on behalf of this context should be canceled."),
		methodSpec("Err", "Err()", "func() error", "Returns a non-nil error explaining why Done was closed."),
		methodSpec("Deadline", "Deadline()", "func() (deadline time.Time, ok bool)", "Returns the time when work done on behalf of this context should be canceled."),
		methodSpec("Value", "Value(${1:key})", "func(key any) any", "Returns the value associated with this context for key."),
	],
	"time.Time": [
		methodSpec("Sub", "Sub(${1:u})", "func(u time.Time) time.Duration", "Returns the duration t-u."),
		methodSpec("Add", "Add(${1:d})", "func(d time.Duration) time.Time", "Returns the time t+d."),
		methodSpec("Before", "Before(${1:u})", "func(u time.Time) bool", "Reports whether the time instant t is before u."),
		methodSpec("After", "After(${1:u})", "func(u time.Time) bool", "Reports whether the time instant t is after u."),
		methodSpec("Equal", "Equal(${1:u})", "func(u time.Time) bool", "Reports whether t and u represent the same time instant."),
		methodSpec("Format", "Format(${1:time.RFC3339})", "func(layout string) string", "Returns a textual representation of the time formatted according to layout."),
		methodSpec("Unix", "Unix()", "func() int64", "Returns t as a Unix time, seconds since January 1, 1970 UTC."),
		methodSpec("UnixMilli", "UnixMilli()", "func() int64", "Returns t as a Unix time in milliseconds."),
		methodSpec("UnixNano", "UnixNano()", "func() int64", "Returns t as a Unix time in nanoseconds."),
		methodSpec("IsZero", "IsZero()", "func() bool", "Reports whether t represents the zero time instant."),
	],
	"time.Timer": [
		methodSpec("Stop", "Stop()", "func() bool", "Prevents the Timer from firing."),
		methodSpec("Reset", "Reset(${1:d})", "func(d time.Duration) bool", "Changes the timer to expire after duration d."),
		propSpec("C", "<-chan time.Time", "Channel on which the current time is sent when the timer expires."),
	],
	"time.Ticker": [
		methodSpec("Stop", "Stop()", "func()", "Turns off a ticker."),
		methodSpec("Reset", "Reset(${1:d})", "func(d time.Duration)", "Stops a ticker and resets its period to d."),
		propSpec("C", "<-chan time.Time", "Channel on which the ticks are delivered."),
	],
	"binary.ByteOrder": [
		methodSpec("Uint16", "Uint16(${1:b})", "func(b []byte) uint16", "Decodes a uint16 from b."),
		methodSpec("Uint32", "Uint32(${1:b})", "func(b []byte) uint32", "Decodes a uint32 from b."),
		methodSpec("Uint64", "Uint64(${1:b})", "func(b []byte) uint64", "Decodes a uint64 from b."),
		methodSpec("PutUint16", "PutUint16(${1:b}, ${2:v})", "func(b []byte, v uint16)", "Encodes uint16 v into b."),
		methodSpec("PutUint32", "PutUint32(${1:b}, ${2:v})", "func(b []byte, v uint32)", "Encodes uint32 v into b."),
		methodSpec("PutUint64", "PutUint64(${1:b}, ${2:v})", "func(b []byte, v uint64)", "Encodes uint64 v into b."),
		methodSpec("AppendUint16", "AppendUint16(${1:b}, ${2:v})", "func(b []byte, v uint16) []byte", "Appends uint16 v to b."),
		methodSpec("AppendUint32", "AppendUint32(${1:b}, ${2:v})", "func(b []byte, v uint32) []byte", "Appends uint32 v to b."),
		methodSpec("AppendUint64", "AppendUint64(${1:b}, ${2:v})", "func(b []byte, v uint64) []byte", "Appends uint64 v to b."),
	],
	"json.Encoder": [
		methodSpec("Encode", "Encode(${1:v})", "func(v any) error", "Writes the JSON encoding of v to the stream, followed by a newline."),
		methodSpec("SetIndent", 'SetIndent("", "  ")', "func(prefix, indent string)", "Instructs the encoder to format each subsequent encoded value."),
	],
	"json.Decoder": [
		methodSpec("Decode", "Decode(&${1:v})", "func(v any) error", "Reads the next JSON-encoded value from its input and stores it in v."),
		methodSpec("DisallowUnknownFields", "DisallowUnknownFields()", "func()", "Causes the Decoder to return an error when destination is a struct with unknown fields."),
	],
	"regexp.Regexp": [
		methodSpec("MatchString", "MatchString(${1:s})", "func(s string) bool", "Reports whether string s contains any match."),
		methodSpec("FindString", "FindString(${1:s})", "func(s string) string", "Returns a string holding the text of the leftmost match."),
		methodSpec("FindAllString", "FindAllString(${1:s}, ${2:-1})", "func(s string, n int) []string", "Returns a slice of all successive matches."),
		methodSpec("FindStringSubmatch", "FindStringSubmatch(${1:s})", "func(s string) []string", "Returns text of leftmost match and its subexpression matches."),
		methodSpec("ReplaceAllString", "ReplaceAllString(${1:src}, ${2:repl})", "func(src, repl string) string", "Returns a copy of src replacing matches with repl."),
	],
	error: [
		methodSpec("Error", "Error()", "func() string", "Returns the error message string."),
	],
};

const GO_BUILTINS: MemberSpec[] = [
	fnSpec("make", "make(${1:[]int}, ${2:0})", "func(t Type, size ...IntegerType) Type", "Allocates and initializes a slice, map, or chan."),
	fnSpec("append", "append(${1:slice}, ${2:elem})", "func(slice []Type, elems ...Type) []Type", "Appends elements to the end of a slice."),
	fnSpec("len", "len(${1:v})", "func(v Type) int", "Returns the length of v according to its type."),
	fnSpec("cap", "cap(${1:v})", "func(v Type) int", "Returns the capacity of v according to its type."),
	fnSpec("copy", "copy(${1:dst}, ${2:src})", "func(dst, src []Type) int", "Copies elements from a source slice into a destination slice."),
	fnSpec("delete", "delete(${1:m}, ${2:key})", "func(m map[Type]Type1, key Type)", "Deletes the element with the specified key from the map."),
	fnSpec("close", "close(${1:ch})", "func(c chan<- Type)", "Closes a channel."),
	fnSpec("new", "new(${1:Type})", "func(Type) *Type", "Allocates zeroed storage for Type and returns a pointer to it."),
	fnSpec("clear", "clear(${1:t})", "func(t Type)", "Deletes all elements from a map or zeroes all elements of a slice."),
	fnSpec("min", "min(${1:x}, ${2:y})", "func(x T, y ...T) T", "Returns the smallest value of a fixed number of ordered arguments."),
	fnSpec("max", "max(${1:x}, ${2:y})", "func(x T, y ...T) T", "Returns the largest value of a fixed number of ordered arguments."),
	fnSpec("panic", "panic(${1:v})", "func(v any)", "Stops normal execution of the current goroutine."),
	fnSpec("recover", "recover()", "func() any", "Regains control of a panicking goroutine inside defer."),
	...Object.keys(GO_PACKAGES).map((pkg) => ({
		label: pkg,
		type: "variable" as const,
		detail: `package ${pkg === "json" ? "encoding/json" : pkg === "heap" ? "container/heap" : pkg}`,
		autoImport: `import "${pkg === "json" ? "encoding/json" : pkg === "heap" ? "container/heap" : pkg}"`,
	})),
];

const GO_KEYWORDS = [
	"break", "case", "chan", "const", "continue", "default", "defer", "else", "fallthrough",
	"for", "func", "go", "goto", "if", "import", "interface", "map", "package", "range",
	"return", "select", "struct", "switch", "type", "var",
	"any", "bool", "byte", "comparable", "error", "float32", "float64",
	"int", "int8", "int16", "int32", "int64", "rune", "string",
	"uint", "uint8", "uint16", "uint32", "uint64", "uintptr", "true", "false", "nil", "iota",
];

const GO_SNIPPETS: MemberSpec[] = [
	fnSpec("func", "func ${1:name}(${2}) ${3}{\n\t${4}\n}", "func declaration", "Declare a Go function."),
	fnSpec("forr", "for ${1:i}, ${2:v} := range ${3:items} {\n\t${4}\n}", "for-range loop", "Iterate over a slice, map, string, or channel."),
	fnSpec("iferr", "if err != nil {\n\treturn ${1:err}\n}", "if err != nil", "Check and return an error."),
	fnSpec("struct", "type ${1:Name} struct {\n\t${2}\n}", "struct definition", "Define a named struct type."),
	fnSpec("defer", "defer ${1:fn}()", "defer call", "Schedule a function call to run when the surrounding function returns."),
];

// ============================================================================
// JAVA STANDARD LIBRARY & TYPE CATALOG
// ============================================================================

const JAVA_MAP_METHODS: MemberSpec[] = [
	methodSpec("get", "get(${1:key})", "V get(Object key)", "Returns the value to which the specified key is mapped, or null."),
	methodSpec("put", "put(${1:key}, ${2:value})", "V put(K key, V value)", "Associates the specified value with the specified key."),
	methodSpec("getOrDefault", "getOrDefault(${1:key}, ${2:defaultValue})", "V getOrDefault(Object key, V defaultValue)", "Returns the value for key, or defaultValue if absent."),
	methodSpec("containsKey", "containsKey(${1:key})", "boolean containsKey(Object key)", "Returns true if this map contains a mapping for the specified key."),
	methodSpec("containsValue", "containsValue(${1:value})", "boolean containsValue(Object value)", "Returns true if this map maps one or more keys to the specified value."),
	methodSpec("remove", "remove(${1:key})", "V remove(Object key)", "Removes the mapping for a key from this map if present."),
	methodSpec("size", "size()", "int size()", "Returns the number of key-value mappings in this map."),
	methodSpec("isEmpty", "isEmpty()", "boolean isEmpty()", "Returns true if this map contains no key-value mappings."),
	methodSpec("keySet", "keySet()", "Set<K> keySet()", "Returns a Set view of the keys contained in this map."),
	methodSpec("values", "values()", "Collection<V> values()", "Returns a Collection view of the values contained in this map."),
	methodSpec("entrySet", "entrySet()", "Set<Map.Entry<K, V>> entrySet()", "Returns a Set view of the mappings contained in this map."),
	methodSpec("clear", "clear()", "void clear()", "Removes all of the mappings from this map."),
	methodSpec("putIfAbsent", "putIfAbsent(${1:key}, ${2:value})", "V putIfAbsent(K key, V value)", "Associates key with value only if not already associated."),
	methodSpec("computeIfAbsent", "computeIfAbsent(${1:key}, ${2:k -> new ArrayList<>()})", "V computeIfAbsent(K key, Function<? super K, ? extends V> mappingFunction)", "Computes value using the given mapping function if key is absent."),
	methodSpec("computeIfPresent", "computeIfPresent(${1:key}, (${2:k}, ${3:v}) -> ${4})", "V computeIfPresent(K key, BiFunction remappingFunction)", "Computes a new mapping if the value for key is present and non-null."),
	methodSpec("compute", "compute(${1:key}, (${2:k}, ${3:v}) -> ${4})", "V compute(K key, BiFunction remappingFunction)", "Attempts to compute a mapping for the specified key."),
	methodSpec("merge", "merge(${1:key}, ${2:value}, ${3:Integer::sum})", "V merge(K key, V value, BiFunction remappingFunction)", "Merges value with existing value using remappingFunction."),
	methodSpec("replace", "replace(${1:key}, ${2:value})", "V replace(K key, V value)", "Replaces the entry for the specified key only if currently mapped."),
	methodSpec("forEach", "forEach((${1:k}, ${2:v}) -> {\n    ${3}\n})", "void forEach(BiConsumer<? super K, ? super V> action)", "Performs the given action for each entry in this map."),
];

const JAVA_LINKED_HASH_MAP_EXTRAS: MemberSpec[] = [
	methodSpec("firstEntry", "firstEntry()", "Map.Entry<K, V> firstEntry()", "Returns the first key-value mapping in encounter order, or null."),
	methodSpec("lastEntry", "lastEntry()", "Map.Entry<K, V> lastEntry()", "Returns the last key-value mapping in encounter order, or null."),
	methodSpec("pollFirstEntry", "pollFirstEntry()", "Map.Entry<K, V> pollFirstEntry()", "Removes and returns the first key-value mapping in encounter order, or null."),
	methodSpec("pollLastEntry", "pollLastEntry()", "Map.Entry<K, V> pollLastEntry()", "Removes and returns the last key-value mapping in encounter order, or null."),
	methodSpec("putFirst", "putFirst(${1:key}, ${2:value})", "V putFirst(K k, V v)", "Inserts the given mapping at the first position of the map."),
	methodSpec("putLast", "putLast(${1:key}, ${2:value})", "V putLast(K k, V v)", "Inserts the given mapping at the last position of the map."),
	methodSpec("reversed", "reversed()", "SequencedMap<K, V> reversed()", "Returns a reverse-ordered view of this map."),
];

const JAVA_TREE_MAP_EXTRAS: MemberSpec[] = [
	methodSpec("firstKey", "firstKey()", "K firstKey()", "Returns the first (lowest) key currently in this map."),
	methodSpec("lastKey", "lastKey()", "K lastKey()", "Returns the last (highest) key currently in this map."),
	methodSpec("floorKey", "floorKey(${1:key})", "K floorKey(K key)", "Returns the greatest key <= key, or null."),
	methodSpec("ceilingKey", "ceilingKey(${1:key})", "K ceilingKey(K key)", "Returns the least key >= key, or null."),
	methodSpec("lowerKey", "lowerKey(${1:key})", "K lowerKey(K key)", "Returns the greatest key strictly < key, or null."),
	methodSpec("higherKey", "higherKey(${1:key})", "K higherKey(K key)", "Returns the least key strictly > key, or null."),
	methodSpec("floorEntry", "floorEntry(${1:key})", "Map.Entry<K, V> floorEntry(K key)", "Returns entry for greatest key <= key, or null."),
	methodSpec("ceilingEntry", "ceilingEntry(${1:key})", "Map.Entry<K, V> ceilingEntry(K key)", "Returns entry for least key >= key, or null."),
	methodSpec("pollFirstEntry", "pollFirstEntry()", "Map.Entry<K, V> pollFirstEntry()", "Removes and returns the entry associated with the least key."),
	methodSpec("pollLastEntry", "pollLastEntry()", "Map.Entry<K, V> pollLastEntry()", "Removes and returns the entry associated with the greatest key."),
];

const JAVA_LIST_METHODS: MemberSpec[] = [
	methodSpec("add", "add(${1:element})", "boolean add(E e)", "Appends the specified element to the end of this list."),
	methodSpec("get", "get(${1:index})", "E get(int index)", "Returns the element at the specified position in this list."),
	methodSpec("set", "set(${1:index}, ${2:element})", "E set(int index, E element)", "Replaces the element at the specified position in this list."),
	methodSpec("remove", "remove(${1:index})", "E remove(int index)", "Removes the element at the specified position or first matching object."),
	methodSpec("size", "size()", "int size()", "Returns the number of elements in this list."),
	methodSpec("isEmpty", "isEmpty()", "boolean isEmpty()", "Returns true if this list contains no elements."),
	methodSpec("contains", "contains(${1:o})", "boolean contains(Object o)", "Returns true if this list contains the specified element."),
	methodSpec("indexOf", "indexOf(${1:o})", "int indexOf(Object o)", "Returns the index of the first occurrence of o, or -1."),
	methodSpec("lastIndexOf", "lastIndexOf(${1:o})", "int lastIndexOf(Object o)", "Returns the index of the last occurrence of o, or -1."),
	methodSpec("clear", "clear()", "void clear()", "Removes all of the elements from this list."),
	methodSpec("sort", "sort(${1:Comparator.naturalOrder()})", "void sort(Comparator<? super E> c)", "Sorts this list according to the order induced by the comparator."),
	methodSpec("subList", "subList(${1:fromIndex}, ${2:toIndex})", "List<E> subList(int fromIndex, int toIndex)", "Returns a view of the portion of this list between fromIndex and toIndex."),
	methodSpec("addAll", "addAll(${1:collection})", "boolean addAll(Collection<? extends E> c)", "Appends all elements in the specified collection."),
	methodSpec("toArray", "toArray()", "Object[] toArray()", "Returns an array containing all of the elements in this list."),
	methodSpec("stream", "stream()", "Stream<E> stream()", "Returns a sequential Stream with this collection as its source."),
	methodSpec("forEach", "forEach(${1:item} -> ${2})", "void forEach(Consumer<? super E> action)", "Performs the given action for each element."),
];

const JAVA_SET_METHODS: MemberSpec[] = [
	methodSpec("add", "add(${1:element})", "boolean add(E e)", "Adds the specified element to this set if not already present."),
	methodSpec("remove", "remove(${1:o})", "boolean remove(Object o)", "Removes the specified element from this set if present."),
	methodSpec("contains", "contains(${1:o})", "boolean contains(Object o)", "Returns true if this set contains the specified element."),
	methodSpec("size", "size()", "int size()", "Returns the number of elements in this set."),
	methodSpec("isEmpty", "isEmpty()", "boolean isEmpty()", "Returns true if this set contains no elements."),
	methodSpec("clear", "clear()", "void clear()", "Removes all of the elements from this set."),
	methodSpec("addAll", "addAll(${1:collection})", "boolean addAll(Collection<? extends E> c)", "Adds all elements in c to this set."),
	methodSpec("removeAll", "removeAll(${1:collection})", "boolean removeAll(Collection<?> c)", "Removes from this set all elements contained in c."),
	methodSpec("retainAll", "retainAll(${1:collection})", "boolean retainAll(Collection<?> c)", "Retains only the elements in this set that are contained in c."),
	methodSpec("stream", "stream()", "Stream<E> stream()", "Returns a sequential Stream with this set as its source."),
	methodSpec("forEach", "forEach(${1:item} -> ${2})", "void forEach(Consumer<? super E> action)", "Performs the given action for each element."),
];

const JAVA_DEQUE_METHODS: MemberSpec[] = [
	methodSpec("offer", "offer(${1:e})", "boolean offer(E e)", "Inserts the specified element at the tail of this deque."),
	methodSpec("offerFirst", "offerFirst(${1:e})", "boolean offerFirst(E e)", "Inserts the specified element at the front of this deque."),
	methodSpec("offerLast", "offerLast(${1:e})", "boolean offerLast(E e)", "Inserts the specified element at the end of this deque."),
	methodSpec("poll", "poll()", "E poll()", "Retrieves and removes the head of this deque, or returns null."),
	methodSpec("pollFirst", "pollFirst()", "E pollFirst()", "Retrieves and removes the first element, or returns null."),
	methodSpec("pollLast", "pollLast()", "E pollLast()", "Retrieves and removes the last element, or returns null."),
	methodSpec("peek", "peek()", "E peek()", "Retrieves, but does not remove, the head of this deque, or returns null."),
	methodSpec("peekFirst", "peekFirst()", "E peekFirst()", "Retrieves, but does not remove, the first element, or returns null."),
	methodSpec("peekLast", "peekLast()", "E peekLast()", "Retrieves, but does not remove, the last element, or returns null."),
	methodSpec("push", "push(${1:e})", "void push(E e)", "Pushes an element onto the stack represented by this deque."),
	methodSpec("pop", "pop()", "E pop()", "Pops an element from the stack represented by this deque."),
	methodSpec("add", "add(${1:e})", "boolean add(E e)", "Inserts the specified element at the tail."),
	methodSpec("addFirst", "addFirst(${1:e})", "void addFirst(E e)", "Inserts the specified element at the front."),
	methodSpec("addLast", "addLast(${1:e})", "void addLast(E e)", "Inserts the specified element at the end."),
	methodSpec("removeFirst", "removeFirst()", "E removeFirst()", "Retrieves and removes the first element."),
	methodSpec("removeLast", "removeLast()", "E removeLast()", "Retrieves and removes the last element."),
	methodSpec("size", "size()", "int size()", "Returns the number of elements in this deque."),
	methodSpec("isEmpty", "isEmpty()", "boolean isEmpty()", "Returns true if this deque contains no elements."),
	methodSpec("clear", "clear()", "void clear()", "Removes all elements from this deque."),
	methodSpec("contains", "contains(${1:o})", "boolean contains(Object o)", "Returns true if this deque contains the specified element."),
];

const JAVA_STATIC_MEMBERS: Record<string, MemberSpec[]> = {
	System: [
		propSpec("out", "PrintStream", "Standard output stream."),
		propSpec("err", "PrintStream", "Standard error output stream."),
		propSpec("in", "InputStream", "Standard input stream."),
		methodSpec("nanoTime", "nanoTime()", "long nanoTime()", "Returns the current value of the high-resolution time source, in nanoseconds."),
		methodSpec("currentTimeMillis", "currentTimeMillis()", "long currentTimeMillis()", "Returns the current time in milliseconds."),
		methodSpec("arraycopy", "arraycopy(${1:src}, ${2:0}, ${3:dest}, ${4:0}, ${5:length})", "void arraycopy(Object src, int srcPos, Object dest, int destPos, int length)", "Copies an array from the specified source array."),
		methodSpec("exit", "exit(${1:0})", "void exit(int status)", "Terminates the currently running Java Virtual Machine."),
	],
	"System.out": [
		methodSpec("println", "println(${1})", "void println(Object x)", "Prints a value and then terminates the line."),
		methodSpec("print", "print(${1})", "void print(Object x)", "Prints a value without a trailing newline."),
		methodSpec("printf", 'printf("${1:%s}%n", ${2})', "PrintStream printf(String format, Object... args)", "Writes a formatted string to this output stream."),
		methodSpec("flush", "flush()", "void flush()", "Flushes the stream."),
	],
	"System.err": [
		methodSpec("println", "println(${1})", "void println(Object x)", "Prints a value to stderr and terminates the line."),
		methodSpec("print", "print(${1})", "void print(Object x)", "Prints a value to stderr."),
		methodSpec("printf", 'printf("${1:%s}%n", ${2})', "PrintStream printf(String format, Object... args)", "Writes a formatted string to stderr."),
	],
	String: [
		methodSpec("valueOf", "valueOf(${1:x})", "static String valueOf(Object obj)", "Returns the string representation of the argument."),
		methodSpec("format", 'format("${1:%s}", ${2})', "static String format(String format, Object... args)", "Returns a formatted string using the specified format string and arguments."),
		methodSpec("join", 'join("${1:, }", ${2:elements})', "static String join(CharSequence delimiter, Iterable<? extends CharSequence> elements)", "Returns a new String composed of copies of elements joined with delimiter."),
		methodSpec("copyValueOf", "copyValueOf(${1:data})", "static String copyValueOf(char[] data)", "Equivalent to valueOf(char[])."),
	],
	Arrays: [
		methodSpec("sort", "sort(${1:a})", "static void sort(T[] a)", "Sorts the specified array into ascending order."),
		methodSpec("parallelSort", "parallelSort(${1:a})", "static void parallelSort(T[] a)", "Sorts the specified array in parallel."),
		methodSpec("binarySearch", "binarySearch(${1:a}, ${2:key})", "static int binarySearch(T[] a, T key)", "Searches the specified sorted array for the specified value."),
		methodSpec("copyOf", "copyOf(${1:original}, ${2:newLength})", "static T[] copyOf(T[] original, int newLength)", "Copies the specified array, truncating or padding as needed."),
		methodSpec("copyOfRange", "copyOfRange(${1:original}, ${2:from}, ${3:to})", "static T[] copyOfRange(T[] original, int from, int to)", "Copies the specified range of the array into a new array."),
		methodSpec("fill", "fill(${1:a}, ${2:val})", "static void fill(T[] a, T val)", "Assigns the specified value to each element of the array."),
		methodSpec("equals", "equals(${1:a}, ${2:b})", "static boolean equals(T[] a, T[] b)", "Returns true if the two specified arrays are equal."),
		methodSpec("deepEquals", "deepEquals(${1:a1}, ${2:a2})", "static boolean deepEquals(Object[] a1, Object[] a2)", "Returns true if the two specified arrays are deeply equal."),
		methodSpec("toString", "toString(${1:a})", "static String toString(T[] a)", "Returns a string representation of the contents of the array."),
		methodSpec("deepToString", "deepToString(${1:a})", "static String deepToString(Object[] a)", "Returns a string representation of the deep contents of the array."),
		methodSpec("asList", "asList(${1:a})", "static <T> List<T> asList(T... a)", "Returns a fixed-size list backed by the specified array."),
		methodSpec("stream", "stream(${1:array})", "static <T> Stream<T> stream(T[] array)", "Returns a sequential Stream with the specified array as its source."),
	],
	Collections: [
		methodSpec("sort", "sort(${1:list})", "static <T extends Comparable<? super T>> void sort(List<T> list)", "Sorts the specified list into ascending order."),
		methodSpec("reverse", "reverse(${1:list})", "static void reverse(List<?> list)", "Reverses the order of the elements in the specified list."),
		methodSpec("reverseOrder", "reverseOrder()", "static <T> Comparator<T> reverseOrder()", "Returns a comparator that imposes the reverse of natural ordering."),
		methodSpec("binarySearch", "binarySearch(${1:list}, ${2:key})", "static <T> int binarySearch(List<? extends Comparable<? super T>> list, T key)", "Searches the specified sorted list for the specified object."),
		methodSpec("max", "max(${1:coll})", "static <T extends Comparable<? super T>> T max(Collection<? extends T> coll)", "Returns the maximum element of the given collection."),
		methodSpec("min", "min(${1:coll})", "static <T extends Comparable<? super T>> T min(Collection<? extends T> coll)", "Returns the minimum element of the given collection."),
		methodSpec("frequency", "frequency(${1:c}, ${2:o})", "static int frequency(Collection<?> c, Object o)", "Returns the number of elements in c equal to o."),
		methodSpec("swap", "swap(${1:list}, ${2:i}, ${3:j})", "static void swap(List<?> list, int i, int j)", "Swaps the elements at the specified positions in the list."),
		methodSpec("fill", "fill(${1:list}, ${2:obj})", "static <T> void fill(List<? super T> list, T obj)", "Replaces all elements of the specified list with obj."),
		methodSpec("shuffle", "shuffle(${1:list})", "static void shuffle(List<?> list)", "Randomly permutes the specified list."),
		methodSpec("emptyList", "emptyList()", "static <T> List<T> emptyList()", "Returns an empty immutable list."),
		methodSpec("emptyMap", "emptyMap()", "static <K, V> Map<K, V> emptyMap()", "Returns an empty immutable map."),
		methodSpec("emptySet", "emptySet()", "static <T> Set<T> emptySet()", "Returns an empty immutable set."),
	],
	Math: [
		methodSpec("max", "max(${1:a}, ${2:b})", "static int max(int a, int b)", "Returns the greater of two values."),
		methodSpec("min", "min(${1:a}, ${2:b})", "static int min(int a, int b)", "Returns the smaller of two values."),
		methodSpec("abs", "abs(${1:a})", "static int abs(int a)", "Returns the absolute value of an argument."),
		methodSpec("pow", "pow(${1:a}, ${2:b})", "static double pow(double a, double b)", "Returns the value of the first argument raised to the power of the second."),
		methodSpec("sqrt", "sqrt(${1:a})", "static double sqrt(double a)", "Returns the positive square root of a double value."),
		methodSpec("floor", "floor(${1:a})", "static double floor(double a)", "Returns the largest integer value <= argument."),
		methodSpec("ceil", "ceil(${1:a})", "static double ceil(double a)", "Returns the smallest integer value >= argument."),
		methodSpec("round", "round(${1:a})", "static long round(double a)", "Returns the closest long to the argument."),
		methodSpec("log", "log(${1:a})", "static double log(double a)", "Returns the natural logarithm (base e) of a double value."),
		methodSpec("log10", "log10(${1:a})", "static double log10(double a)", "Returns the base 10 logarithm of a double value."),
		methodSpec("floorDiv", "floorDiv(${1:x}, ${2:y})", "static int floorDiv(int x, int y)", "Returns the largest int value <= the algebraic quotient."),
		methodSpec("floorMod", "floorMod(${1:x}, ${2:y})", "static int floorMod(int x, int y)", "Returns the floor modulus of the int arguments."),
		propSpec("PI", "double", "The double value closer than any other to pi.", "constant"),
		propSpec("E", "double", "The double value closer than any other to e.", "constant"),
	],
	Integer: [
		methodSpec("parseInt", "parseInt(${1:s})", "static int parseInt(String s)", "Parses the string argument as a signed decimal integer."),
		methodSpec("valueOf", "valueOf(${1:s})", "static Integer valueOf(String s)", "Returns an Integer object holding the value of the specified String."),
		methodSpec("toString", "toString(${1:i})", "static String toString(int i)", "Returns a String object representing the specified integer."),
		methodSpec("compare", "compare(${1:x}, ${2:y})", "static int compare(int x, int y)", "Compares two int values numerically."),
		methodSpec("toBinaryString", "toBinaryString(${1:i})", "static String toBinaryString(int i)", "Returns a string representation of i as an unsigned base-2 integer."),
		methodSpec("toHexString", "toHexString(${1:i})", "static String toHexString(int i)", "Returns a string representation of i as an unsigned base-16 integer."),
		methodSpec("bitCount", "bitCount(${1:i})", "static int bitCount(int i)", "Returns the number of one-bits in the two's complement binary representation."),
		propSpec("MAX_VALUE", "int (2147483647)", "Maximum value an int can have (2^31 - 1).", "constant"),
		propSpec("MIN_VALUE", "int (-2147483648)", "Minimum value an int can have (-2^31).", "constant"),
	],
	Long: [
		methodSpec("parseLong", "parseLong(${1:s})", "static long parseLong(String s)", "Parses the string argument as a signed decimal long."),
		methodSpec("valueOf", "valueOf(${1:s})", "static Long valueOf(String s)", "Returns a Long object holding the value of the specified String."),
		methodSpec("compare", "compare(${1:x}, ${2:y})", "static int compare(long x, long y)", "Compares two long values numerically."),
		propSpec("MAX_VALUE", "long", "Maximum value a long can have (2^63 - 1).", "constant"),
		propSpec("MIN_VALUE", "long", "Minimum value a long can have (-2^63).", "constant"),
	],
	Character: [
		methodSpec("isDigit", "isDigit(${1:ch})", "static boolean isDigit(char ch)", "Determines if the specified character is a digit."),
		methodSpec("isLetter", "isLetter(${1:ch})", "static boolean isLetter(char ch)", "Determines if the specified character is a letter."),
		methodSpec("isLetterOrDigit", "isLetterOrDigit(${1:ch})", "static boolean isLetterOrDigit(char ch)", "Determines if the specified character is a letter or digit."),
		methodSpec("isWhitespace", "isWhitespace(${1:ch})", "static boolean isWhitespace(char ch)", "Determines if the specified character is white space."),
		methodSpec("toLowerCase", "toLowerCase(${1:ch})", "static char toLowerCase(char ch)", "Converts the character argument to lowercase."),
		methodSpec("toUpperCase", "toUpperCase(${1:ch})", "static char toUpperCase(char ch)", "Converts the character argument to uppercase."),
	],
	Objects: [
		methodSpec("equals", "equals(${1:a}, ${2:b})", "static boolean equals(Object a, Object b)", "Null-safe equality check."),
		methodSpec("hash", "hash(${1:values})", "static int hash(Object... values)", "Generates a hash code for a sequence of input values."),
		methodSpec("requireNonNull", "requireNonNull(${1:obj})", "static <T> T requireNonNull(T obj)", "Checks that the specified object reference is not null."),
	],
	Comparator: [
		methodSpec("comparing", "comparing(${1:keyExtractor})", "static <T, U extends Comparable<? super U>> Comparator<T> comparing(Function<T, U> keyExtractor)", "Accepts a key extractor and returns a Comparator."),
		methodSpec("comparingInt", "comparingInt(${1:keyExtractor})", "static <T> Comparator<T> comparingInt(ToIntFunction<? super T> keyExtractor)", "Accepts an int key extractor and returns a Comparator."),
		methodSpec("naturalOrder", "naturalOrder()", "static <T extends Comparable<? super T>> Comparator<T> naturalOrder()", "Returns a comparator that compares Comparable objects in natural order."),
		methodSpec("reverseOrder", "reverseOrder()", "static <T extends Comparable<? super T>> Comparator<T> reverseOrder()", "Returns a comparator that imposes the reverse of natural ordering."),
	],
	List: [
		methodSpec("of", "of(${1})", "static <E> List<E> of(E... elements)", "Returns an unmodifiable list containing the given elements."),
		methodSpec("copyOf", "copyOf(${1:coll})", "static <E> List<E> copyOf(Collection<? extends E> coll)", "Returns an unmodifiable List containing the elements of the given Collection."),
	],
	Map: [
		methodSpec("of", "of(${1:k1}, ${2:v1})", "static <K, V> Map<K, V> of(K k1, V v1, ...)", "Returns an unmodifiable map containing the given mappings."),
		methodSpec("entry", "entry(${1:k}, ${2:v})", "static <K, V> Map.Entry<K, V> entry(K k, V v)", "Returns an unmodifiable Map.Entry containing the given key and value."),
	],
	Set: [
		methodSpec("of", "of(${1})", "static <E> Set<E> of(E... elements)", "Returns an unmodifiable set containing the given elements."),
	],
};

const JAVA_INSTANCE_METHODS: Record<string, MemberSpec[]> = {
	LinkedHashMap: [...JAVA_MAP_METHODS, ...JAVA_LINKED_HASH_MAP_EXTRAS],
	HashMap: JAVA_MAP_METHODS,
	Map: JAVA_MAP_METHODS,
	SequencedMap: [...JAVA_MAP_METHODS, ...JAVA_LINKED_HASH_MAP_EXTRAS],
	TreeMap: [...JAVA_MAP_METHODS, ...JAVA_TREE_MAP_EXTRAS],
	Scanner: [
		methodSpec("next", "next()", "String next()", "Finds and returns the next complete token from this scanner."),
		methodSpec("nextInt", "nextInt()", "int nextInt()", "Scans the next token of the input as an int."),
		methodSpec("nextLong", "nextLong()", "long nextLong()", "Scans the next token of the input as a long."),
		methodSpec("nextDouble", "nextDouble()", "double nextDouble()", "Scans the next token of the input as a double."),
		methodSpec("nextLine", "nextLine()", "String nextLine()", "Advances this scanner past the current line and returns the skipped input."),
		methodSpec("nextBoolean", "nextBoolean()", "boolean nextBoolean()", "Scans the next token of the input into a boolean value."),
		methodSpec("hasNext", "hasNext()", "boolean hasNext()", "Returns true if this scanner has another token in its input."),
		methodSpec("hasNextInt", "hasNextInt()", "boolean hasNextInt()", "Returns true if the next token in this scanner's input can be interpreted as an int."),
		methodSpec("hasNextLong", "hasNextLong()", "boolean hasNextLong()", "Returns true if the next token can be interpreted as a long."),
		methodSpec("hasNextDouble", "hasNextDouble()", "boolean hasNextDouble()", "Returns true if the next token can be interpreted as a double."),
		methodSpec("hasNextLine", "hasNextLine()", "boolean hasNextLine()", "Returns true if there is another line in the input of this scanner."),
		methodSpec("useDelimiter", 'useDelimiter("${1:\\\\s+}")', "Scanner useDelimiter(String pattern)", "Sets this scanner's delimiting pattern."),
		methodSpec("close", "close()", "void close()", "Closes this scanner."),
	],
	String: [
		methodSpec("length", "length()", "int length()", "Returns the length of this string."),
		methodSpec("charAt", "charAt(${1:index})", "char charAt(int index)", "Returns the char value at the specified index."),
		methodSpec("substring", "substring(${1:beginIndex}, ${2:endIndex})", "String substring(int beginIndex, int endIndex)", "Returns a string that is a substring of this string."),
		methodSpec("split", 'split("${1: }")', "String[] split(String regex)", "Splits this string around matches of the given regular expression."),
		methodSpec("equals", "equals(${1:anObject})", "boolean equals(Object anObject)", "Compares this string to the specified object."),
		methodSpec("equalsIgnoreCase", "equalsIgnoreCase(${1:anotherString})", "boolean equalsIgnoreCase(String anotherString)", "Compares this String to another String, ignoring case."),
		methodSpec("compareTo", "compareTo(${1:anotherString})", "int compareTo(String anotherString)", "Compares two strings lexicographically."),
		methodSpec("trim", "trim()", "String trim()", "Returns a string whose value is this string, with leading and trailing whitespace removed."),
		methodSpec("strip", "strip()", "String strip()", "Returns a string with all leading and trailing Unicode whitespace removed."),
		methodSpec("indexOf", "indexOf(${1:str})", "int indexOf(String str)", "Returns the index within this string of the first occurrence of str, or -1."),
		methodSpec("lastIndexOf", "lastIndexOf(${1:str})", "int lastIndexOf(String str)", "Returns the index of the last occurrence of str, or -1."),
		methodSpec("contains", "contains(${1:s})", "boolean contains(CharSequence s)", "Returns true if and only if this string contains the specified sequence."),
		methodSpec("startsWith", "startsWith(${1:prefix})", "boolean startsWith(String prefix)", "Tests if this string starts with the specified prefix."),
		methodSpec("endsWith", "endsWith(${1:suffix})", "boolean endsWith(String suffix)", "Tests if this string ends with the specified suffix."),
		methodSpec("replace", "replace(${1:target}, ${2:replacement})", "String replace(CharSequence target, CharSequence replacement)", "Replaces each substring matching target with replacement."),
		methodSpec("replaceAll", "replaceAll(${1:regex}, ${2:replacement})", "String replaceAll(String regex, String replacement)", "Replaces each substring matching regex with replacement."),
		methodSpec("toLowerCase", "toLowerCase()", "String toLowerCase()", "Converts all characters in this String to lower case."),
		methodSpec("toUpperCase", "toUpperCase()", "String toUpperCase()", "Converts all characters in this String to upper case."),
		methodSpec("toCharArray", "toCharArray()", "char[] toCharArray()", "Converts this string to a new character array."),
		methodSpec("isEmpty", "isEmpty()", "boolean isEmpty()", "Returns true if, and only if, length() is 0."),
		methodSpec("isBlank", "isBlank()", "boolean isBlank()", "Returns true if the string is empty or contains only white space."),
		methodSpec("repeat", "repeat(${1:count})", "String repeat(int count)", "Returns a string whose value is the concatenation of this string repeated count times."),
	],
	StringBuilder: [
		methodSpec("append", "append(${1:str})", "StringBuilder append(Object obj)", "Appends the string representation of the argument to this sequence."),
		methodSpec("insert", "insert(${1:offset}, ${2:str})", "StringBuilder insert(int offset, Object obj)", "Inserts the string representation at the specified offset."),
		methodSpec("delete", "delete(${1:start}, ${2:end})", "StringBuilder delete(int start, int end)", "Removes the characters in a substring of this sequence."),
		methodSpec("deleteCharAt", "deleteCharAt(${1:index})", "StringBuilder deleteCharAt(int index)", "Removes the char at the specified position in this sequence."),
		methodSpec("reverse", "reverse()", "StringBuilder reverse()", "Reverses the sequence of characters in place."),
		methodSpec("charAt", "charAt(${1:index})", "char charAt(int index)", "Returns the char value at the specified index."),
		methodSpec("setCharAt", "setCharAt(${1:index}, ${2:ch})", "void setCharAt(int index, char ch)", "Sets the character at the specified index to ch."),
		methodSpec("length", "length()", "int length()", "Returns the length (character count)."),
		methodSpec("isEmpty", "isEmpty()", "boolean isEmpty()", "Returns true if length() is 0."),
		methodSpec("substring", "substring(${1:start}, ${2:end})", "String substring(int start, int end)", "Returns a new String containing a subsequence of characters."),
		methodSpec("toString", "toString()", "String toString()", "Returns a string representing the data in this sequence."),
		methodSpec("setLength", "setLength(${1:newLength})", "void setLength(int newLength)", "Sets the length of the character sequence."),
	],
	List: JAVA_LIST_METHODS,
	ArrayList: JAVA_LIST_METHODS,
	LinkedList: [...JAVA_LIST_METHODS, ...JAVA_DEQUE_METHODS.filter((m) => !JAVA_LIST_METHODS.some((l) => l.label === m.label))],
	ArrayDeque: JAVA_DEQUE_METHODS,
	Deque: JAVA_DEQUE_METHODS,
	Queue: JAVA_DEQUE_METHODS,
	HashSet: JAVA_SET_METHODS,
	LinkedHashSet: JAVA_SET_METHODS,
	Set: JAVA_SET_METHODS,
	TreeSet: [
		...JAVA_SET_METHODS,
		methodSpec("first", "first()", "E first()", "Returns the first (lowest) element currently in this set."),
		methodSpec("last", "last()", "E last()", "Returns the last (highest) element currently in this set."),
		methodSpec("floor", "floor(${1:e})", "E floor(E e)", "Returns the greatest element <= e, or null."),
		methodSpec("ceiling", "ceiling(${1:e})", "E ceiling(E e)", "Returns the least element >= e, or null."),
		methodSpec("lower", "lower(${1:e})", "E lower(E e)", "Returns the greatest element strictly < e, or null."),
		methodSpec("higher", "higher(${1:e})", "E higher(E e)", "Returns the least element strictly > e, or null."),
		methodSpec("pollFirst", "pollFirst()", "E pollFirst()", "Retrieves and removes the first (lowest) element, or returns null."),
		methodSpec("pollLast", "pollLast()", "E pollLast()", "Retrieves and removes the last (highest) element, or returns null."),
	],
	PriorityQueue: [
		methodSpec("offer", "offer(${1:e})", "boolean offer(E e)", "Inserts the specified element into this priority queue."),
		methodSpec("add", "add(${1:e})", "boolean add(E e)", "Inserts the specified element into this priority queue."),
		methodSpec("poll", "poll()", "E poll()", "Retrieves and removes the head of this queue, or returns null."),
		methodSpec("peek", "peek()", "E peek()", "Retrieves, but does not remove, the head of this queue, or returns null."),
		methodSpec("remove", "remove(${1:o})", "boolean remove(Object o)", "Removes a single instance of the specified element from this queue."),
		methodSpec("size", "size()", "int size()", "Returns the number of elements in this priority queue."),
		methodSpec("isEmpty", "isEmpty()", "boolean isEmpty()", "Returns true if this priority queue contains no elements."),
		methodSpec("clear", "clear()", "void clear()", "Removes all of the elements from this priority queue."),
		methodSpec("contains", "contains(${1:o})", "boolean contains(Object o)", "Returns true if this queue contains the specified element."),
	],
	BufferedReader: [
		methodSpec("readLine", "readLine()", "String readLine() throws IOException", "Reads a line of text."),
		methodSpec("read", "read()", "int read() throws IOException", "Reads a single character."),
		methodSpec("ready", "ready()", "boolean ready() throws IOException", "Tells whether this stream is ready to be read."),
		methodSpec("close", "close()", "void close() throws IOException", "Closes the stream."),
	],
	StringTokenizer: [
		methodSpec("nextToken", "nextToken()", "String nextToken()", "Returns the next token from this string tokenizer."),
		methodSpec("hasMoreTokens", "hasMoreTokens()", "boolean hasMoreTokens()", "Tests if there are more tokens available."),
		methodSpec("countTokens", "countTokens()", "int countTokens()", "Calculates the number of times nextToken can be called."),
	],
	PrintWriter: [
		methodSpec("println", "println(${1})", "void println(Object x)", "Prints an Object and terminates the line."),
		methodSpec("print", "print(${1})", "void print(Object x)", "Prints an Object."),
		methodSpec("printf", 'printf("${1:%s}%n", ${2})', "PrintWriter printf(String format, Object... args)", "Writes a formatted string."),
		methodSpec("flush", "flush()", "void flush()", "Flushes the stream."),
		methodSpec("close", "close()", "void close()", "Closes the stream."),
	],
	Optional: [
		methodSpec("isPresent", "isPresent()", "boolean isPresent()", "If a value is present, returns true."),
		methodSpec("isEmpty", "isEmpty()", "boolean isEmpty()", "If a value is not present, returns true."),
		methodSpec("get", "get()", "T get()", "If a value is present, returns the value."),
		methodSpec("orElse", "orElse(${1:other})", "T orElse(T other)", "Returns the value if present, otherwise returns other."),
		methodSpec("orElseGet", "orElseGet(() -> ${1})", "T orElseGet(Supplier<? extends T> supplier)", "Returns value if present, otherwise invokes supplier."),
		methodSpec("orElseThrow", "orElseThrow()", "T orElseThrow()", "Returns value if present, otherwise throws NoSuchElementException."),
		methodSpec("map", "map(${1:x} -> ${2})", "Optional<U> map(Function<? super T, ? extends U> mapper)", "Transforms the value if present."),
	],
	Stream: [
		methodSpec("map", "map(${1:x} -> ${2})", "Stream<R> map(Function<? super T, ? extends R> mapper)", "Returns a stream consisting of the results of applying mapper."),
		methodSpec("filter", "filter(${1:x} -> ${2})", "Stream<T> filter(Predicate<? super T> predicate)", "Returns a stream consisting of elements matching predicate."),
		methodSpec("flatMap", "flatMap(${1:x} -> ${2})", "Stream<R> flatMap(Function mapper)", "Flattens mapped streams into a single stream."),
		methodSpec("sorted", "sorted()", "Stream<T> sorted()", "Returns a stream sorted according to natural order."),
		methodSpec("distinct", "distinct()", "Stream<T> distinct()", "Returns a stream consisting of the distinct elements."),
		methodSpec("limit", "limit(${1:maxSize})", "Stream<T> limit(long maxSize)", "Truncates the stream to be no longer than maxSize."),
		methodSpec("reduce", "reduce(${1:identity}, (${2:a}, ${3:b}) -> ${4})", "T reduce(T identity, BinaryOperator<T> accumulator)", "Performs a reduction on the elements of this stream."),
		methodSpec("collect", "collect(${1:Collectors.toList()})", "R collect(Collector collector)", "Performs a mutable reduction operation on the elements."),
		methodSpec("toList", "toList()", "List<T> toList()", "Accumulates the elements into an unmodifiable List."),
		methodSpec("forEach", "forEach(${1:x} -> ${2})", "void forEach(Consumer<? super T> action)", "Performs an action for each element of this stream."),
		methodSpec("count", "count()", "long count()", "Returns the count of elements in this stream."),
		methodSpec("anyMatch", "anyMatch(${1:x} -> ${2})", "boolean anyMatch(Predicate predicate)", "Returns whether any elements match the predicate."),
		methodSpec("allMatch", "allMatch(${1:x} -> ${2})", "boolean allMatch(Predicate predicate)", "Returns whether all elements match the predicate."),
		methodSpec("findFirst", "findFirst()", "Optional<T> findFirst()", "Returns an Optional describing the first element."),
	],
	"Map.Entry": [
		methodSpec("getKey", "getKey()", "K getKey()", "Returns the key corresponding to this entry."),
		methodSpec("getValue", "getValue()", "V getValue()", "Returns the value corresponding to this entry."),
		methodSpec("setValue", "setValue(${1:value})", "V setValue(V value)", "Replaces the value corresponding to this entry."),
	],
	Array: [
		propSpec("length", "final int", "Number of elements in this array."),
	],
};

const JAVA_STDLIB_TYPES: MemberSpec[] = [
	typeSpec("String", "java.lang.String", "Immutable character sequence."),
	typeSpec("StringBuilder", "java.lang.StringBuilder", "Mutable sequence of characters."),
	typeSpec("System", "java.lang.System", "Standard I/O streams and system utilities."),
	typeSpec("Math", "java.lang.Math", "Numeric operations."),
	typeSpec("Integer", "java.lang.Integer", "Wrapper class for primitive int."),
	typeSpec("Long", "java.lang.Long", "Wrapper class for primitive long."),
	typeSpec("Double", "java.lang.Double", "Wrapper class for primitive double."),
	typeSpec("Character", "java.lang.Character", "Wrapper class for primitive char."),
	typeSpec("Boolean", "java.lang.Boolean", "Wrapper class for primitive boolean."),
	typeSpec("List", "java.util.List<E>", "Ordered collection interface.", "import java.util.List;"),
	typeSpec("ArrayList", "java.util.ArrayList<E>", "Resizable-array implementation of List.", "import java.util.ArrayList;"),
	typeSpec("LinkedList", "java.util.LinkedList<E>", "Doubly-linked list implementation of List and Deque.", "import java.util.LinkedList;"),
	typeSpec("Map", "java.util.Map<K, V>", "Key-value mapping interface.", "import java.util.Map;"),
	typeSpec("HashMap", "java.util.HashMap<K, V>", "Hash table based implementation of Map.", "import java.util.HashMap;"),
	typeSpec("LinkedHashMap", "java.util.LinkedHashMap<K, V>", "Hash table and linked list implementation of Map with predictable iteration order.", "import java.util.LinkedHashMap;"),
	typeSpec("TreeMap", "java.util.TreeMap<K, V>", "Red-Black tree based NavigableMap implementation.", "import java.util.TreeMap;"),
	typeSpec("Set", "java.util.Set<E>", "Collection containing no duplicate elements.", "import java.util.Set;"),
	typeSpec("HashSet", "java.util.HashSet<E>", "Hash table backed Set implementation.", "import java.util.HashSet;"),
	typeSpec("TreeSet", "java.util.TreeSet<E>", "NavigableSet implementation based on TreeMap.", "import java.util.TreeSet;"),
	typeSpec("ArrayDeque", "java.util.ArrayDeque<E>", "Resizable-array implementation of Deque.", "import java.util.ArrayDeque;"),
	typeSpec("Deque", "java.util.Deque<E>", "Linear collection supporting insertion/removal at both ends.", "import java.util.Deque;"),
	typeSpec("Queue", "java.util.Queue<E>", "Collection designed for holding elements prior to processing.", "import java.util.Queue;"),
	typeSpec("PriorityQueue", "java.util.PriorityQueue<E>", "Unbounded priority queue based on a priority heap.", "import java.util.PriorityQueue;"),
	typeSpec("Scanner", "java.util.Scanner", "Simple text scanner for primitive types and strings.", "import java.util.Scanner;"),
	typeSpec("Arrays", "java.util.Arrays", "Static methods for manipulating arrays.", "import java.util.Arrays;"),
	typeSpec("Collections", "java.util.Collections", "Static methods operating on or returning collections.", "import java.util.Collections;"),
	typeSpec("Comparator", "java.util.Comparator<T>", "Comparison function imposing a total ordering.", "import java.util.Comparator;"),
	typeSpec("Objects", "java.util.Objects", "Null-safe utility methods for objects.", "import java.util.Objects;"),
	typeSpec("Optional", "java.util.Optional<T>", "Container object which may or may not contain a non-null value.", "import java.util.Optional;"),
	typeSpec("BufferedReader", "java.io.BufferedReader", "Reads text from a character-input stream with buffering.", "import java.io.BufferedReader;"),
	typeSpec("InputStreamReader", "java.io.InputStreamReader", "Bridge from byte streams to character streams.", "import java.io.InputStreamReader;"),
	typeSpec("StringTokenizer", "java.util.StringTokenizer", "Breaks a string into tokens.", "import java.util.StringTokenizer;"),
];

const JAVA_KEYWORDS = [
	"abstract", "assert", "boolean", "break", "byte", "case", "catch", "char", "class",
	"continue", "default", "do", "double", "else", "enum", "extends", "final", "finally",
	"float", "for", "if", "implements", "import", "instanceof", "int", "interface", "long",
	"new", "package", "private", "protected", "public", "record", "return", "sealed", "short",
	"static", "super", "switch", "synchronized", "this", "throw", "throws", "try", "var",
	"void", "volatile", "while", "true", "false", "null",
];

const JAVA_SNIPPETS: MemberSpec[] = [
	fnSpec("sout", "System.out.println(${1});", "System.out.println(...)", "Print a line to standard output."),
	fnSpec("psvm", "public static void main(String[] args) {\n    ${1}\n}", "main method", "Standard Java entry point."),
	fnSpec("fori", "for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n    ${3}\n}", "indexed for loop", "Classic indexed loop."),
	fnSpec("foreach", "for (${1:var} ${2:item} : ${3:items}) {\n    ${4}\n}", "enhanced for loop", "Iterate over an Iterable or array."),
];

// ============================================================================
// PYTHON STANDARD LIBRARY & BUILTIN CATALOG
// ============================================================================

const PYTHON_MODULES: Record<string, MemberSpec[]> = {
	collections: [
		fnSpec("deque", "deque(${1})", "class deque(iterable=(), maxlen=None)", "Double-ended queue with O(1) appends and pops from both ends."),
		fnSpec("defaultdict", "defaultdict(${1:list})", "class defaultdict(default_factory)", "Dict subclass that calls a factory function to supply missing values."),
		fnSpec("Counter", "Counter(${1:iterable})", "class Counter(iterable_or_mapping)", "Dict subclass for counting hashable objects."),
		fnSpec("OrderedDict", "OrderedDict(${1})", "class OrderedDict()", "Dictionary that remembers insertion order with move_to_end."),
		fnSpec("namedtuple", 'namedtuple("${1:Name}", [${2:"x", "y"}])', "func(typename, field_names)", "Factory function for creating tuple subclasses with named fields."),
	],
	heapq: [
		fnSpec("heappush", "heappush(${1:heap}, ${2:item})", "func(heap: list, item) -> None", "Push item onto heap, maintaining the heap invariant."),
		fnSpec("heappop", "heappop(${1:heap})", "func(heap: list) -> Any", "Pop and return the smallest item from the heap."),
		fnSpec("heapify", "heapify(${1:x})", "func(x: list) -> None", "Transform list x into a heap, in-place, in linear time."),
		fnSpec("heappushpop", "heappushpop(${1:heap}, ${2:item})", "func(heap: list, item) -> Any", "Push item on the heap, then pop and return the smallest item."),
		fnSpec("heapreplace", "heapreplace(${1:heap}, ${2:item})", "func(heap: list, item) -> Any", "Pop and return the smallest item, and also push the new item."),
		fnSpec("nlargest", "nlargest(${1:n}, ${2:iterable})", "func(n: int, iterable, key=None) -> list", "Return a list with the n largest elements from the dataset."),
		fnSpec("nsmallest", "nsmallest(${1:n}, ${2:iterable})", "func(n: int, iterable, key=None) -> list", "Return a list with the n smallest elements from the dataset."),
		fnSpec("merge", "merge(${1:*iterables})", "func(*iterables, key=None, reverse=False)", "Merge multiple sorted inputs into a single sorted output."),
	],
	itertools: [
		fnSpec("combinations", "combinations(${1:iterable}, ${2:r})", "func(iterable, r: int)", "Return r-length subsequences of elements from the input iterable."),
		fnSpec("combinations_with_replacement", "combinations_with_replacement(${1:iterable}, ${2:r})", "func(iterable, r: int)", "Return r-length subsequences allowing repeated elements."),
		fnSpec("permutations", "permutations(${1:iterable}, ${2:r})", "func(iterable, r=None)", "Return successive r-length permutations of elements."),
		fnSpec("product", "product(${1:a}, ${2:b})", "func(*iterables, repeat=1)", "Cartesian product of input iterables."),
		fnSpec("accumulate", "accumulate(${1:iterable})", "func(iterable, func=operator.add)", "Make an iterator that returns accumulated sums or binary function results."),
		fnSpec("chain", "chain(${1:*iterables})", "func(*iterables)", "Make an iterator that returns elements from each iterable consecutively."),
		fnSpec("groupby", "groupby(${1:iterable})", "func(iterable, key=None)", "Make an iterator that returns consecutive keys and groups."),
		fnSpec("islice", "islice(${1:iterable}, ${2:stop})", "func(iterable, stop)", "Make an iterator that returns selected elements from the iterable."),
		fnSpec("pairwise", "pairwise(${1:iterable})", "func(iterable)", "Return successive overlapping pairs taken from the input iterable."),
		fnSpec("zip_longest", "zip_longest(${1:a}, ${2:b}, fillvalue=${3:None})", "func(*iterables, fillvalue=None)", "Aggregate elements from each iterable, filling missing values."),
		fnSpec("cycle", "cycle(${1:iterable})", "func(iterable)", "Make an iterator returning elements and saving a copy of each."),
		fnSpec("repeat", "repeat(${1:elem}, ${2:n})", "func(object, times=None)", "Make an iterator that returns object over and over again."),
		fnSpec("count", "count(${1:start})", "func(start=0, step=1)", "Make an iterator that returns evenly spaced values starting with start."),
	],
	math: [
		fnSpec("sqrt", "sqrt(${1:x})", "func(x: float) -> float", "Return the square root of x."),
		fnSpec("isqrt", "isqrt(${1:n})", "func(n: int) -> int", "Return the integer square root of the nonnegative integer n."),
		fnSpec("gcd", "gcd(${1:a}, ${2:b})", "func(*integers: int) -> int", "Return the greatest common divisor of the specified integer arguments."),
		fnSpec("lcm", "lcm(${1:a}, ${2:b})", "func(*integers: int) -> int", "Return the least common multiple of the specified integer arguments."),
		fnSpec("floor", "floor(${1:x})", "func(x: float) -> int", "Return the floor of x as an Integral."),
		fnSpec("ceil", "ceil(${1:x})", "func(x: float) -> int", "Return the ceiling of x as an Integral."),
		fnSpec("comb", "comb(${1:n}, ${2:k})", "func(n: int, k: int) -> int", "Number of ways to choose k items from n items without repetition or order."),
		fnSpec("perm", "perm(${1:n}, ${2:k})", "func(n: int, k=None) -> int", "Number of ways to choose k items from n items with order."),
		fnSpec("factorial", "factorial(${1:n})", "func(n: int) -> int", "Return n factorial as an integer."),
		fnSpec("log", "log(${1:x})", "func(x: float, base=e) -> float", "Return the logarithm of x to the given base."),
		fnSpec("log2", "log2(${1:x})", "func(x: float) -> float", "Return the base-2 logarithm of x."),
		fnSpec("log10", "log10(${1:x})", "func(x: float) -> float", "Return the base-10 logarithm of x."),
		fnSpec("prod", "prod(${1:iterable})", "func(iterable, start=1)", "Calculate the product of all the elements in the input iterable."),
		propSpec("inf", "float", "Floating-point positive infinity.", "constant"),
		propSpec("pi", "float", "Mathematical constant pi.", "constant"),
		propSpec("e", "float", "Mathematical constant e.", "constant"),
	],
	sys: [
		propSpec("stdin", "TextIO", "Standard input stream.", "variable"),
		propSpec("stdout", "TextIO", "Standard output stream.", "variable"),
		propSpec("stderr", "TextIO", "Standard error stream.", "variable"),
		propSpec("argv", "list[str]", "Command-line arguments passed to the Python script.", "variable"),
		propSpec("maxsize", "int", "Largest positive integer supported by the platform's Py_ssize_t.", "constant"),
		fnSpec("exit", "exit(${1:0})", "func(status=0)", "Raise a SystemExit exception, signaling an intention to exit."),
		fnSpec("setrecursionlimit", "setrecursionlimit(${1:10000})", "func(limit: int)", "Set the maximum depth of the Python interpreter stack."),
	],
	"sys.stdin": [
		methodSpec("read", "read()", "read(size=-1) -> str", "Read and return all remaining input as a string."),
		methodSpec("readline", "readline()", "readline() -> str", "Read and return one line from stdin."),
		methodSpec("readlines", "readlines()", "readlines() -> list[str]", "Read and return a list of lines from stdin."),
	],
	re: [
		fnSpec("search", 'search(r"${1:pattern}", ${2:string})', "func(pattern, string, flags=0) -> Match | None", "Scan through string looking for the first location matching pattern."),
		fnSpec("match", 'match(r"${1:pattern}", ${2:string})', "func(pattern, string, flags=0) -> Match | None", "Match pattern at the beginning of string."),
		fnSpec("fullmatch", 'fullmatch(r"${1:pattern}", ${2:string})', "func(pattern, string, flags=0) -> Match | None", "Match pattern against the entire string."),
		fnSpec("findall", 'findall(r"${1:pattern}", ${2:string})', "func(pattern, string, flags=0) -> list", "Return all non-overlapping matches of pattern in string."),
		fnSpec("finditer", 'finditer(r"${1:pattern}", ${2:string})', "func(pattern, string, flags=0)", "Return an iterator yielding Match objects for all non-overlapping matches."),
		fnSpec("sub", 'sub(r"${1:pattern}", "${2:repl}", ${3:string})', "func(pattern, repl, string, count=0) -> str", "Replace leftmost non-overlapping occurrences of pattern with repl."),
		fnSpec("split", 'split(r"${1:pattern}", ${2:string})', "func(pattern, string, maxsplit=0) -> list[str]", "Split string by the occurrences of pattern."),
		fnSpec("compile", 'compile(r"${1:pattern}")', "func(pattern, flags=0) -> Pattern", "Compile a regular expression pattern into a Pattern object."),
	],
	functools: [
		fnSpec("lru_cache", "lru_cache(maxsize=${1:None})", "decorator(maxsize=128)", "Memoizing callable that saves up to maxsize most recent calls."),
		fnSpec("cache", "cache", "decorator", "Simple lightweight unbounded function cache."),
		fnSpec("reduce", "reduce(${1:fn}, ${2:iterable})", "func(function, iterable[, initializer])", "Apply function of two arguments cumulatively to the items of iterable."),
		fnSpec("partial", "partial(${1:fn}, ${2:arg})", "func(func, *args, **keywords)", "Return a new partial object with pre-filled arguments."),
		fnSpec("cmp_to_key", "cmp_to_key(${1:cmp})", "func(mycmp) -> key_func", "Transform an old-style comparison function to a key function."),
	],
	bisect: [
		fnSpec("bisect_left", "bisect_left(${1:a}, ${2:x})", "func(a, x, lo=0, hi=len(a)) -> int", "Locate the insertion point for x in sorted list a (left of equal entries)."),
		fnSpec("bisect_right", "bisect_right(${1:a}, ${2:x})", "func(a, x, lo=0, hi=len(a)) -> int", "Locate the insertion point for x in sorted list a (right of equal entries)."),
		fnSpec("bisect", "bisect(${1:a}, ${2:x})", "func(a, x, lo=0, hi=len(a)) -> int", "Alias for bisect_right."),
		fnSpec("insort_left", "insort_left(${1:a}, ${2:x})", "func(a, x, lo=0, hi=len(a)) -> None", "Insert x in a in sorted order (left of equal entries)."),
		fnSpec("insort_right", "insort_right(${1:a}, ${2:x})", "func(a, x, lo=0, hi=len(a)) -> None", "Insert x in a in sorted order (right of equal entries)."),
		fnSpec("insort", "insort(${1:a}, ${2:x})", "func(a, x, lo=0, hi=len(a)) -> None", "Alias for insort_right."),
	],
	json: [
		fnSpec("loads", "loads(${1:s})", "func(s: str) -> Any", "Deserialize s (a JSON string) to a Python object."),
		fnSpec("dumps", "dumps(${1:obj})", "func(obj) -> str", "Serialize obj to a JSON formatted str."),
	],
};

const PYTHON_TYPE_METHODS: Record<string, MemberSpec[]> = {
	str: [
		methodSpec("split", "split(${1})", "split(sep=None, maxsplit=-1) -> list[str]", "Return a list of the substrings in the string using sep as delimiter."),
		methodSpec("rsplit", "rsplit(${1})", "rsplit(sep=None, maxsplit=-1) -> list[str]", "Split from the right."),
		methodSpec("splitlines", "splitlines()", "splitlines(keepends=False) -> list[str]", "Return a list of the lines in the string."),
		methodSpec("join", "join(${1:iterable})", "join(iterable) -> str", "Concatenate any number of strings with self as separator."),
		methodSpec("strip", "strip(${1})", "strip(chars=None) -> str", "Return a copy of the string with leading and trailing whitespace removed."),
		methodSpec("lstrip", "lstrip(${1})", "lstrip(chars=None) -> str", "Return a copy with leading characters removed."),
		methodSpec("rstrip", "rstrip(${1})", "rstrip(chars=None) -> str", "Return a copy with trailing characters removed."),
		methodSpec("replace", "replace(${1:old}, ${2:new})", "replace(old, new, count=-1) -> str", "Return a copy with all occurrences of old replaced by new."),
		methodSpec("find", "find(${1:sub})", "find(sub[, start[, end]]) -> int", "Return the lowest index where sub is found, or -1."),
		methodSpec("rfind", "rfind(${1:sub})", "rfind(sub[, start[, end]]) -> int", "Return the highest index where sub is found, or -1."),
		methodSpec("count", "count(${1:sub})", "count(sub[, start[, end]]) -> int", "Return the number of non-overlapping occurrences of sub."),
		methodSpec("startswith", "startswith(${1:prefix})", "startswith(prefix) -> bool", "Return True if string starts with prefix."),
		methodSpec("endswith", "endswith(${1:suffix})", "endswith(suffix) -> bool", "Return True if string ends with suffix."),
		methodSpec("lower", "lower()", "lower() -> str", "Return a copy of the string converted to lowercase."),
		methodSpec("upper", "upper()", "upper() -> str", "Return a copy of the string converted to uppercase."),
		methodSpec("isdigit", "isdigit()", "isdigit() -> bool", "Return True if all characters in the string are digits."),
		methodSpec("isalpha", "isalpha()", "isalpha() -> bool", "Return True if all characters in the string are alphabetic."),
		methodSpec("isalnum", "isalnum()", "isalnum() -> bool", "Return True if all characters are alphanumeric."),
		methodSpec("isspace", "isspace()", "isspace() -> bool", "Return True if all characters are whitespace."),
		methodSpec("removeprefix", "removeprefix(${1:prefix})", "removeprefix(prefix) -> str", "Remove prefix if string starts with it."),
		methodSpec("removesuffix", "removesuffix(${1:suffix})", "removesuffix(suffix) -> str", "Remove suffix if string ends with it."),
	],
	list: [
		methodSpec("append", "append(${1:x})", "append(x) -> None", "Add an item to the end of the list."),
		methodSpec("extend", "extend(${1:iterable})", "extend(iterable) -> None", "Extend the list by appending all items from the iterable."),
		methodSpec("insert", "insert(${1:i}, ${2:x})", "insert(i: int, x) -> None", "Insert an item at a given position."),
		methodSpec("pop", "pop(${1})", "pop(i=-1) -> Any", "Remove and return item at index i (default last)."),
		methodSpec("remove", "remove(${1:x})", "remove(x) -> None", "Remove the first item from the list whose value equals x."),
		methodSpec("clear", "clear()", "clear() -> None", "Remove all items from the list."),
		methodSpec("index", "index(${1:x})", "index(x[, start[, end]]) -> int", "Return zero-based index of the first item equal to x."),
		methodSpec("count", "count(${1:x})", "count(x) -> int", "Return the number of times x appears in the list."),
		methodSpec("sort", "sort(${1})", "sort(*, key=None, reverse=False) -> None", "Sort the items of the list in place."),
		methodSpec("reverse", "reverse()", "reverse() -> None", "Reverse the elements of the list in place."),
		methodSpec("copy", "copy()", "copy() -> list", "Return a shallow copy of the list."),
	],
	dict: [
		methodSpec("get", "get(${1:key}, ${2:None})", "get(key, default=None) -> Any", "Return the value for key if in dictionary, else default."),
		methodSpec("keys", "keys()", "keys() -> dict_keys", "Return a new view of the dictionary's keys."),
		methodSpec("values", "values()", "values() -> dict_values", "Return a new view of the dictionary's values."),
		methodSpec("items", "items()", "items() -> dict_items", "Return a new view of the dictionary's (key, value) pairs."),
		methodSpec("pop", "pop(${1:key})", "pop(key[, default]) -> Any", "Remove specified key and return the corresponding value."),
		methodSpec("popitem", "popitem()", "popitem() -> tuple", "Remove and return a (key, value) pair in LIFO order."),
		methodSpec("setdefault", "setdefault(${1:key}, ${2:default})", "setdefault(key, default=None) -> Any", "Insert key with default if not in dict, and return its value."),
		methodSpec("update", "update(${1:other})", "update([other]) -> None", "Update the dictionary with key/value pairs from other."),
		methodSpec("clear", "clear()", "clear() -> None", "Remove all items from the dictionary."),
		methodSpec("copy", "copy()", "copy() -> dict", "Return a shallow copy of the dictionary."),
	],
	Counter: [
		methodSpec("most_common", "most_common(${1:n})", "most_common(n=None) -> list[tuple]", "Return a list of the n most common elements and their counts."),
		methodSpec("elements", "elements()", "elements() -> Iterator", "Return an iterator over elements repeating each as many times as its count."),
		methodSpec("total", "total()", "total() -> int", "Compute the sum of the counts."),
		methodSpec("subtract", "subtract(${1:iterable})", "subtract(iterable_or_mapping) -> None", "Subtract element counts."),
	],
	set: [
		methodSpec("add", "add(${1:elem})", "add(elem) -> None", "Add element elem to the set."),
		methodSpec("remove", "remove(${1:elem})", "remove(elem) -> None", "Remove elem from the set; raises KeyError if absent."),
		methodSpec("discard", "discard(${1:elem})", "discard(elem) -> None", "Remove elem from the set if it is present."),
		methodSpec("pop", "pop()", "pop() -> Any", "Remove and return an arbitrary element from the set."),
		methodSpec("clear", "clear()", "clear() -> None", "Remove all elements from the set."),
		methodSpec("union", "union(${1:other})", "union(*others) -> set", "Return a new set with elements from the set and all others."),
		methodSpec("intersection", "intersection(${1:other})", "intersection(*others) -> set", "Return a new set with elements common to the set and all others."),
		methodSpec("difference", "difference(${1:other})", "difference(*others) -> set", "Return a new set with elements in the set that are not in the others."),
		methodSpec("issubset", "issubset(${1:other})", "issubset(other) -> bool", "Test whether every element in the set is in other."),
		methodSpec("issuperset", "issuperset(${1:other})", "issuperset(other) -> bool", "Test whether every element in other is in the set."),
		methodSpec("update", "update(${1:other})", "update(*others) -> None", "Update the set, adding elements from all others."),
	],
	deque: [
		methodSpec("append", "append(${1:x})", "append(x) -> None", "Add x to the right side of the deque."),
		methodSpec("appendleft", "appendleft(${1:x})", "appendleft(x) -> None", "Add x to the left side of the deque."),
		methodSpec("pop", "pop()", "pop() -> Any", "Remove and return an element from the right side of the deque."),
		methodSpec("popleft", "popleft()", "popleft() -> Any", "Remove and return an element from the left side of the deque."),
		methodSpec("extend", "extend(${1:iterable})", "extend(iterable) -> None", "Extend the right side of the deque."),
		methodSpec("extendleft", "extendleft(${1:iterable})", "extendleft(iterable) -> None", "Extend the left side of the deque."),
		methodSpec("rotate", "rotate(${1:n})", "rotate(n=1) -> None", "Rotate the deque n steps to the right."),
		methodSpec("clear", "clear()", "clear() -> None", "Remove all elements from the deque."),
	],
};

const PYTHON_BUILTINS: MemberSpec[] = [
	fnSpec("print", "print(${1})", "print(*objects, sep=' ', end='\\n')", "Print objects to stdout."),
	fnSpec("len", "len(${1:s})", "len(s) -> int", "Return the number of items in a container."),
	fnSpec("range", "range(${1:stop})", "range(start, stop[, step])", "Immutable sequence of numbers."),
	fnSpec("enumerate", "enumerate(${1:iterable})", "enumerate(iterable, start=0)", "Return an enumerate object yielding (index, item) pairs."),
	fnSpec("zip", "zip(${1:a}, ${2:b})", "zip(*iterables, strict=False)", "Iterate over several iterables in parallel."),
	fnSpec("sorted", "sorted(${1:iterable})", "sorted(iterable, *, key=None, reverse=False) -> list", "Return a new sorted list from the items in iterable."),
	fnSpec("reversed", "reversed(${1:seq})", "reversed(seq)", "Return a reverse iterator."),
	fnSpec("sum", "sum(${1:iterable})", "sum(iterable, start=0)", "Sum items of an iterable from left to right."),
	fnSpec("min", "min(${1:a}, ${2:b})", "min(iterable, *, key=None)", "Return the smallest item."),
	fnSpec("max", "max(${1:a}, ${2:b})", "max(iterable, *, key=None)", "Return the largest item."),
	fnSpec("abs", "abs(${1:x})", "abs(x)", "Return the absolute value of a number."),
	fnSpec("map", "map(${1:fn}, ${2:iterable})", "map(function, iterable, ...)", "Return an iterator applying function to every item."),
	fnSpec("filter", "filter(${1:fn}, ${2:iterable})", "filter(function, iterable)", "Construct an iterator from elements for which function returns true."),
	fnSpec("any", "any(${1:iterable})", "any(iterable) -> bool", "Return True if any element of the iterable is true."),
	fnSpec("all", "all(${1:iterable})", "all(iterable) -> bool", "Return True if all elements of the iterable are true."),
	fnSpec("isinstance", "isinstance(${1:obj}, ${2:cls})", "isinstance(object, classinfo) -> bool", "Return whether an object is an instance of a class."),
	fnSpec("int", "int(${1:x})", "int(x=0, base=10) -> int", "Return an integer object constructed from a number or string."),
	fnSpec("float", "float(${1:x})", "float(x=0.0) -> float", "Return a floating point number."),
	fnSpec("str", "str(${1:x})", "str(object='') -> str", "Return a str version of object."),
	fnSpec("list", "list(${1})", "list(iterable=()) -> list", "Construct a list."),
	fnSpec("dict", "dict(${1})", "dict(**kwargs) -> dict", "Construct a dictionary."),
	fnSpec("set", "set(${1})", "set(iterable=()) -> set", "Construct a set."),
	fnSpec("tuple", "tuple(${1})", "tuple(iterable=()) -> tuple", "Construct a tuple."),
	fnSpec("ord", "ord(${1:c})", "ord(c: str) -> int", "Return the Unicode code point for a one-character string."),
	fnSpec("chr", "chr(${1:i})", "chr(i: int) -> str", "Return the string representing a character whose Unicode code point is i."),
	fnSpec("input", "input(${1})", "input(prompt='') -> str", "Read a line from input and strip trailing newline."),
	fnSpec("pow", "pow(${1:base}, ${2:exp})", "pow(base, exp, mod=None)", "Return base to the power exp (modulo mod if given)."),
	fnSpec("divmod", "divmod(${1:a}, ${2:b})", "divmod(a, b) -> (q, r)", "Return the pair (a // b, a % b)."),
	...Object.keys(PYTHON_MODULES)
		.filter((m) => !m.includes("."))
		.map((mod) => ({
			label: mod,
			type: "variable" as const,
			detail: `module ${mod}`,
			autoImport: `import ${mod}`,
		})),
];

const PYTHON_KEYWORDS = [
	"False", "None", "True", "and", "as", "assert", "async", "await", "break", "class",
	"continue", "def", "del", "elif", "else", "except", "finally", "for", "from", "global",
	"if", "import", "in", "is", "lambda", "match", "case", "nonlocal", "not", "or", "pass",
	"raise", "return", "try", "while", "with", "yield",
];

const PYTHON_SNIPPETS: MemberSpec[] = [
	fnSpec("def", "def ${1:name}(${2}):\n    ${3:pass}", "function definition", "Define a Python function."),
	fnSpec("class", "class ${1:Name}:\n    def __init__(self${2}):\n        ${3:pass}", "class definition", "Define a Python class."),
	fnSpec("ifmain", 'if __name__ == "__main__":\n    ${1:main()}', "main guard", "Run entry point when executed as a script."),
];

// ============================================================================
// JAVASCRIPT / TYPESCRIPT CATALOG
// ============================================================================

const JS_STATIC_MEMBERS: Record<string, MemberSpec[]> = {
	console: [
		methodSpec("log", "log(${1})", "log(...data: any[]): void", "Outputs a message to stdout."),
		methodSpec("error", "error(${1})", "error(...data: any[]): void", "Outputs an error message to stderr."),
		methodSpec("warn", "warn(${1})", "warn(...data: any[]): void", "Outputs a warning message."),
		methodSpec("info", "info(${1})", "info(...data: any[]): void", "Outputs an informational message."),
		methodSpec("debug", "debug(${1})", "debug(...data: any[]): void", "Outputs a debug message."),
		methodSpec("table", "table(${1:data})", "table(tabularData: any): void", "Displays tabular data as a table."),
		methodSpec("time", 'time("${1:label}")', "time(label?: string): void", "Starts a timer."),
		methodSpec("timeEnd", 'timeEnd("${1:label}")', "timeEnd(label?: string): void", "Stops a timer and logs elapsed time."),
		methodSpec("assert", "assert(${1:condition}, ${2:msg})", "assert(condition?: boolean, ...data: any[]): void", "Logs an error if assertion is false."),
	],
	Math: [
		methodSpec("max", "max(${1:a}, ${2:b})", "max(...values: number[]): number", "Returns the largest of the given numbers."),
		methodSpec("min", "min(${1:a}, ${2:b})", "min(...values: number[]): number", "Returns the smallest of the given numbers."),
		methodSpec("abs", "abs(${1:x})", "abs(x: number): number", "Returns the absolute value of x."),
		methodSpec("floor", "floor(${1:x})", "floor(x: number): number", "Returns the greatest integer <= x."),
		methodSpec("ceil", "ceil(${1:x})", "ceil(x: number): number", "Returns the smallest integer >= x."),
		methodSpec("round", "round(${1:x})", "round(x: number): number", "Returns the value rounded to the nearest integer."),
		methodSpec("trunc", "trunc(${1:x})", "trunc(x: number): number", "Returns the integral part of x, removing fractional digits."),
		methodSpec("sqrt", "sqrt(${1:x})", "sqrt(x: number): number", "Returns the square root of x."),
		methodSpec("pow", "pow(${1:base}, ${2:exp})", "pow(x: number, y: number): number", "Returns base raised to the power exp."),
		methodSpec("log", "log(${1:x})", "log(x: number): number", "Returns the natural logarithm of x."),
		methodSpec("log2", "log2(${1:x})", "log2(x: number): number", "Returns the base 2 logarithm of x."),
		methodSpec("sign", "sign(${1:x})", "sign(x: number): number", "Returns the sign of x (-1, 0, or 1)."),
		methodSpec("random", "random()", "random(): number", "Returns a pseudorandom number in [0, 1)."),
		propSpec("PI", "number", "Ratio of a circle's circumference to its diameter.", "constant"),
		propSpec("E", "number", "Euler's constant.", "constant"),
	],
	JSON: [
		methodSpec("parse", "parse(${1:text})", "parse(text: string): any", "Parses a JSON string into a JavaScript value."),
		methodSpec("stringify", "stringify(${1:value})", "stringify(value: any, replacer?, space?): string", "Converts a JavaScript value to a JSON string."),
	],
	Object: [
		methodSpec("keys", "keys(${1:obj})", "keys(o: object): string[]", "Returns an array of a given object's own enumerable property names."),
		methodSpec("values", "values(${1:obj})", "values<T>(o: Record<string, T>): T[]", "Returns an array of a given object's own enumerable property values."),
		methodSpec("entries", "entries(${1:obj})", "entries<T>(o: Record<string, T>): [string, T][]", "Returns an array of a given object's own enumerable [key, value] pairs."),
		methodSpec("fromEntries", "fromEntries(${1:entries})", "fromEntries(entries: Iterable<[PropertyKey, T]>): Record<string, T>", "Transforms a list of key-value pairs into an object."),
		methodSpec("assign", "assign(${1:target}, ${2:source})", "assign(target, ...sources)", "Copies enumerable own properties from source objects to target."),
		methodSpec("freeze", "freeze(${1:obj})", "freeze<T>(o: T): Readonly<T>", "Freezes an object, preventing new properties or modifications."),
		methodSpec("hasOwn", "hasOwn(${1:obj}, ${2:prop})", "hasOwn(o: object, v: PropertyKey): boolean", "Returns true if the specified object has the indicated property as its own."),
		methodSpec("is", "is(${1:v1}, ${2:v2})", "is(value1: any, value2: any): boolean", "Determines whether two values are the same value."),
	],
	Array: [
		methodSpec("isArray", "isArray(${1:arg})", "isArray(arg: any): arg is any[]", "Determines whether the passed value is an Array."),
		methodSpec("from", "from(${1:iterable})", "from<T>(iterable: Iterable<T>): T[]", "Creates a new shallow-copied Array from an iterable or array-like object."),
		methodSpec("of", "of(${1:items})", "of<T>(...items: T[]): T[]", "Creates a new Array instance from a variable number of arguments."),
	],
	Number: [
		methodSpec("isInteger", "isInteger(${1:n})", "isInteger(number: unknown): boolean", "Determines whether the passed value is an integer."),
		methodSpec("isFinite", "isFinite(${1:n})", "isFinite(number: unknown): boolean", "Determines whether the passed value is a finite number."),
		methodSpec("isNaN", "isNaN(${1:n})", "isNaN(number: unknown): boolean", "Determines whether the passed value is NaN."),
		methodSpec("parseInt", "parseInt(${1:s}, ${2:10})", "parseInt(string: string, radix?: number): number", "Parses a string argument and returns an integer."),
		methodSpec("parseFloat", "parseFloat(${1:s})", "parseFloat(string: string): number", "Parses an argument and returns a floating point number."),
		propSpec("MAX_SAFE_INTEGER", "number", "Maximum safe integer in JavaScript (2^53 - 1).", "constant"),
		propSpec("MIN_SAFE_INTEGER", "number", "Minimum safe integer in JavaScript (-(2^53 - 1)).", "constant"),
	],
	Promise: [
		methodSpec("all", "all(${1:promises})", "all<T>(values: Iterable<T | PromiseLike<T>>): Promise<T[]>", "Fulfills when all promises fulfill; rejects when any rejects."),
		methodSpec("allSettled", "allSettled(${1:promises})", "allSettled(values): Promise<PromiseSettledResult[]>", "Fulfills when all promises have settled."),
		methodSpec("race", "race(${1:promises})", "race(values): Promise<any>", "Settles as soon as any of the promises settles."),
		methodSpec("any", "any(${1:promises})", "any(values): Promise<any>", "Fulfills as soon as any of the promises fulfills."),
		methodSpec("resolve", "resolve(${1:value})", "resolve<T>(value: T): Promise<T>", "Returns a Promise resolved with the given value."),
		methodSpec("reject", "reject(${1:reason})", "reject(reason?: any): Promise<never>", "Returns a Promise rejected with the given reason."),
	],
	String: [
		methodSpec("fromCharCode", "fromCharCode(${1:code})", "fromCharCode(...codes: number[]): string", "Returns a string created from UTF-16 code units."),
		methodSpec("fromCodePoint", "fromCodePoint(${1:codePoint})", "fromCodePoint(...codePoints: number[]): string", "Returns a string created from code points."),
	],
	process: [
		propSpec("stdin", "ReadStream", "Standard input stream.", "variable"),
		propSpec("stdout", "WriteStream", "Standard output stream.", "variable"),
		propSpec("stderr", "WriteStream", "Standard error stream.", "variable"),
		propSpec("argv", "string[]", "Command-line arguments.", "variable"),
		methodSpec("exit", "exit(${1:0})", "exit(code?: number): never", "Ends the process synchronously."),
	],
};

const JS_INSTANCE_METHODS: Record<string, MemberSpec[]> = {
	Array: [
		propSpec("length", "number", "Number of elements in the array."),
		methodSpec("push", "push(${1:item})", "push(...items: T[]): number", "Adds one or more elements to the end of an array."),
		methodSpec("pop", "pop()", "pop(): T | undefined", "Removes and returns the last element from an array."),
		methodSpec("shift", "shift()", "shift(): T | undefined", "Removes and returns the first element from an array."),
		methodSpec("unshift", "unshift(${1:item})", "unshift(...items: T[]): number", "Adds one or more elements to the beginning of an array."),
		methodSpec("map", "map((${1:x}) => ${2})", "map<U>(callbackfn: (value: T, index: number) => U): U[]", "Creates a new array populated with the results of calling callbackfn."),
		methodSpec("filter", "filter((${1:x}) => ${2})", "filter(predicate: (value: T, index: number) => unknown): T[]", "Creates a shallow copy filtered to elements passing the predicate."),
		methodSpec("reduce", "reduce((${1:acc}, ${2:x}) => ${3}, ${4:0})", "reduce<U>(callbackfn: (acc: U, cur: T) => U, initialValue: U): U", "Executes a reducer function on each element."),
		methodSpec("forEach", "forEach((${1:x}) => {\n  ${2}\n})", "forEach(callbackfn: (value: T, index: number) => void): void", "Executes a provided function once for each array element."),
		methodSpec("find", "find((${1:x}) => ${2})", "find(predicate: (value: T) => unknown): T | undefined", "Returns the first element satisfying the testing function."),
		methodSpec("findIndex", "findIndex((${1:x}) => ${2})", "findIndex(predicate: (value: T) => unknown): number", "Returns the index of the first element satisfying the testing function, or -1."),
		methodSpec("some", "some((${1:x}) => ${2})", "some(predicate: (value: T) => unknown): boolean", "Tests whether at least one element passes the test."),
		methodSpec("every", "every((${1:x}) => ${2})", "every(predicate: (value: T) => unknown): boolean", "Tests whether all elements pass the test."),
		methodSpec("includes", "includes(${1:searchElement})", "includes(searchElement: T, fromIndex?: number): boolean", "Determines whether an array includes a certain value."),
		methodSpec("indexOf", "indexOf(${1:searchElement})", "indexOf(searchElement: T, fromIndex?: number): number", "Returns the first index at which a given element can be found, or -1."),
		methodSpec("slice", "slice(${1:start}, ${2:end})", "slice(start?: number, end?: number): T[]", "Returns a shallow copy of a portion of an array."),
		methodSpec("splice", "splice(${1:start}, ${2:deleteCount})", "splice(start: number, deleteCount?: number, ...items: T[]): T[]", "Changes the contents of an array by removing or replacing elements."),
		methodSpec("join", 'join("${1:, }")', "join(separator?: string): string", "Concatenates all elements in an array into a string."),
		methodSpec("sort", "sort((a, b) => ${1:a - b})", "sort(compareFn?: (a: T, b: T) => number): this", "Sorts the elements of an array in place."),
		methodSpec("reverse", "reverse()", "reverse(): T[]", "Reverses an array in place."),
		methodSpec("flat", "flat(${1:1})", "flat(depth?: number): any[]", "Creates a new array with all sub-array elements concatenated."),
		methodSpec("flatMap", "flatMap((${1:x}) => ${2})", "flatMap<U>(callback: (value: T) => U | U[]): U[]", "Maps each element and flattens the result by one level."),
		methodSpec("fill", "fill(${1:value})", "fill(value: T, start?: number, end?: number): this", "Changes all elements in a range to a static value."),
		methodSpec("at", "at(${1:-1})", "at(index: number): T | undefined", "Returns the item at index, allowing negative integers."),
		methodSpec("concat", "concat(${1:items})", "concat(...items): T[]", "Merges two or more arrays without changing existing arrays."),
	],
	String: [
		propSpec("length", "number", "Length of the string in UTF-16 code units."),
		methodSpec("split", 'split("${1: }")', "split(separator: string | RegExp): string[]", "Splits a String into an ordered list of substrings."),
		methodSpec("slice", "slice(${1:start}, ${2:end})", "slice(start?: number, end?: number): string", "Extracts a section of a string and returns it as a new string."),
		methodSpec("substring", "substring(${1:start}, ${2:end})", "substring(start: number, end?: number): string", "Returns the part of the string between start and end indices."),
		methodSpec("trim", "trim()", "trim(): string", "Removes whitespace from both ends of a string."),
		methodSpec("trimStart", "trimStart()", "trimStart(): string", "Removes whitespace from the beginning of a string."),
		methodSpec("trimEnd", "trimEnd()", "trimEnd(): string", "Removes whitespace from the end of a string."),
		methodSpec("includes", "includes(${1:searchString})", "includes(searchString: string, position?: number): boolean", "Performs a case-sensitive search for searchString."),
		methodSpec("startsWith", "startsWith(${1:prefix})", "startsWith(searchString: string, position?: number): boolean", "Determines whether a string begins with the characters of prefix."),
		methodSpec("endsWith", "endsWith(${1:suffix})", "endsWith(searchString: string, endPosition?: number): boolean", "Determines whether a string ends with the characters of suffix."),
		methodSpec("indexOf", "indexOf(${1:searchString})", "indexOf(searchString: string, position?: number): number", "Returns the index of the first occurrence, or -1."),
		methodSpec("lastIndexOf", "lastIndexOf(${1:searchString})", "lastIndexOf(searchString: string, position?: number): number", "Returns the index of the last occurrence, or -1."),
		methodSpec("replace", "replace(${1:searchValue}, ${2:replaceValue})", "replace(searchValue: string | RegExp, replaceValue: string): string", "Returns a new string with one match replaced."),
		methodSpec("replaceAll", "replaceAll(${1:searchValue}, ${2:replaceValue})", "replaceAll(searchValue: string | RegExp, replaceValue: string): string", "Returns a new string with all matches replaced."),
		methodSpec("toLowerCase", "toLowerCase()", "toLowerCase(): string", "Returns the calling string value converted to lower case."),
		methodSpec("toUpperCase", "toUpperCase()", "toUpperCase(): string", "Returns the calling string value converted to upper case."),
		methodSpec("charAt", "charAt(${1:index})", "charAt(pos: number): string", "Returns the character at the specified index."),
		methodSpec("charCodeAt", "charCodeAt(${1:index})", "charCodeAt(index: number): number", "Returns the UTF-16 code unit at the given index."),
		methodSpec("match", "match(${1:regexp})", "match(matcher: RegExp): RegExpMatchArray | null", "Retrieves the result of matching a string against a regex."),
		methodSpec("repeat", "repeat(${1:count})", "repeat(count: number): string", "Constructs and returns a new string repeated count times."),
		methodSpec("padStart", 'padStart(${1:targetLength}, "${2:0}")', "padStart(maxLength: number, fillString?: string): string", "Pads the current string from the start."),
		methodSpec("padEnd", 'padEnd(${1:targetLength}, "${2: }")', "padEnd(maxLength: number, fillString?: string): string", "Pads the current string from the end."),
	],
	Map: [
		propSpec("size", "number", "Number of key/value pairs in the Map."),
		methodSpec("get", "get(${1:key})", "get(key: K): V | undefined", "Returns the element associated with the specified key."),
		methodSpec("set", "set(${1:key}, ${2:value})", "set(key: K, value: V): this", "Adds or updates an entry with a specified key and value."),
		methodSpec("has", "has(${1:key})", "has(key: K): boolean", "Returns a boolean indicating whether an element with the key exists."),
		methodSpec("delete", "delete(${1:key})", "delete(key: K): boolean", "Removes the specified element from a Map object by key."),
		methodSpec("clear", "clear()", "clear(): void", "Removes all elements from a Map object."),
		methodSpec("keys", "keys()", "keys(): MapIterator<K>", "Returns an iterator of keys in insertion order."),
		methodSpec("values", "values()", "values(): MapIterator<V>", "Returns an iterator of values in insertion order."),
		methodSpec("entries", "entries()", "entries(): MapIterator<[K, V]>", "Returns an iterator of [key, value] pairs in insertion order."),
		methodSpec("forEach", "forEach((${1:value}, ${2:key}) => {\n  ${3}\n})", "forEach(callbackfn: (value: V, key: K) => void): void", "Executes callbackfn once per each key/value pair."),
	],
	Set: [
		propSpec("size", "number", "Number of unique values in the Set."),
		methodSpec("add", "add(${1:value})", "add(value: T): this", "Appends value to the Set object."),
		methodSpec("has", "has(${1:value})", "has(value: T): boolean", "Returns a boolean asserting whether value is present."),
		methodSpec("delete", "delete(${1:value})", "delete(value: T): boolean", "Removes the element associated to the value."),
		methodSpec("clear", "clear()", "clear(): void", "Removes all elements from the Set object."),
		methodSpec("keys", "keys()", "keys(): SetIterator<T>", "Returns an iterator of values in insertion order."),
		methodSpec("values", "values()", "values(): SetIterator<T>", "Returns an iterator of values in insertion order."),
		methodSpec("entries", "entries()", "entries(): SetIterator<[T, T]>", "Returns an iterator of [value, value] pairs."),
		methodSpec("forEach", "forEach((${1:value}) => {\n  ${2}\n})", "forEach(callbackfn: (value: T) => void): void", "Calls callbackfn once for each value present in the Set."),
	],
	Promise: [
		methodSpec("then", "then((${1:value}) => ${2})", "then<TResult>(onfulfilled?: (value: T) => TResult): Promise<TResult>", "Attaches callbacks for the resolution and/or rejection of the Promise."),
		methodSpec("catch", "catch((${1:err}) => ${2})", "catch(onrejected?: (reason: any) => any): Promise<any>", "Attaches a callback for only the rejection of the Promise."),
		methodSpec("finally", "finally(() => {\n  ${1}\n})", "finally(onfinally?: () => void): Promise<T>", "Attaches a callback invoked when the Promise is settled."),
	],
	RegExp: [
		methodSpec("test", "test(${1:str})", "test(string: string): boolean", "Executes a search for a match between a regex and a string."),
		methodSpec("exec", "exec(${1:str})", "exec(string: string): RegExpExecArray | null", "Executes a search for a match and returns a result array or null."),
	],
};

const JS_BUILTINS: MemberSpec[] = [
	propSpec("console", "Console", "Standard console logging namespace.", "variable"),
	propSpec("Math", "Math", "Mathematical constants and functions.", "variable"),
	propSpec("JSON", "JSON", "JSON parsing and serialization.", "variable"),
	propSpec("Object", "ObjectConstructor", "Object constructor and static helpers.", "class"),
	propSpec("Array", "ArrayConstructor", "Array constructor and static helpers.", "class"),
	propSpec("Map", "MapConstructor", "Key-value collection preserving insertion order.", "class"),
	propSpec("Set", "SetConstructor", "Collection of unique values.", "class"),
	propSpec("Promise", "PromiseConstructor", "Asynchronous value container.", "class"),
	propSpec("Number", "NumberConstructor", "Number utilities and constants.", "class"),
	propSpec("String", "StringConstructor", "String utilities.", "class"),
	propSpec("RegExp", "RegExpConstructor", "Regular expression constructor.", "class"),
	propSpec("Error", "ErrorConstructor", "Standard error constructor.", "class"),
	propSpec("process", "NodeJS.Process", "Node.js process object.", "variable"),
	fnSpec("parseInt", "parseInt(${1:str}, ${2:10})", "parseInt(string: string, radix?: number): number", "Parses a string argument and returns an integer."),
	fnSpec("parseFloat", "parseFloat(${1:str})", "parseFloat(string: string): number", "Parses an argument and returns a floating point number."),
	fnSpec("setTimeout", "setTimeout(() => {\n  ${1}\n}, ${2:0})", "setTimeout(handler: () => void, timeout?: number)", "Schedules a callback after a delay."),
];

const JS_KEYWORDS = [
	"async", "await", "break", "case", "catch", "class", "const", "continue", "default",
	"delete", "do", "else", "export", "extends", "false", "finally", "for", "from",
	"function", "if", "import", "in", "instanceof", "let", "new", "null", "of", "return",
	"static", "super", "switch", "this", "throw", "true", "try", "typeof", "undefined",
	"var", "void", "while", "yield",
];

const TS_EXTRA_KEYWORDS = [
	"interface", "type", "enum", "namespace", "readonly", "keyof", "infer", "implements",
	"abstract", "private", "protected", "public", "override", "as", "satisfies",
	"unknown", "never", "any", "string", "number", "boolean", "bigint", "symbol",
];

const TS_UTILITY_TYPES: MemberSpec[] = [
	typeSpec("Record", "Record<K, V>", "Constructs an object type whose property keys are K and property values are V."),
	typeSpec("Partial", "Partial<T>", "Constructs a type with all properties of T set to optional."),
	typeSpec("Required", "Required<T>", "Constructs a type consisting of all properties of T set to required."),
	typeSpec("Readonly", "Readonly<T>", "Constructs a type with all properties of T set to readonly."),
	typeSpec("Pick", "Pick<T, K>", "Constructs a type by picking the set of properties K from T."),
	typeSpec("Omit", "Omit<T, K>", "Constructs a type by picking all properties from T and removing K."),
	typeSpec("Exclude", "Exclude<UnionType, ExcludedMembers>", "Excludes members assignable to ExcludedMembers."),
	typeSpec("Extract", "Extract<Type, Union>", "Extracts members assignable to Union."),
	typeSpec("NonNullable", "NonNullable<T>", "Excludes null and undefined from T."),
	typeSpec("ReturnType", "ReturnType<T>", "Constructs a type consisting of the return type of function T."),
	typeSpec("Parameters", "Parameters<T>", "Constructs a tuple type from the parameter types of function T."),
	typeSpec("Awaited", "Awaited<T>", "Unwraps Promise types recursively."),
];

// ============================================================================
// BUFFER SYMBOL EXTRACTION & RECEIVER TYPE INFERENCE
// ============================================================================

function normalizeTypeName(raw: string): string {
	return raw.trim().replace(/^\*+/, "").replace(/<.*>$/, "").replace(/\[\]$/, "[]").trim();
}

function addUserMember(map: Map<string, MemberSpec[]>, typeName: string, member: MemberSpec) {
	const list = map.get(typeName) ?? [];
	if (!list.some((m) => m.label === member.label)) {
		list.push(member);
		map.set(typeName, list);
	}
}

function inferGoExprType(expr: string, imports: Map<string, string>): string | undefined {
	const trimmed = expr.trim().replace(/^&/, "");
	if (/^make\s*\(\s*chan\b/.test(trimmed)) {
		const m = trimmed.match(/^make\s*\(\s*(chan\s+[^,)]+)/);
		return m?.[1]?.trim() ?? "chan";
	}
	if (/^make\s*\(\s*map\[/.test(trimmed)) return "map";
	if (/^make\s*\(\s*\[\]/.test(trimmed)) return "slice";
	// Constructor calls returning known stdlib types
	const callMatch = trimmed.match(/^([A-Za-z_]\w*)\.([A-Za-z_]\w*)\s*\(/);
	if (callMatch) {
		const pkgAlias = callMatch[1]!;
		const fnName = callMatch[2]!;
		const pkg = imports.get(pkgAlias) ?? pkgAlias;
		if (pkg === "bufio" && fnName === "NewScanner") return "bufio.Scanner";
		if (pkg === "bufio" && (fnName === "NewReader" || fnName === "NewReaderSize")) return "bufio.Reader";
		if (pkg === "bufio" && (fnName === "NewWriter" || fnName === "NewWriterSize")) return "bufio.Writer";
		if (pkg === "bytes" && (fnName === "NewBuffer" || fnName === "NewBufferString")) return "bytes.Buffer";
		if (pkg === "context" && (fnName === "Background" || fnName === "TODO" || fnName.startsWith("With"))) return "context.Context";
		if (pkg === "time" && (fnName === "Now" || fnName === "Date" || fnName === "Parse")) return "time.Time";
		if (pkg === "time" && fnName === "NewTimer") return "time.Timer";
		if (pkg === "time" && fnName === "NewTicker") return "time.Ticker";
		if (pkg === "json" && fnName === "NewEncoder") return "json.Encoder";
		if (pkg === "json" && fnName === "NewDecoder") return "json.Decoder";
		if (pkg === "regexp" && (fnName === "MustCompile" || fnName === "Compile")) return "regexp.Regexp";
	}
	// Composite literal: bytes.Buffer{}, sync.Mutex{}, MyStruct{}
	const litMatch = trimmed.match(/^([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)\s*\{/);
	if (litMatch) {
		const rawType = litMatch[1]!;
		const dotIdx = rawType.indexOf(".");
		if (dotIdx > 0) {
			const alias = rawType.slice(0, dotIdx);
			const rest = rawType.slice(dotIdx + 1);
			return `${imports.get(alias) ?? alias}.${rest}`;
		}
		return rawType;
	}
	// new(bytes.Buffer)
	const newMatch = trimmed.match(/^new\s*\(\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)\s*\)/);
	if (newMatch) return newMatch[1];
	return undefined;
}

function extractGoBuffer(doc: string): ExtractedBuffer {
	const symbols: BufferSymbol[] = [];
	const varTypes = new Map<string, string>();
	const imports = new Map<string, string>();
	const userTypeMembers = new Map<string, MemberSpec[]>();
	const seen = new Set<string>();

	const recordSym = (sym: BufferSymbol) => {
		if (!seen.has(sym.name)) {
			seen.add(sym.name);
			symbols.push(sym);
		}
		if (sym.inferredType) varTypes.set(sym.name, sym.inferredType);
	};

	// Imports: import "encoding/json", import f "fmt", or grouped import (...)
	for (const m of doc.matchAll(/^\s*(?:import\s+)?(?:([A-Za-z_]\w*)\s+)?"([^"\n]+)"/gm)) {
		const alias = m[1];
		const importPath = m[2]!;
		const parts = importPath.split("/");
		const pkgName = parts[parts.length - 1] ?? importPath;
		const localName = alias ?? pkgName;
		imports.set(localName, pkgName);
	}

	// Struct definitions + fields
	for (const m of doc.matchAll(/\btype\s+([A-Za-z_]\w*)\s+struct\s*\{([^}]*)\}/g)) {
		const structName = m[1]!;
		const body = m[2] ?? "";
		recordSym({ name: structName, kind: "type", detail: "struct" });
		for (const line of body.split("\n")) {
			const fm = line.match(/^\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s+([*\[\]A-Za-z_][\w.*\[\]]*)/);
			if (!fm) continue;
			const fieldNames = fm[1]!.split(",").map((s) => s.trim());
			const fieldType = fm[2]!.trim();
			for (const f of fieldNames) {
				addUserMember(userTypeMembers, structName, propSpec(f, fieldType, `Field of ${structName}`));
			}
		}
	}

	// Named non-struct types / interfaces
	for (const m of doc.matchAll(/\btype\s+([A-Za-z_]\w*)\s+(interface|[*\[\]A-Za-z_][\w.*\[\]]*)/g)) {
		const name = m[1]!;
		const kindStr = m[2]!;
		if (kindStr !== "struct") {
			recordSym({ name, kind: "type", detail: kindStr });
		}
	}

	// Receiver methods: func (r *Type) Method(params) ret
	for (const m of doc.matchAll(/\bfunc\s*\(\s*([A-Za-z_]\w*)\s+\*?([A-Za-z_]\w*)\s*\)\s*([A-Za-z_]\w*)\s*\(([^)]*)\)\s*([^\n{]*)/g)) {
		const recvVar = m[1]!;
		const recvType = m[2]!;
		const methodName = m[3]!;
		const params = m[4]?.trim() ?? "";
		const ret = m[5]?.trim() ?? "";
		const sig = `func(${params})${ret ? ` ${ret}` : ""}`;
		varTypes.set(recvVar, recvType);
		recordSym({ name: recvVar, kind: "parameter", inferredType: recvType, detail: recvType });
		addUserMember(
			userTypeMembers,
			recvType,
			methodSpec(methodName, params ? `${methodName}(\${1})` : `${methodName}()`, sig, `Method on ${recvType}`),
		);
		parseGoParams(params, imports, recordSym);
	}

	// Top-level functions: func Foo(params) ret
	for (const m of doc.matchAll(/\bfunc\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*([^\n{]*)/g)) {
		const fnName = m[1]!;
		const params = m[2]?.trim() ?? "";
		const ret = m[3]?.trim() ?? "";
		const sig = `func(${params})${ret ? ` ${ret}` : ""}`;
		recordSym({ name: fnName, kind: "function", detail: sig, signature: sig });
		parseGoParams(params, imports, recordSym);
	}

	// var declarations: var buf bytes.Buffer, var x int = 1, var mu sync.Mutex
	for (const m of doc.matchAll(/\bvar\s+([A-Za-z_]\w*)\s+([*\[\]A-Za-z_][\w.*\[\]]*(?:\s*\[\s*\])?)(?:\s*=\s*([^\n;]+))?/g)) {
		const name = m[1]!;
		const rawType = m[2]!.replace(/^\*/, "").trim();
		const resolvedType = resolveGoQualifiedType(rawType, imports);
		recordSym({ name, kind: "variable", inferredType: resolvedType, detail: resolvedType });
	}

	// const declarations
	for (const m of doc.matchAll(/\bconst\s+([A-Za-z_]\w*)(?:\s+([A-Za-z_][\w.]*))?\s*=/g)) {
		const name = m[1]!;
		const t = m[2]?.trim();
		recordSym({ name, kind: "constant", inferredType: t, detail: t ?? "const" });
	}

	// Short variable declarations: x := expr, ctx, cancel := context.WithCancel(...)
	for (const m of doc.matchAll(/(?:^|[;\n{\t ])([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*:=\s*([^\n;]+)/gm)) {
		const lhs = m[1]!.split(",").map((s) => s.trim());
		const rhs = m[2]!.trim();
		const inferred = inferGoExprType(rhs, imports);
		lhs.forEach((name, idx) => {
			if (!name || name === "_") return;
			let vType: string | undefined;
			if (idx === 0) vType = inferred;
			else if (idx === 1 && /\berr\b/.test(name)) vType = "error";
			recordSym({ name, kind: "variable", inferredType: vType, detail: vType ?? "local" });
		});
	}

	// Struct-field shorthand / var inside struct or var block: `mu sync.Mutex`
	for (const line of doc.split("\n")) {
		const blockVar = line.match(/^\s+([A-Za-z_]\w*)\s+\*?((?:bytes|strings|bufio|sync|context|time|json|regexp)\.[A-Za-z_]\w*)\s*$/);
		if (blockVar) {
			const name = blockVar[1]!;
			const resolved = resolveGoQualifiedType(blockVar[2]!, imports);
			recordSym({ name, kind: "variable", inferredType: resolved, detail: resolved });
		}
	}

	return { symbols, varTypes, imports, userTypeMembers };
}

function resolveGoQualifiedType(rawType: string, imports: Map<string, string>): string {
	const cleaned = rawType.replace(/^\*+/, "").trim();
	const dot = cleaned.indexOf(".");
	if (dot > 0) {
		const alias = cleaned.slice(0, dot);
		const rest = cleaned.slice(dot + 1);
		return `${imports.get(alias) ?? alias}.${rest}`;
	}
	return cleaned;
}

function parseGoParams(params: string, imports: Map<string, string>, recordSym: (s: BufferSymbol) => void) {
	if (!params) return;
	// Split on commas outside brackets/parens
	const parts = params.split(",").map((p) => p.trim()).filter(Boolean);
	let pendingNames: string[] = [];
	for (const part of parts) {
		const tokens = part.split(/\s+/);
		if (tokens.length >= 2) {
			const paramName = tokens[0]!;
			const paramType = resolveGoQualifiedType(tokens.slice(1).join(" "), imports);
			for (const prev of pendingNames) {
				recordSym({ name: prev, kind: "parameter", inferredType: paramType, detail: paramType });
			}
			pendingNames = [];
			recordSym({ name: paramName, kind: "parameter", inferredType: paramType, detail: paramType });
		} else if (tokens.length === 1 && /^[A-Za-z_]\w*$/.test(tokens[0]!)) {
			pendingNames.push(tokens[0]!);
		}
	}
}

function extractJavaBuffer(doc: string): ExtractedBuffer {
	const symbols: BufferSymbol[] = [];
	const varTypes = new Map<string, string>();
	const imports = new Map<string, string>();
	const userTypeMembers = new Map<string, MemberSpec[]>();
	const seen = new Set<string>();

	const recordSym = (sym: BufferSymbol) => {
		if (!seen.has(sym.name)) {
			seen.add(sym.name);
			symbols.push(sym);
		}
		if (sym.inferredType) varTypes.set(sym.name, sym.inferredType);
	};

	// Imports
	for (const m of doc.matchAll(/^\s*import\s+(?:static\s+)?([\w.]+)\.([A-Za-z_]\w*)\s*;/gm)) {
		imports.set(m[2]!, `${m[1]}.${m[2]}`);
	}

	// Classes, interfaces, records, enums
	const classMatches = [...doc.matchAll(/\b(?:class|interface|record|enum)\s+([A-Za-z_]\w*)(?:\s*\(([^)]*)\))?/g)];
	for (const m of classMatches) {
		const className = m[1]!;
		recordSym({ name: className, kind: "class", detail: className });
		// Record components become accessor methods
		if (m[2]) {
			for (const comp of m[2].split(",")) {
				const cm = comp.trim().match(/^([A-Za-z_][\w.<>, ?\[\]]*)\s+([A-Za-z_]\w*)$/);
				if (cm) {
					addUserMember(userTypeMembers, className, methodSpec(cm[2]!, `${cm[2]}()`, `${cm[1]} ${cm[2]}()`, `Record accessor of ${className}`));
				}
			}
		}
	}

	// Extract methods inside the file & attach to nearest enclosing class (fallback "Main")
	const primaryClass = classMatches[0]?.[1] ?? "Main";
	for (const m of doc.matchAll(/(?:public|private|protected)?\s*(?:static\s+)?(?:final\s+)?([A-Za-z_][\w.<>, ?\[\]]*)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?:throws\s+[\w,\s]+)?\{/g)) {
		const retType = m[1]!.trim();
		const methodName = m[2]!;
		const params = m[3]?.trim() ?? "";
		if (["if", "for", "while", "switch", "catch", "synchronized", "return", "new"].includes(methodName)) continue;
		if (["if", "for", "while", "switch", "catch", "else", "return", "new"].includes(retType)) continue;
		const sig = `${retType} ${methodName}(${params})`;
		recordSym({ name: methodName, kind: "method", detail: sig, signature: sig });
		addUserMember(
			userTypeMembers,
			primaryClass,
			methodSpec(methodName, params ? `${methodName}(\${1})` : `${methodName}()`, sig),
		);
		// Parameters
		if (params) {
			for (const param of splitTopLevelCommas(params)) {
				const pm = param.trim().match(/^(?:final\s+)?([A-Za-z_][\w.<>, ?\[\]]*(?:\[\])?(?:\.\.\.)?)\s+([A-Za-z_]\w*)$/);
				if (pm) {
					const rawT = pm[1]!.trim();
					const normalized = rawT.endsWith("[]") || rawT.endsWith("...") ? "Array" : normalizeTypeName(rawT);
					recordSym({ name: pm[2]!, kind: "parameter", inferredType: normalized, detail: rawT });
				}
			}
		}
	}

	// `var name = new LinkedHashMap<...>(...)` or `var name = "..."`
	for (const m of doc.matchAll(/\bvar\s+([A-Za-z_]\w*)\s*=\s*([^;\n]+)/g)) {
		const name = m[1]!;
		const rhs = m[2]!.trim();
		const inferred = inferJavaExprType(rhs);
		recordSym({ name, kind: "variable", inferredType: inferred, detail: inferred ?? "var" });
	}

	// Typed declarations: `LinkedHashMap<String, Boolean> cache = new LinkedHashMap<>(...);`, `Scanner in = new Scanner(System.in);`, `int[] nums = ...;`
	for (const m of doc.matchAll(/(?:^|[;{\n(])\s*(?:(?:public|private|protected|static|final)\s+)*([A-Za-z_][\w.]*(?:<[^;{}()=]*>)?(?:\s*\[\s*\])*)\s+([A-Za-z_]\w*)\s*(?:=\s*([^;\n]+)|[;,)])/gm)) {
		const rawType = m[1]!.trim();
		const name = m[2]!;
		const rhs = m[3]?.trim();
		if (JAVA_KEYWORDS.includes(rawType) && !["int", "long", "double", "float", "boolean", "char", "byte", "short"].includes(rawType)) {
			continue;
		}
		if (JAVA_KEYWORDS.includes(name)) continue;
		let inferred: string;
		if (/\[\s*\]$/.test(rawType)) {
			inferred = "Array";
		} else {
			const declaredBase = normalizeTypeName(rawType);
			const rhsType = rhs ? inferJavaExprType(rhs) : undefined;
			// Prefer concrete RHS type (e.g. Map<K,V> cache = new LinkedHashMap<>() -> LinkedHashMap!)
			inferred = rhsType && (declaredBase === "Map" || declaredBase === "List" || declaredBase === "Set" || declaredBase === "Deque" || declaredBase === "Queue" || declaredBase === "Object")
				? rhsType
				: declaredBase;
		}
		recordSym({ name, kind: "variable", inferredType: inferred, detail: rawType });
		if (m[0].includes("private") || m[0].includes("public") || m[0].includes("protected")) {
			addUserMember(userTypeMembers, primaryClass, propSpec(name, rawType));
		}
	}

	// Enhanced for-loop variable: `for (Map.Entry<String, Integer> entry : map.entrySet())`
	for (const m of doc.matchAll(/\bfor\s*\(\s*(?:final\s+)?([A-Za-z_][\w.]*(?:<[^:()]*>)?(?:\[\])?)\s+([A-Za-z_]\w*)\s*:/g)) {
		const rawType = m[1]!.trim();
		const name = m[2]!;
		const inferred = rawType.endsWith("[]") ? "Array" : normalizeTypeName(rawType);
		recordSym({ name, kind: "variable", inferredType: inferred, detail: rawType });
	}

	return { symbols, varTypes, imports, userTypeMembers };
}

function inferJavaExprType(rhs: string): string | undefined {
	const newMatch = rhs.match(/^new\s+([A-Za-z_][\w.]*)(?:\s*<[^>]*>)?\s*(\(|\[)/);
	if (newMatch) {
		return newMatch[2] === "[" ? "Array" : normalizeTypeName(newMatch[1]!);
	}
	if (/^"/.test(rhs)) return "String";
	if (/^List\.of\b/.test(rhs)) return "List";
	if (/^Map\.of\b/.test(rhs)) return "Map";
	if (/^Set\.of\b/.test(rhs)) return "Set";
	if (/^Arrays\.asList\b/.test(rhs)) return "List";
	if (/\.stream\s*\(\s*\)/.test(rhs)) return "Stream";
	if (/^Optional\./.test(rhs)) return "Optional";
	return undefined;
}

function extractPythonBuffer(doc: string): ExtractedBuffer {
	const symbols: BufferSymbol[] = [];
	const varTypes = new Map<string, string>();
	const imports = new Map<string, string>();
	const userTypeMembers = new Map<string, MemberSpec[]>();
	const seen = new Set<string>();

	const recordSym = (sym: BufferSymbol) => {
		if (!seen.has(sym.name)) {
			seen.add(sym.name);
			symbols.push(sym);
		}
		if (sym.inferredType) varTypes.set(sym.name, sym.inferredType);
	};

	// `import collections as col`, `import heapq, math`
	for (const m of doc.matchAll(/^\s*import\s+([^\n#]+)/gm)) {
		for (const part of m[1]!.split(",")) {
			const pm = part.trim().match(/^([A-Za-z_][\w.]*)(?:\s+as\s+([A-Za-z_]\w*))?$/);
			if (pm) {
				const mod = pm[1]!;
				const alias = pm[2] ?? mod;
				imports.set(alias, mod);
				recordSym({ name: alias, kind: "namespace", detail: `module ${mod}` });
			}
		}
	}

	// `from collections import deque, defaultdict as dd`
	for (const m of doc.matchAll(/^\s*from\s+([A-Za-z_][\w.]*)\s+import\s+([^\n#]+)/gm)) {
		const mod = m[1]!;
		for (const part of m[2]!.split(",")) {
			const pm = part.trim().match(/^([A-Za-z_]\w*)(?:\s+as\s+([A-Za-z_]\w*))?$/);
			if (pm) {
				const orig = pm[1]!;
				const alias = pm[2] ?? orig;
				imports.set(alias, `${mod}.${orig}`);
				recordSym({ name: alias, kind: "variable", detail: `from ${mod}` });
			}
		}
	}

	// Classes and methods
	let currentClass: string | null = null;
	for (const line of doc.split("\n")) {
		const cls = line.match(/^class\s+([A-Za-z_]\w*)/);
		if (cls) {
			currentClass = cls[1]!;
			recordSym({ name: currentClass, kind: "class", detail: "class" });
			continue;
		}
		if (/^\S/.test(line) && !line.startsWith("#")) currentClass = null;

		const defm = line.match(/^(\s*)def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/);
		if (defm) {
			const indent = defm[1]!.length;
			const fnName = defm[2]!;
			const params = defm[3]!.trim();
			const sig = `def ${fnName}(${params})`;
			if (indent > 0 && currentClass) {
				const cleanParams = params.replace(/^self\s*,?\s*/, "");
				addUserMember(
					userTypeMembers,
					currentClass,
					methodSpec(fnName, cleanParams ? `${fnName}(\${1})` : `${fnName}()`, sig),
				);
			} else {
				recordSym({ name: fnName, kind: "function", detail: sig, signature: sig });
			}
			for (const p of splitTopLevelCommas(params)) {
				const pm = p.trim().match(/^\*{0,2}([A-Za-z_]\w*)(?:\s*:\s*([^=]+))?/);
				if (pm && pm[1] !== "self" && pm[1] !== "cls") {
					const t = pm[2] ? normalizePythonType(pm[2]) : undefined;
					recordSym({ name: pm[1]!, kind: "parameter", inferredType: t, detail: pm[2]?.trim() ?? "param" });
				}
			}
			continue;
		}

		// self.attr = ...
		const selfAttr = line.match(/^\s+self\.([A-Za-z_]\w*)\s*=/);
		if (selfAttr && currentClass) {
			addUserMember(userTypeMembers, currentClass, propSpec(selfAttr[1]!, "attribute"));
		}

		// Variable assignments: `x: list[int] = []`, `d = defaultdict(int)`, `q = deque()`
		const assign = line.match(/^\s*([A-Za-z_]\w*)(?:\s*:\s*([^=\n]+))?\s*=\s*([^\n#]+)/);
		if (assign && !PYTHON_KEYWORDS.includes(assign[1]!)) {
			const name = assign[1]!;
			const ann = assign[2] ? normalizePythonType(assign[2]) : undefined;
			const rhs = assign[3]!.trim();
			const inferred = ann ?? inferPythonExprType(rhs, imports);
			recordSym({ name, kind: "variable", inferredType: inferred, detail: inferred ?? "local" });
		}
	}

	return { symbols, varTypes, imports, userTypeMembers };
}

function normalizePythonType(raw: string): string {
	const base = raw.trim().replace(/\[.*\]$/, "").trim();
	if (base === "List") return "list";
	if (base === "Dict" || base === "DefaultDict" || base === "defaultdict") return "dict";
	if (base === "Set") return "set";
	if (base === "Deque") return "deque";
	return base;
}

function inferPythonExprType(rhs: string, imports: Map<string, string>): string | undefined {
	if (/^["'fFrRbB]*"|^["'fFrRbB]*'/.test(rhs) || /^str\s*\(/.test(rhs)) return "str";
	if (/^\[/.test(rhs) || /^list\s*\(/.test(rhs)) return "list";
	if (/^set\s*\(/.test(rhs)) return "set";
	const qualCall = rhs.match(/^([A-Za-z_]\w*)\.([A-Za-z_]\w*)\s*\(/);
	if (qualCall) {
		const mod = imports.get(qualCall[1]!) ?? qualCall[1]!;
		const member = qualCall[2]!;
		if (mod === "collections" && member === "deque") return "deque";
		if (mod === "collections" && member === "Counter") return "Counter";
		if (mod === "collections" && (member === "defaultdict" || member === "OrderedDict")) return "dict";
	}
	if (/^deque\s*\(/.test(rhs)) return "deque";
	if (/^Counter\s*\(/.test(rhs)) return "Counter";
	if (/^(?:defaultdict|OrderedDict|dict)\s*\(/.test(rhs) || /^\{\s*\}/.test(rhs) || /^\{[^}]*:/.test(rhs)) return "dict";
	if (/^\{/.test(rhs)) return "set";
	const ctor = rhs.match(/^([A-Z][A-Za-z0-9_]*)\s*\(/);
	if (ctor) return ctor[1];
	return undefined;
}

function extractJsTsBuffer(doc: string): ExtractedBuffer {
	const symbols: BufferSymbol[] = [];
	const varTypes = new Map<string, string>();
	const imports = new Map<string, string>();
	const userTypeMembers = new Map<string, MemberSpec[]>();
	const seen = new Set<string>();

	const recordSym = (sym: BufferSymbol) => {
		if (!seen.has(sym.name)) {
			seen.add(sym.name);
			symbols.push(sym);
		}
		if (sym.inferredType) varTypes.set(sym.name, sym.inferredType);
	};

	// Classes & interfaces
	for (const m of doc.matchAll(/\b(?:class|interface)\s+([A-Za-z_$][\w$]*)/g)) {
		recordSym({ name: m[1]!, kind: "class", detail: m[1]! });
	}
	for (const m of doc.matchAll(/\btype\s+([A-Za-z_$][\w$]*)\s*=/g)) {
		recordSym({ name: m[1]!, kind: "type", detail: "type alias" });
	}

	// Functions
	for (const m of doc.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)/g)) {
		const fnName = m[1]!;
		const params = m[2]!.trim();
		recordSym({ name: fnName, kind: "function", detail: `function ${fnName}(${params})` });
		parseJsParams(params, recordSym);
	}

	// Arrow functions in const/let/var & regular variable declarations
	for (const m of doc.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)(?:\s*:\s*([^=\n;]+))?\s*=\s*([^\n;]+)/g)) {
		const name = m[1]!;
		const ann = m[2] ? normalizeJsType(m[2]) : undefined;
		const rhs = m[3]!.trim();
		const inferred = ann ?? inferJsExprType(rhs);
		recordSym({ name, kind: "variable", inferredType: inferred, detail: m[2]?.trim() ?? inferred ?? "local" });
		const arrowParams = rhs.match(/^(?:async\s+)?\(([^)]*)\)\s*=>/);
		if (arrowParams?.[1]) parseJsParams(arrowParams[1], recordSym);
	}

	return { symbols, varTypes, imports, userTypeMembers };
}

function parseJsParams(params: string, recordSym: (s: BufferSymbol) => void) {
	if (!params) return;
	for (const p of splitTopLevelCommas(params)) {
		const pm = p.trim().match(/^(?:\.\.\.)?([A-Za-z_$][\w$]*)\??(?:\s*:\s*([^=]+))?/);
		if (pm) {
			const t = pm[2] ? normalizeJsType(pm[2]) : undefined;
			recordSym({ name: pm[1]!, kind: "parameter", inferredType: t, detail: pm[2]?.trim() ?? "param" });
		}
	}
}

function normalizeJsType(raw: string): string {
	const cleaned = raw.trim().replace(/^readonly\s+/, "");
	if (/\[\]$/.test(cleaned) || /^Array\s*</.test(cleaned)) return "Array";
	if (cleaned === "string") return "String";
	if (/^Map\s*(?:<|$)/.test(cleaned)) return "Map";
	if (/^Set\s*(?:<|$)/.test(cleaned)) return "Set";
	if (/^Promise\s*(?:<|$)/.test(cleaned)) return "Promise";
	if (cleaned === "RegExp") return "RegExp";
	return normalizeTypeName(cleaned);
}

function inferJsExprType(rhs: string): string | undefined {
	if (/^\[/.test(rhs) || /^new\s+Array\b/.test(rhs) || /^Array\.from\b/.test(rhs)) return "Array";
	if (/^["'`]/.test(rhs) || /^String\s*\(/.test(rhs)) return "String";
	if (/^new\s+Map\b/.test(rhs)) return "Map";
	if (/^new\s+Set\b/.test(rhs)) return "Set";
	if (/^new\s+Promise\b/.test(rhs) || /^Promise\./.test(rhs)) return "Promise";
	if (/^new\s+RegExp\b/.test(rhs) || /^\/[^/\n]+\/[gimsuy]*/.test(rhs)) return "RegExp";
	const ctor = rhs.match(/^new\s+([A-Za-z_$][\w$]*)/);
	if (ctor) return ctor[1];
	return undefined;
}

function splitTopLevelCommas(input: string): string[] {
	const result: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < input.length; i++) {
		const ch = input[i];
		if (ch === "<" || ch === "(" || ch === "[" || ch === "{") depth++;
		else if (ch === ">" || ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
		else if (ch === "," && depth === 0) {
			result.push(input.slice(start, i));
			start = i + 1;
		}
	}
	result.push(input.slice(start));
	return result;
}

export function extractBufferSymbols(language: ExerciseLanguage, doc: string): ExtractedBuffer {
	switch (language) {
		case "go":
			return extractGoBuffer(doc);
		case "java":
			return extractJavaBuffer(doc);
		case "python":
			return extractPythonBuffer(doc);
		case "javascript":
		case "typescript":
			return extractJsTsBuffer(doc);
	}
}

// ============================================================================
// DOT-MEMBER RESOLUTION
// ============================================================================

function resolveDotMembers(
	language: ExerciseLanguage,
	receiverChain: string,
	extracted: ExtractedBuffer,
): MemberSpec[] {
	const parts = receiverChain.split(".");
	const root = parts[0]!;

	if (language === "go") {
		// Handle binary.BigEndian. / binary.LittleEndian.
		if (receiverChain === "binary.BigEndian" || receiverChain === "binary.LittleEndian" || receiverChain === "binary.NativeEndian") {
			return GO_TYPE_METHODS["binary.ByteOrder"] ?? [];
		}
		// Package completion (including import aliases like `import f "fmt"` -> `f.`)
		const resolvedPkg = extracted.imports.get(receiverChain) ?? receiverChain;
		if (GO_PACKAGES[resolvedPkg]) {
			return GO_PACKAGES[resolvedPkg]!;
		}
		// Typed local receiver: `buf.`, `sc.`, `mu.`, `wg.`, `ctx.`, user struct
		const varType = extracted.varTypes.get(receiverChain) ?? extracted.varTypes.get(root);
		if (varType) {
			if (GO_TYPE_METHODS[varType]) return GO_TYPE_METHODS[varType]!;
			const userMembers = extracted.userTypeMembers.get(varType);
			if (userMembers) return userMembers;
		}
		// Direct user type name
		if (extracted.userTypeMembers.has(receiverChain)) {
			return extracted.userTypeMembers.get(receiverChain)!;
		}
		return [];
	}

	if (language === "java") {
		// Static/namespace chain: System.out., System., Arrays., Collections., Math., String., Integer.
		if (JAVA_STATIC_MEMBERS[receiverChain]) {
			return JAVA_STATIC_MEMBERS[receiverChain]!;
		}
		// Receiver variable type: `cache.` -> LinkedHashMap, `in.` -> Scanner, `sb.` -> StringBuilder
		const varType = extracted.varTypes.get(receiverChain) ?? extracted.varTypes.get(root);
		if (varType) {
			if (JAVA_INSTANCE_METHODS[varType]) return JAVA_INSTANCE_METHODS[varType]!;
			if (extracted.userTypeMembers.has(varType)) return extracted.userTypeMembers.get(varType)!;
		}
		if (receiverChain === "this" && extracted.userTypeMembers.size > 0) {
			const first = extracted.userTypeMembers.values().next().value;
			if (first) return first;
		}
		if (extracted.userTypeMembers.has(receiverChain)) {
			return extracted.userTypeMembers.get(receiverChain)!;
		}
		return [];
	}

	if (language === "python") {
		// Module chain (`sys.stdin.`, `collections.`, `heapq.`, aliased imports `col.`)
		if (PYTHON_MODULES[receiverChain]) return PYTHON_MODULES[receiverChain]!;
		const resolvedMod = extracted.imports.get(receiverChain);
		if (resolvedMod && PYTHON_MODULES[resolvedMod]) return PYTHON_MODULES[resolvedMod]!;
		const varType = extracted.varTypes.get(receiverChain);
		if (varType) {
			const methods = PYTHON_TYPE_METHODS[varType];
			if (methods) {
				// Counter inherits dict methods too
				if (varType === "Counter") return [...methods, ...(PYTHON_TYPE_METHODS.dict ?? [])];
				return methods;
			}
			if (extracted.userTypeMembers.has(varType)) return extracted.userTypeMembers.get(varType)!;
		}
		if (receiverChain === "self" && extracted.userTypeMembers.size > 0) {
			const first = extracted.userTypeMembers.values().next().value;
			if (first) return first;
		}
		return [];
	}

	// JavaScript / TypeScript
	if (JS_STATIC_MEMBERS[receiverChain]) return JS_STATIC_MEMBERS[receiverChain]!;
	const varType = extracted.varTypes.get(receiverChain);
	if (varType && JS_INSTANCE_METHODS[varType]) {
		return JS_INSTANCE_METHODS[varType]!;
	}
	return [];
}

// ============================================================================
// LEXICAL WORD EXTRACTION & COMMENT/STRING GUARD
// ============================================================================

function isInsideCommentOrString(context: CompletionContext): boolean {
	if (context.explicit) return false;
	const node = syntaxTree(context.state).resolveInner(context.pos, -1);
	const name = node.name;
	if (/Comment|String|TemplateString|RawString|Character|RegExp/i.test(name)) {
		// Don't block right after closing quote if pos is at end of node
		if (context.pos < node.to) return true;
	}
	// Fallback single-line check if syntax tree isn't parsed yet
	const line = context.state.doc.lineAt(context.pos);
	const before = line.text.slice(0, context.pos - line.from);
	if (/^\s*(?:\/\/|#)/.test(before)) return true;
	return false;
}

function extractLexicalWords(doc: string, exclude: Set<string>): CodeCompletion[] {
	const words = new Set<string>();
	for (const m of doc.matchAll(/\b[A-Za-z_$][\w$]{2,}\b/g)) {
		const word = m[0];
		if (!exclude.has(word)) words.add(word);
	}
	return [...words].slice(0, 80).map((word) => ({
		label: word,
		type: "text",
		detail: "buffer",
		boost: -30,
		section: SECTION_LEXICAL,
		sourceKind: "lexical",
	}));
}

// ============================================================================
// COMPLETION SOURCE FACTORY
// ============================================================================

export function createLocalCompletionSource(language: ExerciseLanguage): CompletionSource {
	return (context: CompletionContext): CompletionResult | null => {
		if (isInsideCommentOrString(context)) return null;

		const doc = context.state.doc.toString();

		// 1. Check dot-member completion: `fmt.`, `fmt.Pr`, `System.out.pr`, `cache.`
		const dotMatch = context.matchBefore(/([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\.([A-Za-z_$][\w$]*)?$/);
		if (dotMatch) {
			const lastDot = dotMatch.text.lastIndexOf(".");
			const receiver = dotMatch.text.slice(0, lastDot);
			const memberStart = dotMatch.from + lastDot + 1;
			const extracted = extractBufferSymbols(language, doc);
			const members = resolveDotMembers(language, receiver, extracted);
			if (members.length === 0) return null;
			return {
				from: memberStart,
				options: members.map((m, idx) =>
					makeCompletion({ ...m, boost: m.boost ?? 50 - Math.min(idx, 40) }, "language", SECTION_MEMBERS),
				),
				validFor: /^[A-Za-z_$][\w$]*$/,
			};
		}

		// 2. Identifier / keyword / snippet completion
		const word = context.matchBefore(/[A-Za-z_$][\w$]*$/);
		if (!word && !context.explicit) return null;
		if (word && word.from === word.to && !context.explicit) return null;

		const from = word ? word.from : context.pos;
		const extracted = extractBufferSymbols(language, doc);
		const options: CodeCompletion[] = [];
		const seen = new Set<string>();

		const pushUnique = (item: CodeCompletion) => {
			if (seen.has(item.label)) return;
			seen.add(item.label);
			options.push(item);
		};

		// In-scope buffer symbols (variables, parameters, functions, classes/types)
		for (const sym of extracted.symbols) {
			const cmType =
				sym.kind === "function"
					? "function"
					: sym.kind === "method"
						? "method"
						: sym.kind === "class"
							? "class"
							: sym.kind === "type"
								? "type"
								: sym.kind === "constant"
									? "constant"
									: sym.kind === "namespace"
										? "namespace"
										: "variable";
			pushUnique({
				label: sym.name,
				type: cmType,
				detail: sym.detail,
				signature: sym.signature,
				boost: 40,
				section: SECTION_SCOPE,
				sourceKind: "language",
			});
		}

		// Language stdlib, builtins, snippets, and keywords
		if (language === "go") {
			for (const s of GO_SNIPPETS) pushUnique(makeCompletion({ ...s, boost: 25 }, "language", SECTION_SNIPPETS));
			for (const b of GO_BUILTINS) pushUnique(makeCompletion({ ...b, boost: 20 }, "language", SECTION_STDLIB));
			for (const kw of GO_KEYWORDS) {
				pushUnique({ label: kw, type: "keyword", boost: 5, section: SECTION_KEYWORDS, sourceKind: "language" });
			}
		} else if (language === "java") {
			for (const s of JAVA_SNIPPETS) pushUnique(makeCompletion({ ...s, boost: 25 }, "language", SECTION_SNIPPETS));
			for (const t of JAVA_STDLIB_TYPES) pushUnique(makeCompletion({ ...t, boost: 20 }, "language", SECTION_STDLIB));
			for (const kw of JAVA_KEYWORDS) {
				pushUnique({ label: kw, type: "keyword", boost: 5, section: SECTION_KEYWORDS, sourceKind: "language" });
			}
		} else if (language === "python") {
			for (const s of PYTHON_SNIPPETS) pushUnique(makeCompletion({ ...s, boost: 25 }, "language", SECTION_SNIPPETS));
			for (const b of PYTHON_BUILTINS) pushUnique(makeCompletion({ ...b, boost: 20 }, "language", SECTION_STDLIB));
			for (const kw of PYTHON_KEYWORDS) {
				pushUnique({ label: kw, type: "keyword", boost: 5, section: SECTION_KEYWORDS, sourceKind: "language" });
			}
		} else {
			for (const b of JS_BUILTINS) pushUnique(makeCompletion({ ...b, boost: 20 }, "language", SECTION_STDLIB));
			if (language === "typescript") {
				for (const u of TS_UTILITY_TYPES) pushUnique(makeCompletion({ ...u, boost: 18 }, "language", SECTION_STDLIB));
				for (const kw of TS_EXTRA_KEYWORDS) {
					pushUnique({ label: kw, type: "keyword", boost: 8, section: SECTION_KEYWORDS, sourceKind: "language" });
				}
			}
			for (const kw of JS_KEYWORDS) {
				pushUnique({ label: kw, type: "keyword", boost: 5, section: SECTION_KEYWORDS, sourceKind: "language" });
			}
		}

		// Lexical buffer words (clearly tagged as "lexical" and lower priority)
		for (const lex of extractLexicalWords(doc, seen)) {
			pushUnique(lex);
		}

		return {
			from,
			options,
			validFor: /^[A-Za-z_$][\w$]*$/,
		};
	};
}

/**
 * Synchronous helper for querying local completions directly (useful in tests and deduplication).
 */
export function getLocalCompletions(
	language: ExerciseLanguage,
	doc: string,
	pos: number,
	explicit = false,
): CompletionResult | null {
	const state = EditorState.create({ doc });
	// Dynamic import-free construction using CompletionContext compatible shape
	const clampedPos = Math.max(0, Math.min(pos, doc.length));
	const line = state.doc.lineAt(clampedPos);
	const before = line.text.slice(0, clampedPos - line.from);
	const ctx = {
		state,
		pos: clampedPos,
		explicit,
		aborted: false,
		addEventListener() {},
		matchBefore(expr: RegExp) {
			const match = before.match(expr);
			if (!match || match.index === undefined) return null;
			return {
				from: line.from + match.index,
				to: clampedPos,
				text: match[0],
			};
		},
		tokenBefore() {
			return null;
		},
	} as unknown as CompletionContext;
	const source = createLocalCompletionSource(language);
	const res = source(ctx);
	if (res && "then" in res) return null;
	return res;
}

/**
 * Merges fast local completions with asynchronous remote completions (e.g. gopls) without duplicate labels.
 */
export function mergeCompletions(
	local: readonly CodeCompletion[],
	remote: readonly CodeCompletion[],
): CodeCompletion[] {
	const seen = new Set(local.map((c) => c.label));
	const merged: CodeCompletion[] = [...local];
	for (const item of remote) {
		if (!seen.has(item.label)) {
			seen.add(item.label);
			merged.push(item);
		}
	}
	return merged;
}
