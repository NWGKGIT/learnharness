"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	forceCollide,
	forceLink,
	forceManyBody,
	forceSimulation,
	forceX,
	forceY,
	type SimulationLinkDatum,
	type SimulationNodeDatum,
} from "d3-force";
import { select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import {
	ArrowUpRightIcon,
	CircleDotIcon,
	Columns2Icon,
	GitMergeIcon,
	LayoutGridIcon,
	MaximizeIcon,
	MinimizeIcon,
	MinusIcon,
	PlusIcon,
	ScanIcon,
	SearchIcon,
	Share2Icon,
	XIcon,
} from "lucide-react";
import { isTypingSurface, noteIdentity, plainNoteExcerpt, type NotePage, type notesGraph } from "@/src/core";
import { ThinSelect } from "@/components/settings/controls";
import { Button } from "@/components/ui/button";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { cn } from "@/lib/utils";

type Graph = ReturnType<typeof notesGraph>;
type GraphLayoutMode = "force" | "radial" | "hierarchy" | "clusters";

const LAYOUT_ORDER: readonly GraphLayoutMode[] = ["force", "radial", "hierarchy", "clusters"];

interface SimNode extends SimulationNodeDatum {
	id: string;
	kind: "note" | "concept";
	label: string;
	pageId?: string;
	conceptKey?: string;
	degree: number;
	radius: number;
	isolated?: boolean;
	concepts?: string[];
	pageIds?: string[];
	x: number;
	y: number;
}

interface SimEdge extends SimulationLinkDatum<SimNode> {
	id: string;
	source: string | SimNode;
	target: string | SimNode;
	noteId: string;
	conceptKey: string;
}

function hashAngle(id: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < id.length; i++) {
		h ^= id.charCodeAt(i);
		h = (h * 0x01000193) >>> 0;
	}
	return ((h >>> 0) / 0xffffffff) * Math.PI * 2;
}

const MIN_SCALE = 0.35;
const MAX_SCALE = 3;

export function NotesGraph({
	graph,
	pages,
	selectedNoteId = null,
	onSelect,
}: {
	graph: Graph;
	pages?: NotePage[];
	selectedNoteId?: string | null;
	onSelect: (id: string) => void;
}) {
	const containerRef = useRef<HTMLElement>(null);
	const svgRef = useRef<SVGSVGElement>(null);
	const searchInputRef = useRef<HTMLInputElement>(null);
	const zoomBehaviorRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
	const transformRef = useRef<ZoomTransform>(zoomIdentity);
	const fitAnimRef = useRef<number | null>(null);
	const hasFittedOnceRef = useRef(false);

	const [layoutMode, setLayoutMode] = useState<GraphLayoutMode>("force");
	const [transform, setTransform] = useState<ZoomTransform>(() => zoomIdentity);
	const [viewportSize, setViewportSize] = useState({ width: 900, height: 560 });
	const [fullscreen, setFullscreen] = useState(false);
	const [viewError, setViewError] = useState("");
	const [search, setSearch] = useState("");
	const [conceptFilter, setConceptFilter] = useState("__all__");
	const [hoveredId, setHoveredId] = useState<string | null>(null);
	const [focusedId, setFocusedId] = useState<string | null>(null);

	const pageById = useMemo(() => {
		const map = new Map<string, NotePage>();
		for (const page of pages ?? []) map.set(page.id, page);
		return map;
	}, [pages]);

	// Build bipartite graph layout (force-directed or deterministic preset).
	const layout = useMemo(() => {
		const conceptsByKey = new Map<string, { key: string; label: string; pageIds: Set<string> }>();
		const conceptsByPage = new Map<string, string[]>();

		for (const node of graph.nodes) {
			const key = noteIdentity(node.label);
			const entry = conceptsByKey.get(key) ?? { key, label: node.label, pageIds: new Set<string>() };
			entry.pageIds.add(node.pageId);
			conceptsByKey.set(key, entry);

			const list = conceptsByPage.get(node.pageId) ?? [];
			if (!list.some((existing) => noteIdentity(existing) === key)) list.push(node.label);
			conceptsByPage.set(node.pageId, list);
		}

		const sharedConcepts = [...conceptsByKey.values()]
			.filter((entry) => entry.pageIds.size > 1)
			.sort((a, b) => b.pageIds.size - a.pageIds.size || a.label.localeCompare(b.label));

		const sharedConceptIndexByKey = new Map<string, number>();
		sharedConcepts.forEach((concept, idx) => sharedConceptIndexByKey.set(concept.key, idx));

		const sharedKeysByNote = new Map<string, string[]>();
		const connectedNoteIds = new Set<string>();
		for (const concept of sharedConcepts) {
			for (const pid of concept.pageIds) {
				connectedNoteIds.add(pid);
				const list = sharedKeysByNote.get(pid) ?? [];
				list.push(concept.key);
				sharedKeysByNote.set(pid, list);
			}
		}

		const connectedNotes = graph.clusters.filter((cluster) => connectedNoteIds.has(cluster.id));
		const isolatedNotes = graph.clusters.filter((cluster) => !connectedNoteIds.has(cluster.id));

		const nodes: SimNode[] = [];
		const edges: SimEdge[] = [];
		const sectionLabels: Array<{ text: string; x: number; y: number }> = [];

		for (const concept of sharedConcepts) {
			for (const pageId of concept.pageIds) {
				edges.push({
					id: `${pageId}::${concept.key}`,
					source: `note:${pageId}`,
					target: `concept:${concept.key}`,
					noteId: pageId,
					conceptKey: concept.key,
				});
			}
		}

		const makeConnectedNoteNode = (cluster: Graph["clusters"][number], x: number, y: number): SimNode => {
			const sharedCount = sharedKeysByNote.get(cluster.id)?.length ?? 0;
			return {
				id: `note:${cluster.id}`,
				kind: "note",
				label: cluster.label,
				pageId: cluster.id,
				degree: sharedCount,
				radius: Math.min(18, 11 + Math.sqrt(sharedCount) * 2.2),
				concepts: conceptsByPage.get(cluster.id) ?? [],
				x,
				y,
			};
		};

		const makeConceptNode = (
			concept: { key: string; label: string; pageIds: Set<string> },
			x: number,
			y: number,
		): SimNode => ({
			id: `concept:${concept.key}`,
			kind: "concept",
			label: concept.label,
			conceptKey: concept.key,
			degree: concept.pageIds.size,
			radius: Math.min(10, 5.5 + Math.sqrt(concept.pageIds.size) * 1.4),
			pageIds: [...concept.pageIds],
			x,
			y,
		});

		const makeIsolatedNoteNode = (cluster: Graph["clusters"][number], x: number, y: number): SimNode => ({
			id: `note:${cluster.id}`,
			kind: "note",
			label: cluster.label,
			pageId: cluster.id,
			degree: 0,
			radius: 11,
			isolated: true,
			concepts: conceptsByPage.get(cluster.id) ?? [],
			x,
			y,
		});

		const placeIsolatedGrid = (startY: number, centerX = 0, maxCols = 6, colSpacing = 156, rowSpacing = 88) => {
			if (isolatedNotes.length === 0) return;
			const cols = Math.max(1, Math.min(maxCols, isolatedNotes.length));
			isolatedNotes.forEach((cluster, index) => {
				const row = Math.floor(index / cols);
				const col = index % cols;
				const rowCount = Math.min(cols, isolatedNotes.length - row * cols);
				const rowWidth = (rowCount - 1) * colSpacing;
				nodes.push(
					makeIsolatedNoteNode(
						cluster,
						centerX + col * colSpacing - rowWidth / 2,
						startY + row * rowSpacing,
					),
				);
			});
		};

		if (layoutMode === "force") {
			// Seed connected notes & shared concept hubs in a deterministic circle.
			const coreRadius = Math.max(120, Math.sqrt(connectedNotes.length + sharedConcepts.length) * 44);
			for (const cluster of connectedNotes) {
				const angle = hashAngle(cluster.id);
				nodes.push(
					makeConnectedNoteNode(
						cluster,
						Math.cos(angle) * coreRadius * 0.75,
						Math.sin(angle) * coreRadius * 0.75,
					),
				);
			}

			for (const concept of sharedConcepts) {
				const angle = hashAngle(`concept:${concept.key}`);
				nodes.push(
					makeConceptNode(
						concept,
						Math.cos(angle) * coreRadius * 0.45,
						Math.sin(angle) * coreRadius * 0.45,
					),
				);
			}

			if (nodes.length > 0) {
				const sim = forceSimulation<SimNode>(nodes)
					.force(
						"link",
						forceLink<SimNode, SimEdge>(edges)
							.id((d) => d.id)
							.distance(92)
							.strength(0.65),
					)
					.force("charge", forceManyBody<SimNode>().strength((d) => (d.kind === "note" ? -520 : -260)))
					.force("collide", forceCollide<SimNode>((d) => (d.kind === "note" ? d.radius + 64 : d.radius + 36)))
					.force("x", forceX<SimNode>(0).strength(0.06))
					.force("y", forceY<SimNode>(0).strength(0.06))
					.stop();
				for (let i = 0; i < 180; i++) sim.tick();
				sim.stop();
			}

			if (isolatedNotes.length > 0) {
				let maxCoreY = 0;
				for (const node of nodes) maxCoreY = Math.max(maxCoreY, node.y + 44);
				const cols = Math.max(2, Math.min(6, Math.ceil(Math.sqrt(isolatedNotes.length * 1.6))));
				const rowSpacing = 88;
				const startY =
					nodes.length > 0 ? maxCoreY + 72 : -((Math.ceil(isolatedNotes.length / cols) - 1) * rowSpacing) / 2;
				placeIsolatedGrid(startY, 0, cols, 156, rowSpacing);
			}
		} else if (layoutMode === "radial") {
			const conceptAngle = new Map<string, number>();
			const innerR = sharedConcepts.length <= 1 ? 0 : Math.max(110, sharedConcepts.length * 26);

			sharedConcepts.forEach((concept, idx) => {
				const angle =
					sharedConcepts.length <= 1 ? -Math.PI / 2 : -Math.PI / 2 + (idx / sharedConcepts.length) * Math.PI * 2;
				conceptAngle.set(concept.key, angle);
				const x = sharedConcepts.length <= 1 ? 0 : Math.cos(angle) * innerR;
				const y = sharedConcepts.length <= 1 ? 0 : Math.sin(angle) * innerR;
				nodes.push(makeConceptNode(concept, x, y));
			});

			const outerR =
				connectedNotes.length > 0
					? Math.max(innerR + 200, (connectedNotes.length * 145) / (Math.PI * 2))
					: 0;

			if (connectedNotes.length > 0) {
				const sortedConnected = connectedNotes.slice().sort((a, b) => {
					const keysA = sharedKeysByNote.get(a.id) ?? [];
					const keysB = sharedKeysByNote.get(b.id) ?? [];
					const primaryA = keysA[0] ? (conceptAngle.get(keysA[0]) ?? 0) : 0;
					const primaryB = keysB[0] ? (conceptAngle.get(keysB[0]) ?? 0) : 0;
					if (primaryA !== primaryB) return primaryA - primaryB;
					const avgA =
						keysA.reduce((sum, key) => sum + (conceptAngle.get(key) ?? 0), 0) / Math.max(1, keysA.length);
					const avgB =
						keysB.reduce((sum, key) => sum + (conceptAngle.get(key) ?? 0), 0) / Math.max(1, keysB.length);
					if (Math.abs(avgA - avgB) > 1e-6) return avgA - avgB;
					return a.label.localeCompare(b.label);
				});

				// Offset start angle slightly so the first concept's primary notes straddle its angle.
				const firstKey = sharedConcepts[0]?.key;
				const firstGroupSize = firstKey
					? sortedConnected.filter((note) => sharedKeysByNote.get(note.id)?.[0] === firstKey).length
					: 0;
				const step = (Math.PI * 2) / sortedConnected.length;
				const startAngle = -Math.PI / 2 - ((Math.max(1, firstGroupSize) - 1) * step) / 2;

				sortedConnected.forEach((cluster, idx) => {
					const angle = startAngle + idx * step;
					nodes.push(makeConnectedNoteNode(cluster, Math.cos(angle) * outerR, Math.sin(angle) * outerR));
				});
			}

			if (isolatedNotes.length > 0) {
				if (connectedNotes.length === 0) {
					if (isolatedNotes.length === 1) {
						nodes.push(makeIsolatedNoteNode(isolatedNotes[0]!, 0, 0));
					} else {
						const ringR = Math.max(120, (isolatedNotes.length * 140) / (Math.PI * 2));
						isolatedNotes.forEach((cluster, idx) => {
							const angle = -Math.PI / 2 + (idx / isolatedNotes.length) * Math.PI * 2;
							nodes.push(makeIsolatedNoteNode(cluster, Math.cos(angle) * ringR, Math.sin(angle) * ringR));
						});
					}
				} else {
					const maxPerArc = 10;
					const baseArcR = outerR + 175;
					const arcRows = Math.ceil(isolatedNotes.length / maxPerArc);
					for (let row = 0; row < arcRows; row++) {
						const slice = isolatedNotes.slice(row * maxPerArc, (row + 1) * maxPerArc);
						const arcR = baseArcR + row * 110;
						const desiredStep = 165 / arcR;
						const maxSpan = Math.PI * 0.86;
						const step = slice.length <= 1 ? 0 : Math.min(desiredStep, maxSpan / (slice.length - 1));
						const startAngle = Math.PI / 2 - ((slice.length - 1) * step) / 2;
						slice.forEach((cluster, idx) => {
							const angle = startAngle + idx * step;
							nodes.push(makeIsolatedNoteNode(cluster, Math.cos(angle) * arcR, Math.sin(angle) * arcR));
						});
					}
				}
			}
		} else if (layoutMode === "hierarchy") {
			const conceptStep = 76;
			const noteStep = 76;
			const conceptH = Math.max(0, (sharedConcepts.length - 1) * conceptStep);
			const noteH = Math.max(0, (connectedNotes.length - 1) * noteStep);

			sharedConcepts.forEach((concept, idx) => {
				nodes.push(makeConceptNode(concept, -260, idx * conceptStep - conceptH / 2));
			});

			const sortedConnected = connectedNotes.slice().sort((a, b) => {
				const keysA = sharedKeysByNote.get(a.id) ?? [];
				const keysB = sharedKeysByNote.get(b.id) ?? [];
				const idxA = keysA[0] ? (sharedConceptIndexByKey.get(keysA[0]) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
				const idxB = keysB[0] ? (sharedConceptIndexByKey.get(keysB[0]) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
				if (idxA !== idxB) return idxA - idxB;
				if (keysB.length !== keysA.length) return keysB.length - keysA.length;
				return a.label.localeCompare(b.label);
			});

			sortedConnected.forEach((cluster, idx) => {
				nodes.push(makeConnectedNoteNode(cluster, 220, idx * noteStep - noteH / 2));
			});

			if (isolatedNotes.length > 0) {
				const hasCore = sharedConcepts.length > 0 || connectedNotes.length > 0;
				const maxColY = Math.max(conceptH / 2, noteH / 2);
				const startY = hasCore ? maxColY + 116 : 0;
				const centerX = hasCore ? -20 : 0;
				placeIsolatedGrid(startY, centerX, 6, 164, 88);
			}
		} else {
			// "clusters": group connected notes by primary shared concept into a balanced grid.
			const bucketByKey = new Map<string, Array<Graph["clusters"][number]>>();
			for (const cluster of connectedNotes) {
				const primaryKey = sharedKeysByNote.get(cluster.id)?.[0];
				if (!primaryKey) continue;
				const list = bucketByKey.get(primaryKey) ?? [];
				list.push(cluster);
				bucketByKey.set(primaryKey, list);
			}

			const primaryClusters = sharedConcepts
				.filter((concept) => (bucketByKey.get(concept.key)?.length ?? 0) > 0)
				.map((concept) => {
					const members = (bucketByKey.get(concept.key) ?? []).slice().sort((a, b) => a.label.localeCompare(b.label));
					const cols = Math.min(3, Math.max(1, members.length));
					const rows = Math.ceil(members.length / cols);
					const width = Math.max(200, (cols - 1) * 148 + 150);
					const height = 92 + (rows - 1) * 84 + 64;
					return { concept, members, cols, width, height };
				});

			const secondaryConcepts = sharedConcepts.filter((concept) => (bucketByKey.get(concept.key)?.length ?? 0) === 0);

			let bottomY = 0;

			if (primaryClusters.length > 0) {
				const gridCols = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(primaryClusters.length))));
				const gridRows = Math.ceil(primaryClusters.length / gridCols);
				const colWidths = Array.from({ length: gridCols }, () => 0);
				const rowHeights = Array.from({ length: gridRows }, () => 0);

				primaryClusters.forEach((cell, idx) => {
					const r = Math.floor(idx / gridCols);
					const c = idx % gridCols;
					colWidths[c] = Math.max(colWidths[c]!, cell.width);
					rowHeights[r] = Math.max(rowHeights[r]!, cell.height);
				});

				const gapX = 72;
				const gapY = 64;
				const totalW = colWidths.reduce((sum, w) => sum + w, 0) + Math.max(0, gridCols - 1) * gapX;
				const totalH = rowHeights.reduce((sum, h) => sum + h, 0) + Math.max(0, gridRows - 1) * gapY;

				const colLefts: number[] = [];
				let cursorX = -totalW / 2;
				for (let c = 0; c < gridCols; c++) {
					colLefts.push(cursorX);
					cursorX += colWidths[c]! + gapX;
				}

				const rowTops: number[] = [];
				let cursorY = -totalH / 2;
				for (let r = 0; r < gridRows; r++) {
					rowTops.push(cursorY);
					cursorY += rowHeights[r]! + gapY;
				}

				primaryClusters.forEach((cell, idx) => {
					const r = Math.floor(idx / gridCols);
					const c = idx % gridCols;
					const cx = colLefts[c]! + colWidths[c]! / 2;
					const topY = rowTops[r]!;

					nodes.push(makeConceptNode(cell.concept, cx, topY));

					cell.members.forEach((member, mIdx) => {
						const mRow = Math.floor(mIdx / cell.cols);
						const mCol = mIdx % cell.cols;
						const rowCount = Math.min(cell.cols, cell.members.length - mRow * cell.cols);
						const rowW = (rowCount - 1) * 148;
						const nx = cx + mCol * 148 - rowW / 2;
						const ny = topY + 92 + mRow * 84;
						nodes.push(makeConnectedNoteNode(member, nx, ny));
						bottomY = Math.max(bottomY, ny + 36);
					});
				});
			}

			if (secondaryConcepts.length > 0) {
				const bridgeY = primaryClusters.length > 0 ? bottomY + 64 : 0;
				const spacing = 148;
				const totalBridgeW = (secondaryConcepts.length - 1) * spacing;
				secondaryConcepts.forEach((concept, idx) => {
					nodes.push(makeConceptNode(concept, idx * spacing - totalBridgeW / 2, bridgeY));
				});
				bottomY = bridgeY + 36;
			}

			if (isolatedNotes.length > 0) {
				const hasClusters = primaryClusters.length > 0 || secondaryConcepts.length > 0;
				const startY = hasClusters ? bottomY + 104 : 0;
				if (hasClusters) {
					sectionLabels.push({ text: "Unlinked", x: 0, y: startY - 46 });
				}
				placeIsolatedGrid(startY, 0, 6, 160, 88);
			}
		}

		// Compute bounding box and adjacency map.
		const neighbors = new Map<string, Set<string>>();
		for (const node of nodes) neighbors.set(node.id, new Set([node.id]));
		const resolvedEdges: Array<{ id: string; source: SimNode; target: SimNode; noteId: string; conceptKey: string }> = [];
		const nodeMap = new Map(nodes.map((node) => [node.id, node]));
		for (const edge of edges) {
			const src = typeof edge.source === "string" ? nodeMap.get(edge.source) : edge.source;
			const tgt = typeof edge.target === "string" ? nodeMap.get(edge.target) : edge.target;
			if (!src || !tgt) continue;
			resolvedEdges.push({ id: edge.id, source: src, target: tgt, noteId: edge.noteId, conceptKey: edge.conceptKey });
			neighbors.get(src.id)?.add(tgt.id);
			neighbors.get(tgt.id)?.add(src.id);
		}

		let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
		for (const node of nodes) {
			minX = Math.min(minX, node.x - 90);
			maxX = Math.max(maxX, node.x + 90);
			minY = Math.min(minY, node.y - 48);
			maxY = Math.max(maxY, node.y + 64);
		}
		if (!Number.isFinite(minX)) {
			minX = -200; maxX = 200; minY = -140; maxY = 140;
		}

		return {
			nodes,
			nodeMap,
			edges: resolvedEdges,
			neighbors,
			sharedConcepts,
			sectionLabels,
			noteCount: graph.clusters.length,
			isolatedCount: isolatedNotes.length,
			bounds: { minX, maxX, minY, maxY },
		};
	}, [graph, layoutMode]);

	const hasNotes = layout.noteCount > 0;

	// Measure viewport size cleanly.
	useEffect(() => {
		const el = svgRef.current;
		if (!el) return;
		const update = () => {
			const rect = el.getBoundingClientRect();
			if (rect.width > 0 && rect.height > 0) setViewportSize({ width: rect.width, height: rect.height });
		};
		update();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(update);
		observer.observe(el);
		return () => observer.disconnect();
	}, [hasNotes]);

	const computeFitTransform = useCallback(
		(width: number, height: number): ZoomTransform => {
			const { minX, maxX, minY, maxY } = layout.bounds;
			const bw = Math.max(160, maxX - minX);
			const bh = Math.max(120, maxY - minY);
			const pad = 48;
			const scale = Math.max(
				MIN_SCALE,
				Math.min(1.25, (width - pad * 2) / bw, (height - pad * 2) / bh),
			);
			const cx = (minX + maxX) / 2;
			const cy = (minY + maxY) / 2;
			return zoomIdentity.translate(width / 2 - cx * scale, height / 2 - cy * scale).scale(scale);
		},
		[layout.bounds],
	);

	const animateToTransform = useCallback((target: ZoomTransform, animate: boolean) => {
		const svgEl = svgRef.current;
		const behavior = zoomBehaviorRef.current;
		if (!svgEl || !behavior) return;

		if (fitAnimRef.current !== null) {
			cancelAnimationFrame(fitAnimRef.current);
			fitAnimRef.current = null;
		}

		const reducedMotion =
			typeof window !== "undefined" &&
			typeof window.matchMedia === "function" &&
			window.matchMedia("(prefers-reduced-motion: reduce)").matches;

		if (!animate || reducedMotion) {
			select(svgEl).call(behavior.transform, target);
			return;
		}

		const from = transformRef.current;
		const duration = 220;
		const start = performance.now();

		const step = (now: number) => {
			const raw = Math.min(1, (now - start) / duration);
			const eased = 1 - Math.pow(1 - raw, 3);
			const next = zoomIdentity
				.translate(from.x + (target.x - from.x) * eased, from.y + (target.y - from.y) * eased)
				.scale(from.k + (target.k - from.k) * eased);
			select(svgEl).call(behavior.transform, next);
			if (raw < 1) {
				fitAnimRef.current = requestAnimationFrame(step);
			} else {
				fitAnimRef.current = null;
			}
		};

		fitAnimRef.current = requestAnimationFrame(step);
	}, []);

	// Attach d3-zoom with scroll-safe filter (wheel zooms only on Ctrl/Meta or pinch; drag always pans).
	useEffect(() => {
		const svgEl = svgRef.current;
		if (!svgEl) return;
		const behavior = zoom<SVGSVGElement, unknown>()
			.scaleExtent([MIN_SCALE, MAX_SCALE])
			.filter((event: Event) => {
				if (event.type === "wheel") {
					const we = event as WheelEvent;
					return we.ctrlKey || we.metaKey;
				}
				if (event.type === "mousedown" || event.type === "pointerdown") {
					const me = event as MouseEvent;
					return me.button === 0;
				}
				return true;
			})
			.on("start", (event) => {
				if (event.sourceEvent && fitAnimRef.current !== null) {
					cancelAnimationFrame(fitAnimRef.current);
					fitAnimRef.current = null;
				}
			})
			.on("zoom", (event) => {
				transformRef.current = event.transform;
				setTransform(event.transform);
			});

		zoomBehaviorRef.current = behavior;
		const selection = select(svgEl);
		selection.call(behavior);
		return () => {
			if (fitAnimRef.current !== null) {
				cancelAnimationFrame(fitAnimRef.current);
				fitAnimRef.current = null;
			}
			selection.on(".zoom", null);
		};
	}, [hasNotes]);

	// Fit camera on mount and smoothly refit whenever layout preset or graph bounds change.
	useEffect(() => {
		const svgEl = svgRef.current;
		if (!svgEl || !zoomBehaviorRef.current) return;
		const rect = svgEl.getBoundingClientRect();
		const target = computeFitTransform(rect.width || viewportSize.width, rect.height || viewportSize.height);
		const shouldAnimate = hasFittedOnceRef.current;
		hasFittedOnceRef.current = true;
		animateToTransform(target, shouldAnimate);
	}, [computeFitTransform, animateToTransform, hasNotes]);

	const fitToView = useCallback(() => {
		const svgEl = svgRef.current;
		if (!svgEl || !zoomBehaviorRef.current) return;
		const rect = svgEl.getBoundingClientRect();
		const target = computeFitTransform(rect.width || viewportSize.width, rect.height || viewportSize.height);
		animateToTransform(target, true);
	}, [computeFitTransform, viewportSize, animateToTransform]);

	const zoomBy = useCallback((factor: number) => {
		const svgEl = svgRef.current;
		const behavior = zoomBehaviorRef.current;
		if (!svgEl || !behavior) return;
		select(svgEl).call(behavior.scaleBy, factor);
	}, []);

	const panBy = useCallback((dx: number, dy: number) => {
		const svgEl = svgRef.current;
		const behavior = zoomBehaviorRef.current;
		if (!svgEl || !behavior) return;
		select(svgEl).call(behavior.translateBy, dx / transform.k, dy / transform.k);
	}, [transform.k]);

	useEffect(() => {
		const onFsChange = () => setFullscreen(document.fullscreenElement === containerRef.current);
		document.addEventListener("fullscreenchange", onFsChange);
		return () => document.removeEventListener("fullscreenchange", onFsChange);
	}, []);

	const toggleFullscreen = useCallback(async () => {
		try {
			setViewError("");
			if (document.fullscreenElement === containerRef.current) await document.exitFullscreen();
			else await containerRef.current?.requestFullscreen();
		} catch {
			setViewError("Fullscreen is unavailable in this browser.");
		}
	}, []);

	// Graph keyboard shortcuts: 1-4 layout presets, / focus search, f toggle fullscreen, 0 fit to view.
	useEffect(() => {
		if (!hasNotes) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented) return;
			if (isTypingSurface(event) || event.metaKey || event.ctrlKey || event.altKey) return;
			if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;

			if (event.key === "/") {
				event.preventDefault();
				searchInputRef.current?.focus();
				searchInputRef.current?.select();
				return;
			}

			if (event.shiftKey) return;

			const lower = event.key.toLowerCase();
			if (lower === "f") {
				event.preventDefault();
				void toggleFullscreen();
				return;
			}

			if (event.key === "0") {
				event.preventDefault();
				fitToView();
				return;
			}

			const presetIndex = Number(event.key) - 1;
			if (presetIndex >= 0 && presetIndex < LAYOUT_ORDER.length) {
				event.preventDefault();
				setLayoutMode(LAYOUT_ORDER[presetIndex]!);
			}
		};

		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [hasNotes, toggleFullscreen, fitToView]);

	const openNote = (pageId: string) => {
		if (document.fullscreenElement === containerRef.current) void document.exitFullscreen();
		onSelect(pageId);
	};

	// Filtering & neighborhood highlighting.
	const activeFocusId = hoveredId ?? focusedId;
	const filterMatches = useMemo(() => {
		const q = search.trim().toLocaleLowerCase();
		const hasConcept = conceptFilter !== "__all__";
		if (!q && !hasConcept) return null;

		const matched = new Set<string>();
		for (const node of layout.nodes) {
			if (hasConcept) {
				if (node.kind === "concept" && node.conceptKey === conceptFilter) {
					matched.add(node.id);
					for (const neighbor of layout.neighbors.get(node.id) ?? []) matched.add(neighbor);
				}
			} else if (q) {
				const labelHit = node.label.toLocaleLowerCase().includes(q);
				const conceptHit = node.concepts?.some((c) => c.toLocaleLowerCase().includes(q)) ?? false;
				if (labelHit || conceptHit) {
					matched.add(node.id);
					for (const neighbor of layout.neighbors.get(node.id) ?? []) matched.add(neighbor);
				}
			}
		}
		if (hasConcept && q) {
			const refined = new Set<string>();
			for (const id of matched) {
				const node = layout.nodeMap.get(id);
				if (!node) continue;
				const labelHit = node.label.toLocaleLowerCase().includes(q);
				const conceptHit = node.concepts?.some((c) => c.toLocaleLowerCase().includes(q)) ?? false;
				if (labelHit || conceptHit || node.conceptKey === conceptFilter) refined.add(id);
			}
			return refined;
		}
		return matched;
	}, [search, conceptFilter, layout]);

	const activeNeighborhood = useMemo(() => {
		if (!activeFocusId) return null;
		return layout.neighbors.get(activeFocusId) ?? new Set([activeFocusId]);
	}, [activeFocusId, layout]);

	const focusedNode = focusedId ? layout.nodeMap.get(focusedId) ?? null : null;
	const focusedPage = focusedNode?.pageId ? pageById.get(focusedNode.pageId) ?? null : null;

	const conceptOptions = useMemo(
		() => [
			{ value: "__all__", label: `All concepts (${layout.sharedConcepts.length})` },
			...layout.sharedConcepts.map((concept) => ({
				value: concept.key,
				label: `${concept.label} (${concept.pageIds.size})`,
			})),
		],
		[layout.sharedConcepts],
	);

	if (!layout.noteCount) {
		return (
			<div className="flex h-full min-h-80 flex-col items-center justify-center rounded-xl border border-dashed border-border/70 p-8 text-center">
				<GitMergeIcon className="mb-3 size-7 text-muted-foreground/50" aria-hidden="true" />
				<p className="font-ui text-sm font-medium text-foreground">No notes to map yet</p>
				<p className="mt-1 max-w-xs font-prose text-sm text-muted-foreground">
					Create or organize notes to see shared concepts connect across your library.
				</p>
			</div>
		);
	}

	return (
		<section
			ref={containerRef}
			aria-label="Notes concept graph"
			className="relative flex h-full min-h-96 flex-1 flex-col overflow-hidden bg-background"
		>
			{/* Floating top-left search, layout presets & concept filter chrome (matches Knowledge Graph aesthetic) */}
			<div className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[calc(100%-10rem)] flex-wrap items-center gap-2">
				<div className="pointer-events-auto flex items-center gap-1.5 rounded-xl border border-border/80 bg-card/90 px-2.5 py-1.5 shadow-sm backdrop-blur">
					<SearchIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
					<input
						ref={searchInputRef}
						type="search"
						aria-label="Filter graph"
						placeholder="Find note or concept… (/)"
						title="Filter graph (/)"
						value={search}
						onChange={(event) => setSearch(event.target.value)}
						className="w-36 bg-transparent font-ui text-xs text-foreground placeholder:text-muted-foreground/70 sm:w-44"
					/>
					{search && (
						<button
							type="button"
							aria-label="Clear graph search"
							onClick={() => setSearch("")}
							className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
						>
							<XIcon className="size-3" />
						</button>
					)}
				</div>
				<div className="pointer-events-auto rounded-xl border border-border/80 bg-card/90 p-1 shadow-sm backdrop-blur">
					<SegmentedTabs
						label="Graph layout"
						size="xs"
						value={layoutMode}
						onChange={setLayoutMode}
						className="border-0 bg-transparent p-0"
						options={[
							{
								value: "force",
								label: (
									<span className="inline-flex items-center gap-1" title="Force layout (1)">
										<Share2Icon className="size-3" aria-hidden="true" />
										<span className="sr-only md:not-sr-only">Force</span>
									</span>
								),
							},
							{
								value: "radial",
								label: (
									<span className="inline-flex items-center gap-1" title="Radial layout (2)">
										<CircleDotIcon className="size-3" aria-hidden="true" />
										<span className="sr-only md:not-sr-only">Radial</span>
									</span>
								),
							},
							{
								value: "hierarchy",
								label: (
									<span className="inline-flex items-center gap-1" title="Hierarchy layout (3)">
										<Columns2Icon className="size-3" aria-hidden="true" />
										<span className="sr-only md:not-sr-only">Hierarchy</span>
									</span>
								),
							},
							{
								value: "clusters",
								label: (
									<span className="inline-flex items-center gap-1" title="Clusters layout (4)">
										<LayoutGridIcon className="size-3" aria-hidden="true" />
										<span className="sr-only md:not-sr-only">Clusters</span>
									</span>
								),
							},
						]}
					/>
				</div>
				{layout.sharedConcepts.length > 0 && (
					<div className="pointer-events-auto rounded-xl border border-border/80 bg-card/90 p-1 shadow-sm backdrop-blur">
						<ThinSelect
							ariaLabel="Filter by shared concept"
							value={conceptFilter}
							options={conceptOptions}
							onChange={(next) => {
								setConceptFilter(next);
								if (next !== "__all__") setFocusedId(`concept:${next}`);
							}}
							className="max-w-48 border-0 bg-transparent"
						/>
					</div>
				)}
				{focusedNode && (
					<Button
						type="button"
						size="xs"
						variant="outline"
						className="pointer-events-auto rounded-xl bg-card/90 backdrop-blur"
						onClick={() => setFocusedId(null)}
					>
						Clear focus
					</Button>
				)}
			</div>

			{/* Floating top-right zoom & view controls */}
			<div
				aria-label="Graph controls"
				className="absolute right-3 top-3 z-10 flex items-center gap-0.5 rounded-xl border border-border/80 bg-card/90 p-1 shadow-sm backdrop-blur"
			>
				<Button type="button" size="icon-xs" variant="ghost" aria-label="Zoom out" title="Zoom out (-)" onClick={() => zoomBy(0.8)}>
					<MinusIcon className="size-3.5" />
				</Button>
				<span className="min-w-10 text-center font-ui text-[11px] text-muted-foreground tabular-nums">
					{Math.round(transform.k * 100)}%
				</span>
				<Button type="button" size="icon-xs" variant="ghost" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoomBy(1.25)}>
					<PlusIcon className="size-3.5" />
				</Button>
				<Button type="button" size="icon-xs" variant="ghost" aria-label="Fit graph to view" title="Fit to view (0)" onClick={fitToView}>
					<ScanIcon className="size-3.5" />
				</Button>
				<Button
					type="button"
					size="icon-xs"
					variant="ghost"
					aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
					title={fullscreen ? "Exit fullscreen (F)" : "Fullscreen (F)"}
					onClick={() => void toggleFullscreen()}
				>
					{fullscreen ? <MinimizeIcon className="size-3.5" /> : <MaximizeIcon className="size-3.5" />}
				</Button>
			</div>

			{viewError && (
				<p role="status" className="absolute left-3 top-14 z-10 rounded-md border border-border bg-card px-2.5 py-1 text-xs text-muted-foreground">
					{viewError}
				</p>
			)}

			{/* Interactive SVG Force Graph */}
			<svg
				ref={svgRef}
				tabIndex={0}
				aria-label="Interactive notes graph canvas. Use plus and minus to zoom, arrow keys to pan, and zero to fit."
				className="h-full w-full flex-1 cursor-grab select-none active:cursor-grabbing"
				onClick={(event) => {
					if (event.target === svgRef.current) setFocusedId(null);
				}}
				onKeyDown={(event) => {
					if (event.target !== event.currentTarget) return;
					if (event.key === "+" || event.key === "=") {
						event.preventDefault();
						zoomBy(1.2);
					} else if (event.key === "-") {
						event.preventDefault();
						zoomBy(0.82);
					} else if (event.key === "0") {
						event.preventDefault();
						fitToView();
					} else if (event.key === "Escape") {
						setFocusedId(null);
					} else if (event.key === "ArrowLeft") {
						event.preventDefault();
						panBy(48, 0);
					} else if (event.key === "ArrowRight") {
						event.preventDefault();
						panBy(-48, 0);
					} else if (event.key === "ArrowUp") {
						event.preventDefault();
						panBy(0, 48);
					} else if (event.key === "ArrowDown") {
						event.preventDefault();
						panBy(0, -48);
					}
				}}
			>
				<g transform={`translate(${transform.x},${transform.y}) scale(${transform.k})`}>
					{/* Optional subtle group captions (e.g. Unlinked row in Clusters preset) */}
					{layout.sectionLabels.map((caption) => (
						<text
							key={caption.text}
							x={caption.x}
							y={caption.y}
							textAnchor="middle"
							className="pointer-events-none select-none fill-muted-foreground/70 font-ui text-[10px] uppercase tracking-wider"
						>
							{caption.text}
						</text>
					))}

					{/* Hairline edges */}
					<g>
						{layout.edges.map((edge) => {
							const inFilter =
								!filterMatches || (filterMatches.has(edge.source.id) && filterMatches.has(edge.target.id));
							const inFocus =
								!activeNeighborhood ||
								(activeNeighborhood.has(edge.source.id) && activeNeighborhood.has(edge.target.id));
							const highlighted = Boolean(activeFocusId) && inFocus && inFilter;
							const opacity = !inFilter ? 0.06 : !inFocus ? 0.1 : highlighted ? 0.85 : 0.28;
							return (
								<line
									key={edge.id}
									x1={edge.source.x}
									y1={edge.source.y}
									x2={edge.target.x}
									y2={edge.target.y}
									stroke={highlighted ? "var(--foreground)" : "var(--border)"}
									strokeWidth={highlighted ? 1.5 : 1}
									vectorEffect="non-scaling-stroke"
									style={{ opacity, transition: "opacity 140ms ease" }}
								/>
							);
						})}
					</g>

					{/* Nodes: concepts first, then notes on top */}
					{layout.nodes
						.slice()
						.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "concept" ? -1 : 1))
						.map((node) => {
							const inFilter = !filterMatches || filterMatches.has(node.id);
							const inFocus = !activeNeighborhood || activeNeighborhood.has(node.id);
							const isSelected = focusedId === node.id || (node.pageId && node.pageId === selectedNoteId);
							const isHovered = hoveredId === node.id;
							const opacity = !inFilter ? 0.14 : !inFocus ? 0.3 : 1;
							const shortLabel = node.label.length > 26 ? `${node.label.slice(0, 25)}…` : node.label;

							return (
								<g
									key={node.id}
									transform={`translate(${node.x},${node.y})`}
									className="cursor-pointer"
									style={{ opacity, transition: "opacity 140ms ease" }}
									role="button"
									tabIndex={0}
									aria-label={
										node.kind === "note"
											? `Note: ${node.label}`
											: `Shared concept: ${node.label}, ${node.degree} notes`
									}
									onMouseEnter={() => setHoveredId(node.id)}
									onMouseLeave={() => setHoveredId((current) => (current === node.id ? null : current))}
									onFocus={() => setHoveredId(node.id)}
									onBlur={() => setHoveredId((current) => (current === node.id ? null : current))}
									onClick={(event) => {
										event.stopPropagation();
										setFocusedId((current) => (current === node.id ? null : node.id));
									}}
									onDoubleClick={(event) => {
										event.stopPropagation();
										if (node.kind === "note" && node.pageId) openNote(node.pageId);
									}}
									onKeyDown={(event) => {
										if (event.key === "Enter" || event.key === " ") {
											event.preventDefault();
											event.stopPropagation();
											if (node.kind === "note" && node.pageId && focusedId === node.id) {
												openNote(node.pageId);
											} else {
												setFocusedId(node.id);
											}
										}
									}}
								>
									{/* Soft hover/selection halo */}
									{(isHovered || isSelected) && (
										<circle
											r={node.radius + 7}
											fill="var(--foreground)"
											fillOpacity={isSelected ? 0.14 : 0.08}
										/>
									)}

									{node.kind === "note" ? (
										<>
											<circle
												r={node.radius}
												fill={isSelected ? "var(--foreground)" : "var(--card)"}
												stroke={isSelected || isHovered ? "var(--foreground)" : "var(--lh-line-strong)"}
												strokeOpacity={node.isolated && !isSelected && !isHovered ? 0.45 : 0.9}
												strokeWidth={isSelected ? 2 : 1.5}
												vectorEffect="non-scaling-stroke"
											/>
											<circle
												r={Math.max(3, node.radius * 0.32)}
												fill={isSelected ? "var(--background)" : "var(--foreground)"}
												fillOpacity={node.isolated && !isSelected ? 0.55 : 0.9}
											/>
										</>
									) : (
										<rect
											x={-node.radius}
											y={-node.radius}
											width={node.radius * 2}
											height={node.radius * 2}
											rx={2}
											transform="rotate(45)"
											fill="var(--card)"
											stroke={isSelected || isHovered ? "var(--foreground)" : "var(--muted-foreground)"}
											strokeWidth={1.25}
											vectorEffect="non-scaling-stroke"
										/>
									)}

									<text
										y={node.radius + (node.kind === "note" ? 15 : 13)}
										textAnchor="middle"
										className={cn(
											"pointer-events-none select-none",
											node.kind === "note"
												? "fill-foreground font-prose text-[12px] font-medium"
												: "fill-muted-foreground font-ui text-[10px]",
										)}
										style={{
											opacity:
												node.kind === "note" || transform.k >= 0.72 || isHovered || isSelected ? 1 : 0,
										}}
									>
										{shortLabel}
									</text>
								</g>
							);
						})}
				</g>
			</svg>

			{/* Bottom status / legend bar */}
			<div className="pointer-events-none absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-3 rounded-lg border border-border/60 bg-card/85 px-3 py-1.5 font-ui text-[11px] text-muted-foreground backdrop-blur">
				<span className="inline-flex items-center gap-1.5">
					<span className="size-2.5 rounded-full border border-foreground/80 bg-card" />
					{layout.noteCount} {layout.noteCount === 1 ? "note" : "notes"}
				</span>
				<span className="inline-flex items-center gap-1.5">
					<span className="size-2 rotate-45 border border-muted-foreground bg-card" />
					{layout.sharedConcepts.length} shared {layout.sharedConcepts.length === 1 ? "concept" : "concepts"}
				</span>
				{layout.sharedConcepts.length === 0 && (
					<span className="text-muted-foreground/80">
						Notes sharing a concept will bridge automatically
					</span>
				)}
				<span className="hidden text-muted-foreground/65 sm:inline">
					Drag to pan · Pinch or Ctrl+scroll to zoom
				</span>
			</div>

			{/* Focused node detail card */}
			{focusedNode && (
				<div
					role="region"
					aria-label="Selected graph item"
					className="absolute bottom-3 right-3 z-10 w-80 max-w-[calc(100%-1.5rem)] rounded-xl border border-border bg-card/95 p-3.5 shadow-lg backdrop-blur"
				>
					<div className="flex items-start justify-between gap-2">
						<div className="min-w-0 flex-1">
							<p className="font-ui text-[11px] text-muted-foreground">
								{focusedNode.kind === "note" ? "Note" : `Shared concept · ${focusedNode.degree} notes`}
							</p>
							<h3 className="mt-0.5 truncate font-prose text-sm font-semibold text-foreground">
								{focusedNode.label}
							</h3>
						</div>
						<Button
							type="button"
							size="icon-xs"
							variant="ghost"
							aria-label="Close details"
							onClick={() => setFocusedId(null)}
						>
							<XIcon className="size-3.5" />
						</Button>
					</div>

					{focusedNode.kind === "note" && focusedNode.pageId ? (
						<div className="mt-2.5 space-y-2.5">
							{focusedPage && (
								<p className="line-clamp-2 font-prose text-xs leading-relaxed text-muted-foreground">
									{plainNoteExcerpt(focusedPage.body, 120)}
								</p>
							)}
							{(focusedNode.concepts?.length ?? 0) > 0 && (
								<div className="flex flex-wrap gap-1">
									{focusedNode.concepts!.slice(0, 6).map((concept) => (
										<span
											key={concept}
											className="rounded-sm bg-accent/70 px-1.5 py-0.5 font-ui text-[11px] text-muted-foreground"
										>
											{concept}
										</span>
									))}
									{focusedNode.concepts!.length > 6 && (
										<span className="font-ui text-[11px] text-muted-foreground">
											+{focusedNode.concepts!.length - 6}
										</span>
									)}
								</div>
							)}
							<div className="flex justify-end pt-1">
								<Button type="button" size="xs" onClick={() => openNote(focusedNode.pageId!)}>
									Open note
									<ArrowUpRightIcon className="size-3" />
								</Button>
							</div>
						</div>
					) : (
						<div className="mt-2.5 space-y-1">
							{(focusedNode.pageIds ?? []).map((pid) => {
								const title = pageById.get(pid)?.title ?? layout.nodeMap.get(`note:${pid}`)?.label ?? pid;
								return (
									<button
										key={pid}
										type="button"
										onClick={() => openNote(pid)}
										className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left font-prose text-xs text-foreground transition-colors hover:bg-accent"
									>
										<span className="truncate">{title}</span>
										<ArrowUpRightIcon className="size-3 shrink-0 text-muted-foreground" />
									</button>
								);
							})}
						</div>
					)}
				</div>
			)}
		</section>
	);
}
