import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createZstdDecompress, gunzipSync } from "node:zlib";
import { load } from "js-yaml";

function parseTarNumber(block, start, end) {
	if (block[start] & 0x80) {
		let value = block[start] & 0x7f;
		for (let i = start + 1; i < end; i++) value = value * 256 + block[i];
		return value;
	}
	const raw = block.subarray(start, end).toString("ascii").split("\0", 1)[0].trim();
	return raw ? Number.parseInt(raw, 8) : 0;
}

function readTarString(block, start, end) {
	return block.subarray(start, end).toString("utf8").split("\0", 1)[0];
}

function parsePaxRecords(buffer) {
	const records = {};
	const text = buffer.toString("utf8");
	let offset = 0;
	while (offset < text.length) {
		const space = text.indexOf(" ", offset);
		if (space === -1) break;
		const length = Number.parseInt(text.slice(offset, space), 10);
		if (!Number.isFinite(length) || length <= 0) break;
		const record = text.slice(space + 1, offset + length).replace(/\n$/, "");
		const eq = record.indexOf("=");
		if (eq !== -1) records[record.slice(0, eq)] = record.slice(eq + 1);
		offset += length;
	}
	return records;
}

function verifyMtreeOwnership(mtreeText) {
	const lines = mtreeText.split(/\r?\n/);
	const firstLine = lines.find(line => line.trim().length > 0);
	if (firstLine !== "#mtree") {
		throw new Error("Pacman .MTREE header is missing or invalid");
	}
	let defaultUid;
	let defaultGid;
	let entryCount = 0;

	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) continue;
		const tokens = line.split(/\s+/);
		if (tokens[0] === "/set") {
			for (const token of tokens.slice(1)) {
				if (token.startsWith("uid=")) {
					defaultUid = token.slice(4);
					if (defaultUid !== "0") throw new Error(`Pacman .MTREE sets non-root ownership (${token})`);
				} else if (token.startsWith("gid=")) {
					defaultGid = token.slice(4);
					if (defaultGid !== "0") throw new Error(`Pacman .MTREE sets non-root ownership (${token})`);
				}
			}
			continue;
		}
		if (tokens[0] === "/unset") {
			for (const token of tokens.slice(1)) {
				if (token === "all" || token === "uid") defaultUid = undefined;
				if (token === "all" || token === "gid") defaultGid = undefined;
			}
			continue;
		}
		let uid = defaultUid;
		let gid = defaultGid;
		for (const token of tokens.slice(1)) {
			if (token.startsWith("uid=")) uid = token.slice(4);
			else if (token.startsWith("gid=")) gid = token.slice(4);
		}
		if (uid !== "0" || gid !== "0") {
			throw new Error(`Pacman .MTREE entry ${tokens[0]} has ownership ${uid ?? "unset"}:${gid ?? "unset"} instead of 0:0`);
		}
		entryCount++;
	}

	if (!entryCount) {
		throw new Error("Pacman .MTREE contains no entries");
	}
}

async function verifyPacmanOwnership(file) {
	const stream = createReadStream(file).pipe(createZstdDecompress());
	let pending = Buffer.alloc(0);
	let mode = "header";
	let remainingData = 0;
	let remainingPad = 0;
	let captureKind = null;
	let captureChunks = [];
	let globalPax = {};
	let nextPax = null;
	let nextLongName = null;
	let mtreeCompressed = null;
	let sawPkgInfo = false;

	for await (const chunk of stream) {
		pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;

		while (true) {
			if (mode === "header") {
				if (pending.length < 512) break;
				const header = pending.subarray(0, 512);
				pending = pending.subarray(512);
				if (header.every(byte => byte === 0)) continue;

				const typeflag = String.fromCharCode(header[156] || 0x30);
				const headerSize = parseTarNumber(header, 124, 136);
				const headerUid = parseTarNumber(header, 108, 116);
				const headerGid = parseTarNumber(header, 116, 124);
				const rawName = readTarString(header, 0, 100);
				const magic = readTarString(header, 257, 263);
				const prefix = magic.startsWith("ustar") ? readTarString(header, 345, 500) : "";
				const defaultName = prefix ? `${prefix}/${rawName}` : rawName;

				const isMeta = typeflag === "L" || typeflag === "K" || typeflag === "x" || typeflag === "g";
				const pax = isMeta ? null : { ...globalPax, ...(nextPax ?? {}) };
				const size = pax?.size !== undefined ? Number.parseInt(pax.size, 10) : headerSize;
				const entryName = isMeta ? defaultName : (pax?.path ?? nextLongName ?? defaultName);

				if (!isMeta) {
					const uid = pax?.uid !== undefined ? Number.parseInt(pax.uid, 10) : headerUid;
					const gid = pax?.gid !== undefined ? Number.parseInt(pax.gid, 10) : headerGid;
					if (uid !== 0 || gid !== 0) {
						throw new Error(`Pacman archive entry ${entryName} is owned by ${uid}:${gid} instead of 0:0`);
					}
					const normalized = entryName.replace(/^\.\//, "");
					if (normalized === ".PKGINFO") sawPkgInfo = true;
					captureKind = normalized === ".MTREE" ? "mtree" : null;
					nextPax = null;
					nextLongName = null;
				} else {
					captureKind = typeflag === "L" || typeflag === "x" || typeflag === "g" ? typeflag : null;
				}

				captureChunks = [];
				remainingData = size;
				remainingPad = (512 - (size % 512)) % 512;
				mode = remainingData > 0 ? "data" : remainingPad > 0 ? "pad" : "header";
			} else if (mode === "data") {
				if (!pending.length) break;
				const take = Math.min(pending.length, remainingData);
				if (captureKind) captureChunks.push(Buffer.from(pending.subarray(0, take)));
				pending = pending.subarray(take);
				remainingData -= take;
				if (remainingData === 0) {
					const captured = captureKind ? Buffer.concat(captureChunks) : null;
					if (captureKind === "mtree") mtreeCompressed = captured;
					else if (captureKind === "L") nextLongName = captured.toString("utf8").replace(/\0+$/, "");
					else if (captureKind === "x") nextPax = parsePaxRecords(captured);
					else if (captureKind === "g") globalPax = { ...globalPax, ...parsePaxRecords(captured) };
					captureKind = null;
					captureChunks = [];
					mode = remainingPad > 0 ? "pad" : "header";
				}
			} else if (mode === "pad") {
				if (!pending.length) break;
				const take = Math.min(pending.length, remainingPad);
				pending = pending.subarray(take);
				remainingPad -= take;
				if (remainingPad === 0) mode = "header";
			}
		}
	}

	if (!sawPkgInfo) throw new Error("Pacman archive is missing .PKGINFO");
	if (!mtreeCompressed) throw new Error("Pacman archive is missing .MTREE");
	const mtreeText = gunzipSync(mtreeCompressed).toString("utf8");
	verifyMtreeOwnership(mtreeText);
}

const directory = process.argv[2];
if (!directory) throw new Error("Usage: node scripts/verify-linux-release.mjs <directory>");
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const names = await readdir(directory);
const packages = [".AppImage", ".pacman"].map(extension => {
	const matches = names.filter(name => name.endsWith(extension));
	if (matches.length !== 1) throw new Error(`Expected one ${extension} package, found ${matches.length}`);
	return matches[0];
});

const feedName = "latest-linux.yml";
const feed = load(await readFile(join(directory, feedName), "utf8"));
if (feed?.version !== version || !Array.isArray(feed.files) || !feed.files.length) {
	throw new Error("Linux update feed has an invalid version or no files");
}
const entries = new Map();
for (const entry of feed.files) {
	if (!packages.includes(entry?.url) || entries.has(entry.url)) {
		throw new Error(`Update feed references an unexpected or duplicate file: ${entry?.url}`);
	}
	entries.set(entry.url, entry);
}
if (!entries.has(packages[0])) throw new Error("Update feed does not include the AppImage");

// Hash each package once, without holding entire installers in memory.
const checksums = [];
for (const name of [...packages, feedName]) {
	const file = join(directory, name);
	const info = await lstat(file);
	if (!info.isFile() || !info.size || /[\\\r\n]/.test(name)) throw new Error(`Empty or invalid release asset: ${name}`);
	const entry = entries.get(name);
	const sha256 = createHash("sha256");
	const sha512 = entry && createHash("sha512");
	for await (const chunk of createReadStream(file)) {
		sha256.update(chunk);
		sha512?.update(chunk);
	}
	if (entry && (entry.size !== info.size || entry.sha512 !== sha512.digest("base64"))) {
		throw new Error(`Update feed checksum or size does not match ${name}`);
	}
	checksums.push(`${sha256.digest("hex")}  ${name}\n`);
}
await verifyPacmanOwnership(join(directory, packages[1]));
await writeFile(join(directory, "SHA256SUMS"), checksums.join(""));
console.log(`Verified ${checksums.length} Linux release assets for ${version}`);
