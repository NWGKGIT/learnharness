import { spawnSync } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function resolveExecutable(name, pathValue = process.env.PATH ?? "") {
	for (const directory of pathValue.split(delimiter)) {
		if (!directory) continue;
		const candidate = join(directory, name);
		try {
			accessSync(candidate, constants.X_OK);
			if (statSync(candidate).isFile()) return candidate;
		} catch {
			// Continue searching PATH entries.
		}
	}
	throw new Error(`${name} was not found on PATH; install libarchive (Arch) or libarchive-tools (Ubuntu)`);
}

function shellQuote(value) {
	return `'${value.replace(/'/g, `'\\''`)}'`;
}

// fpm builds .pacman tar entries as root (0:0) but calls bsdtar --format=mtree
// without --uid/--gid, recording the build user's ownership in .MTREE.
export function createBsdtarShim(realBsdtar) {
	const directory = mkdtempSync(join(tmpdir(), "lh-bsdtar-shim-"));
	const shimPath = join(directory, "bsdtar");
	const quoted = shellQuote(realBsdtar);
	const script = [
		"#!/bin/sh",
		"mtree=0",
		'prev=""',
		'for arg in "$@"; do',
		'\tif [ "$arg" = "--format=mtree" ] || { [ "$prev" = "--format" ] && [ "$arg" = "mtree" ]; }; then',
		"\t\tmtree=1",
		"\t\tbreak",
		"\tfi",
		'\tprev="$arg"',
		"done",
		'if [ "$mtree" = 1 ]; then',
		`\texec ${quoted} --uid 0 --gid 0 "$@"`,
		"fi",
		`exec ${quoted} "$@"`,
		"",
	].join("\n");
	writeFileSync(shimPath, script, { mode: 0o755 });
	return { directory, shimPath };
}

function run() {
	const realBsdtar = resolveExecutable("bsdtar");
	const { directory } = createBsdtarShim(realBsdtar);
	try {
		const builder = resolve("node_modules/.bin/electron-builder");
		const args = ["--linux", "--x64", "--publish", "never", ...process.argv.slice(2)];
		const result = spawnSync(builder, args, {
			stdio: "inherit",
			env: {
				...process.env,
				PATH: `${directory}${delimiter}${process.env.PATH ?? ""}`,
			},
		});
		if (result.error) throw result.error;
		if (result.signal) {
			throw new Error(`electron-builder terminated by signal ${result.signal}`);
		}
		process.exitCode = result.status ?? 1;
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	run();
}
