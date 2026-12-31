import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { gzipSync, zstdCompressSync } from "node:zlib";
import { createBsdtarShim } from "../scripts/package-linux.mjs";

const version = JSON.parse(readFileSync("package.json", "utf8")).version as string;

function tarHeader(name: string, size: number, uid: number, gid: number): Buffer {
	const header = Buffer.alloc(512);
	header.write(name, 0, 100, "utf8");
	header.write("0000644\0", 100, 8, "ascii");
	header.write(`${uid.toString(8).padStart(7, "0")}\0`, 108, 8, "ascii");
	header.write(`${gid.toString(8).padStart(7, "0")}\0`, 116, 8, "ascii");
	header.write(`${size.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
	header.write("00000000000\0", 136, 12, "ascii");
	header.fill(0x20, 148, 156);
	header.write("0", 156, 1, "ascii");
	header.write("ustar\0", 257, 6, "ascii");
	header.write("00", 263, 2, "ascii");
	let checksum = 0;
	for (const byte of header) checksum += byte;
	header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
	return header;
}

function buildPacmanArchive(options: { tarUid?: number; tarGid?: number; mtree?: string } = {}): Buffer {
	const tarUid = options.tarUid ?? 0;
	const tarGid = options.tarGid ?? 0;
	const mtree = options.mtree ?? [
		"#mtree",
		"/set type=file uid=0 gid=0 mode=644",
		"./.PKGINFO time=1 size=16",
		"./opt/LearnHarness/app time=1 size=3",
		"",
	].join("\n");
	const entries: Array<[string, Buffer]> = [
		[".PKGINFO", Buffer.from("pkgname = learnharness\n")],
		["opt/LearnHarness/app", Buffer.from("app")],
		[".MTREE", gzipSync(Buffer.from(mtree))],
	];
	const blocks: Buffer[] = [];
	for (const [name, data] of entries) {
		blocks.push(tarHeader(name, data.length, tarUid, tarGid));
		blocks.push(data);
		const pad = (512 - (data.length % 512)) % 512;
		if (pad) blocks.push(Buffer.alloc(pad));
	}
	blocks.push(Buffer.alloc(1024));
	return zstdCompressSync(Buffer.concat(blocks));
}

test("Linux release validation checks package inventory, updater hashes, and pacman root ownership", () => {
	const directory = mkdtempSync(join(tmpdir(), "lh-linux-release-"));
	try {
		const names = ["app.AppImage", "app.pacman"] as const;
		writeFileSync(join(directory, names[0]), names[0]);
		writeFileSync(join(directory, names[1]), buildPacmanArchive());
		const digest = createHash("sha512").update(names[0]).digest("base64");
		writeFileSync(join(directory, "latest-linux.yml"), `version: ${version}\nfiles:\n  - url: ${names[0]}\n    sha512: ${digest}\n    size: ${names[0].length}\n`);
		const verify = () => spawnSync(process.execPath, ["scripts/verify-linux-release.mjs", directory], { encoding: "utf8" });
		assert.equal(verify().status, 0);
		const assets = [...names, "latest-linux.yml"];
		assert.equal(readFileSync(join(directory, "SHA256SUMS"), "utf8"), assets.map(name =>
			`${createHash("sha256").update(readFileSync(join(directory, name))).digest("hex")}  ${name}\n`
		).join(""));

		// Reject non-root .MTREE ownership (the fpm pacman bug).
		writeFileSync(join(directory, names[1]), buildPacmanArchive({
			mtree: "#mtree\n/set type=file uid=1000 gid=1000 mode=644\n./.PKGINFO time=1 size=16\n",
		}));
		assert.match(verify().stderr, /Pacman \.MTREE sets non-root ownership/);

		// Reject per-entry non-root .MTREE ownership.
		writeFileSync(join(directory, names[1]), buildPacmanArchive({
			mtree: "#mtree\n/set type=file uid=0 gid=0 mode=644\n./opt/LearnHarness/app uid=1000 time=1 size=3\n",
		}));
		assert.match(verify().stderr, /Pacman \.MTREE entry .* has ownership 1000:0/);

		// Reject non-root tar entry headers.
		writeFileSync(join(directory, names[1]), buildPacmanArchive({ tarUid: 1000, tarGid: 1000 }));
		assert.match(verify().stderr, /owned by 1000:1000 instead of 0:0/);

		// Restore valid pacman archive, then check AppImage tampering and missing pacman.
		writeFileSync(join(directory, names[1]), buildPacmanArchive());
		writeFileSync(join(directory, names[0]), "x".repeat(names[0].length));
		assert.match(verify().stderr, /checksum or size does not match/);
		rmSync(join(directory, names[1]));
		assert.match(verify().stderr, /Expected one \.pacman package/);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("bsdtar shim injects root ownership only when generating mtree metadata", () => {
	const sandbox = mkdtempSync(join(tmpdir(), "lh-bsdtar-test-"));
	const fakeReal = join(sandbox, "real-bsdtar");
	writeFileSync(fakeReal, "#!/bin/sh\nprintf '%s\\n' \"$@\"\n");
	chmodSync(fakeReal, 0o755);
	const { directory, shimPath } = createBsdtarShim(fakeReal);
	try {
		const mtreeRun = spawnSync(shimPath, ["-czf", ".MTREE", "--format=mtree", ".PKGINFO"], { encoding: "utf8" });
		assert.equal(mtreeRun.status, 0);
		assert.deepEqual(mtreeRun.stdout.trim().split("\n"), ["--uid", "0", "--gid", "0", "-czf", ".MTREE", "--format=mtree", ".PKGINFO"]);

		const splitFormatRun = spawnSync(shimPath, ["-czf", ".MTREE", "--format", "mtree", ".PKGINFO"], { encoding: "utf8" });
		assert.equal(splitFormatRun.status, 0);
		assert.deepEqual(splitFormatRun.stdout.trim().split("\n"), ["--uid", "0", "--gid", "0", "-czf", ".MTREE", "--format", "mtree", ".PKGINFO"]);

		const normalRun = spawnSync(shimPath, ["-xf", "archive.tar"], { encoding: "utf8" });
		assert.equal(normalRun.status, 0);
		assert.deepEqual(normalRun.stdout.trim().split("\n"), ["-xf", "archive.tar"]);
	} finally {
		rmSync(directory, { recursive: true, force: true });
		rmSync(sandbox, { recursive: true, force: true });
	}
});
