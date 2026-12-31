import { Home } from "@/components/home";
import { readSettingsRecord } from "@/src/server";
import { resolveSettings, slotsConfigured } from "@/src/core";

export const dynamic = "force-dynamic";
export const metadata = { title: "Knowledge" };

export default function KnowledgePage() {
	const record = readSettingsRecord();
	return <Home initialConfigured={slotsConfigured(record?.models)} knowledge rendering={resolveSettings(record ?? null).graph.rendering} />;
}
