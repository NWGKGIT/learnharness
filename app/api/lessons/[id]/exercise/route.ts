import { currentCodingExercise, resumeExercise } from "@/src/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
	return currentCodingExercise((await context.params).id);
}
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
	return resumeExercise((await context.params).id, request);
}
