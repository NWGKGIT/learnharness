import { Home } from "@/components/home";
import { readSettingsRecord } from "@/src/server";
import { slotsConfigured } from "@/src/core";

export const dynamic = "force-dynamic";

export default function HomePage() {
	return <Home initialConfigured={slotsConfigured(readSettingsRecord()?.models)} />;
}
