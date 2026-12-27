"use client";

import Link from "next/link";
import { HomeIcon, RotateCcwIcon } from "lucide-react";
import { TopBar } from "@/components/top-bar";
import { LhMark } from "@/components/lh-mark";
import { Button } from "@/components/ui/button";

export default function AppError({
	error,
	reset,
}: {
	error: Error & { digest?: string };
	reset: () => void;
}) {
	return (
		<main className="flex h-dvh min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
			<TopBar>
				<span className="font-ui text-xs uppercase tracking-widest text-muted-foreground">Error</span>
			</TopBar>
			<div className="flex min-h-0 flex-1 items-center justify-center overflow-auto px-6 py-12">
				<div className="w-full max-w-md space-y-6">
					<div className="flex items-center gap-3 text-muted-foreground">
						<LhMark className="size-6 text-foreground/80" />
						<span className="font-ui text-xs uppercase tracking-widest text-error">Something went wrong</span>
					</div>
					<div className="space-y-2">
						<h1 className="font-title text-3xl tracking-tight text-foreground">Could not render this view</h1>
						<p className="font-prose text-sm leading-relaxed text-muted-foreground">
							{error.message || "An unexpected error occurred while loading this screen."}
						</p>
					</div>
					<div className="flex flex-wrap items-center gap-2 pt-1">
						<Button type="button" size="sm" onClick={reset}>
							<RotateCcwIcon className="size-3.5" aria-hidden="true" />
							Try again
						</Button>
						<Button asChild size="sm" variant="outline">
							<Link href="/">
								<HomeIcon className="size-3.5" aria-hidden="true" />
								Home
							</Link>
						</Button>
					</div>
				</div>
			</div>
		</main>
	);
}
