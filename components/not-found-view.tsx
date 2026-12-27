"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeftIcon, BookOpenIcon, HomeIcon, LibraryIcon, NotebookPenIcon } from "lucide-react";
import { TopBar } from "./top-bar";
import { LhMark } from "./lh-mark";
import { Button } from "./ui/button";

export function NotFoundView({ variant = "page" }: { variant?: "page" | "session" }) {
	const router = useRouter();
	const isSession = variant === "session";

	return (
		<main className="flex h-dvh min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
			<TopBar>
				<span className="font-ui text-xs uppercase tracking-widest text-muted-foreground">
					{isSession ? "Session unavailable" : "Not found"}
				</span>
			</TopBar>
			<div className="flex min-h-0 flex-1 items-center justify-center overflow-auto px-6 py-12">
				<div className="w-full max-w-md space-y-6">
					<div className="flex items-center gap-3 text-muted-foreground">
						<LhMark className="size-6 text-foreground/80" />
						<span className="font-ui text-xs uppercase tracking-widest">404</span>
					</div>
					<div className="space-y-2">
						<h1 className="font-title text-3xl tracking-tight text-foreground">
							{isSession ? "Session not found" : "Page not found"}
						</h1>
						<p className="font-prose text-sm leading-relaxed text-muted-foreground">
							{isSession
								? "This session may have been deleted or the URL is incomplete. Choose another session from the sidebar or head back to your workspace."
								: "That address does not match a screen in this LearnHarness workspace."}
						</p>
					</div>
					<div className="flex flex-wrap items-center gap-2 pt-1">
						<Button asChild size="sm">
							<Link href="/">
								<HomeIcon className="size-3.5" aria-hidden="true" />
								Home
							</Link>
						</Button>
						<Button type="button" size="sm" variant="outline" onClick={() => router.back()}>
							<ArrowLeftIcon className="size-3.5" aria-hidden="true" />
							Go back
						</Button>
						<Button asChild size="sm" variant="ghost">
							<Link href="/notes">
								<NotebookPenIcon className="size-3.5" aria-hidden="true" />
								Notes
							</Link>
						</Button>
						<Button asChild size="sm" variant="ghost">
							<Link href="/sources">
								<LibraryIcon className="size-3.5" aria-hidden="true" />
								Sources
							</Link>
						</Button>
						<Button asChild size="sm" variant="ghost">
							<Link href="/learn">
								<BookOpenIcon className="size-3.5" aria-hidden="true" />
								Learn
							</Link>
						</Button>
					</div>
				</div>
			</div>
		</main>
	);
}
