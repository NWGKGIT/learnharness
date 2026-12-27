import { handleCodeToolingRequest } from "@/src/server";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
	return handleCodeToolingRequest(request);
}
