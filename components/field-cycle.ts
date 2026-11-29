"use client";

import { useEffect } from "react";
import { kbdEventForAction } from "@/src/core";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";

/** The composer shortcut cycles the active surface's live text fields. */
export function useFieldCycle(fields: () => readonly HTMLElement[]) {
	const controller = useOptionalInteractionLayers();
	useEffect(() => {
		const onCycle = () => {
			const list = fields().filter((el) => isInteractionScopeEligible(el, controller));
			if (list.length === 0) return;
			const active = document.activeElement;
			const idx = active ? list.findIndex((el) => el === active || el.contains(active)) : -1;
			if (idx < 0) {
				list[0]!.focus();
				return;
			}
			list[(idx + 1) % list.length]!.focus();
		};
		const event = kbdEventForAction("cycle-fields");
		window.addEventListener(event, onCycle);
		return () => window.removeEventListener(event, onCycle);
	}, [fields, controller]);
}
