import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PATHS } from "../../config.ts";
import type { ExerciseLanguage } from "../core/exercises.ts";

const images = {
	java: "eclipse-temurin:21-jdk-jammy",
	python: "python:3.14-slim",
	javascript: "node:26-bookworm-slim",
	go: "learnharness-go:1.27",
	typescript: "learnharness-typescript:5.6.3",
};
const builds: Partial<Record<ExerciseLanguage, string>> = {
	go: "FROM golang:1.27-bookworm\nRUN GOCACHE=/opt/go-cache go build std\n",
	typescript: "FROM node:26-bookworm-slim\nRUN npm install --global typescript@5.6.3\n",
};
const file = path.join(PATHS.data, "runners.json");
const valid = /^sha256:[a-f0-9]{64}$/;
const docker = promisify(execFile);
async function readPins(): Promise<Record<string, string>> {
	try {
		const pins = JSON.parse(await readFile(file, "utf8"));
		if (!pins || typeof pins !== "object" || Array.isArray(pins)) throw new SyntaxError();
		return pins;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
		if (error instanceof SyntaxError)
			throw new Error("Invalid runners.json. Repair the file in the active data directory.");
		throw error;
	}
}
export async function runtimePin(language: ExerciseLanguage) {
	const pin = (await readPins())[language];
	if (!pin || !valid.test(pin)) throw new Error("Set up this language in Settings → Programming Languages.");
	return pin;
}
async function inspect(image: string) {
	try {
		const id = (
			await docker("docker", ["image", "inspect", "--format", "{{.Id}}", image], { timeout: 10000 })
		).stdout.trim();
		return valid.test(id) ? id : null;
	} catch (error) {
		if (/no such (image|object)/i.test(String(error))) return null;
		throw new Error("Docker is unavailable. Install or start Docker and check access, then retry.");
	}
}
export async function runtimeStatus(language: ExerciseLanguage) {
	const pin = (await readPins())[language];
	if (pin && valid.test(pin) && (await inspect(pin))) return "Ready";
	return (await inspect(images[language])) ? "Available locally" : "Install required";
}
async function configure(language: ExerciseLanguage, install: boolean) {
	const tag = images[language];
	let id = await inspect(tag);
	if (!id && install) {
		const recipe = builds[language];
		const task = docker("docker", recipe ? ["build", "-t", tag, "-"] : ["pull", tag], {
			timeout: 900000,
			maxBuffer: 8 * 1024 * 1024,
		});
		task.child.stdin?.on("error", () => {}).end(recipe);
		await task;
		id = await inspect(tag);
	}
	if (!id) throw new Error("Image missing. Refresh and choose Install.");
	const pins = await readPins();
	pins[language] = id;
	await mkdir(PATHS.data, { recursive: true });
	const temp = file + "." + randomUUID();
	await writeFile(temp, JSON.stringify(pins, null, 2));
	await rename(temp, file);
}
let queue = Promise.resolve();
export async function runtimes(request: Request) {
	const languages = Object.keys(images) as ExerciseLanguage[];
	if (request.method === "POST") {
		if (!request.headers.get("content-type")?.startsWith("application/json"))
			return new Response(null, { status: 415 });
		const body = await request.json().catch(() => null);
		if (!languages.includes(body?.language) || typeof body.install !== "boolean")
			return new Response(null, { status: 400 });
		const task = queue.then(() => configure(body.language, body.install));
		queue = task.catch(() => {});
		try {
			await task;
		} catch (error) {
			return Response.json({ error: String(error).slice(-500) }, { status: 503 });
		}
	}
	return Response.json(
		await Promise.all(
			languages.map(async (language) => {
				try {
					return { language, image: images[language], status: await runtimeStatus(language) };
				} catch (error) {
					return { language, image: images[language], error: (error as Error).message };
				}
			}),
		),
	);
}
