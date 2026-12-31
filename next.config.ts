import { readFileSync } from "node:fs";
import type { NextConfig } from "next";
import { MAX_IMPORT_BODY_BYTES } from "./lib/notes-import-limits.ts";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string; homepage: string };

const nextConfig: NextConfig = {
	// Public build metadata only; no new runtime Electron version API.
	env: { LH_VERSION: pkg.version, LH_HOMEPAGE: pkg.homepage },
	// Leave multipart headroom above the 25 MiB file allowance. This is a
	// proxy buffer, not a rejection gate: the import route also bounds reads,
	// validates actual file bytes and handles incomplete multipart bodies.
	experimental: {
		proxyClientMaxBodySize: MAX_IMPORT_BODY_BYTES,
		// GitHub runners are discarded after one build. Keep warm rebuilds locally.
		turbopackFileSystemCacheForBuild: process.env.GITHUB_ACTIONS !== "true",
	},
	// Only the CI desktop job has a sibling running next typegen and full tsc.
	// Next's built-in checker omits test diagnostics. Local builds still run it.
	typescript: { ignoreBuildErrors: process.env.GITHUB_ACTIONS === "true" && process.env.LH_SEPARATE_TYPECHECK === "1" },
	// Electron runs standalone/server.js. build-server.mjs adds public and
	// .next/static, then checks the payload for leaked data and credentials.
	output: "standalone",
	// A generic dist/**/* exclusion also strips runtime files from external
	// packages such as pi-ai. Limit build exclusions to the dev Electron
	// binary and Linux installer outputs. Packaged helpers use process.execPath.
	// The data exclusion also prunes SDK resources in Turbopack, so keep
	// the explicit runtime includes below and the provider smoke test.
	outputFileTracingExcludes: {
		"*": [
			"node_modules/electron/dist/**/*",
			"dist/**/linux-unpacked/**/*",
			"dist/**/*.AppImage",
			"dist/**/*.pacman",
			"**/data/**/*",
			"auth.json",
			"chatgpt-credentials.json*",
			"github-copilot-credentials.json*",
			"xai-credentials.json*",
			".env*",
		],
	},
	// Empirically verified gaps (2026-09-17 standalone smoke): the tracer
	// misses JSON loaded via `import ... with { type: "json" }` attributes —
	// pi-ai's provider catalog (39 JSON files) vanished from the trace and
	// the server 500s on module load. Include the whole data dirs of the
	// runtime-loaded engine packages.
	// pdfjs-dist (sources v0 live smoke, 2026-09-19): its legacy build loads
	// the node fake worker (pdf.worker.mjs) and our standard_fonts dir via
	// runtime-resolved paths — invisible to the tracer. Bundling (without
	// serverExternalPackages below) additionally breaks the worker's
	// import.meta.url resolution inside .next/dev chunks — the live smoke
	// caught it; unit tests run unbundled and never see it.
	outputFileTracingIncludes: {
		"*": [
			// The standalone trace omitted this entire runtime-imported directory
			// in 0.3.0, so importing puppeteer-core failed before browser startup.
			"node_modules/@puppeteer/browsers/lib/browser-data/**/*.js",
			"node_modules/pdfjs-dist/legacy/**/*",
			"node_modules/pdfjs-dist/standard_fonts/**/*",
			"node_modules/pdfjs-dist/wasm/**/*",
			// Wave E (2026-10-10): pdf_render paints via @napi-rs/canvas — its
			// platform binary (@napi-rs/canvas-<platform>-<arch>) is a dynamic
			// optional-dep require the tracer cannot see. Builds run per-OS and
			// npm installs only the current platform's binary, so this glob
			// resolves to exactly one Skia binary per build.
			"node_modules/@napi-rs/canvas-*/**/*",
			// Pi-compatible image resizing runs in an unbundled worker. Photon
			// loads its colocated WASM through Node, also in packaged Electron.
			// Side questions (2026-11-02): the side model's base prompt is read
			// from disk per ask — a directory no agent-composition read names.
			"src/agent/prompts/side-chat/*.md",
			"src/agent/image-processing/*.mjs",
			"src/agent/image-processing/LICENSE",
			"node_modules/@silvia-odwyer/photon-node/**/*",
			// Wave E stage 2: resvg rasterizes visual-maker SVGs natively; same
			// per-platform-binary story as the canvas above (one per build).
			"node_modules/@resvg/resvg-js-*/**/*",
			// Only the unbundled child loads sherpa; its native platform package
			// must remain a real sibling directory of sherpa-onnx-node.
			"src/server/local-stt/*.cjs",
			"node_modules/sherpa-onnx-*/**/*",
			// Disposable built-in SQLite child, outside the server module graph.
			"src/server/session-query/*.cjs",
			"node_modules/@earendil-works/pi-ai/dist/providers/data/**/*",
			// Public native OAuth factories load these flows through variable imports.
			// Electron main uses the same standalone SDK; the offline runtime gate
			// evaluates their real toAuth paths without login or provider requests.
			"node_modules/@earendil-works/pi-ai/dist/auth/oauth/{load,github-copilot,xai,device-code,trusted-url}.js",
			"node_modules/@earendil-works/pi-ai/dist/utils/sleep.js",
			"node_modules/@earendil-works/pi-agent-core/dist/**/*.json",
			// Next 16.3.2 native Turbopack applies unanchored excludes while
			// traversing modules; **/data/**/* still prunes gcp-metadata and
			// its private runtime chain. Includes are applied after traversal.
			// This is the verified GoogleAuth closure, not a general dep copy;
			// the offline native Pi gate must catch future SDK closure changes.
			"node_modules/gcp-metadata/**/*",
			"node_modules/json-bigint/**/*",
			"node_modules/bignumber.js/**/*",
		],
	},
	// Framework-free core lives in src/ (plain TS, imported by routes and CLI alike).
	// The pi engine must stay external: its providers are runtime-loaded Node
	// code (undici streams, catalog data) that breaks when bundled into routes.
	serverExternalPackages: [
		"@earendil-works/pi-ai",
		"@earendil-works/pi-agent-core",
		"pdfjs-dist", // sources v0: bundling breaks its node fake-worker path
		"@napi-rs/canvas", // native binding — bundling breaks the .node require
		"@silvia-odwyer/photon-node", // CJS loads its adjacent WASM from disk
		"@resvg/resvg-js", // native binding — same
	],
};

export default nextConfig;
