/** Install from the individual plugin lockfiles. SDK peers are provided by
 * the checkout. The desktop CI job only bundles the core runtime code. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { readCoreCatalog } from "./build-core-plugins.mjs";

async function runNode(args, cwd) {
	const child = spawn(process.execPath, args, { cwd, stdio: "inherit" });
	const [status, signal] = await once(child, "close");
	if (status !== 0) throw new Error(`${path.basename(cwd)}: ${path.basename(args[0])} failed (${signal ?? status})`);
}

export async function setupPlugins(root, { coreOnly = false, run = runNode, npm = process.env.npm_execpath } = {}) {
	if (!npm) throw new Error("Run this helper through npm run plugins:setup");
	const source = path.join(root, "plugins");
	const ids = coreOnly ? readCoreCatalog(root) : readdirSync(source, { withFileTypes: true })
		.filter(entry => entry.isDirectory() && existsSync(path.join(source, entry.name, "package.json")))
		.map(entry => entry.name).sort();
	const sdkOutputs = [];
	for (const id of ids) {
		const directory = path.join(source, id);
		if (!existsSync(path.join(directory, "package-lock.json"))) throw new Error(`${id}: package-lock.json is required for reproducible setup`);
		const manifest = JSON.parse(readFileSync(path.join(directory, "package.json"), "utf8"));
		if (!coreOnly && manifest.devDependencies?.["learnharness-plugin-api"] === "file:.sdk") {
			sdkOutputs.push(path.join(directory, ".sdk"));
		}
	}
	if (sdkOutputs.length) await run([path.join(root, "scripts/build-plugin-types.mjs"), ...sdkOutputs], root);

	// Limit concurrent npm processes on small runners. Each writes only its own project.
	const args = [npm, "ci", "--prefer-offline", "--no-audit", "--no-fund", coreOnly ? "--omit=dev" : "--omit=peer"];
	const pending = ids.values();
	async function install() {
		for (const id of pending) {
			console.log(`[plugin-setup] ${id}`);
			await run(args, path.join(source, id));
		}
	}
	await Promise.all([install(), install(), install()]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	if (process.argv.slice(2).some(arg => arg !== "--core-only")) throw new Error("Usage: npm run plugins:setup [-- --core-only]");
	await setupPlugins(path.resolve(import.meta.dirname, ".."), { coreOnly: process.argv.includes("--core-only") });
}
