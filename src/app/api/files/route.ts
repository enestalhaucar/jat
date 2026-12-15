import { getProfileContext } from "@/app/current-profile";
import { fileResponse } from "@/app/file-response";
import { getDb } from "@/io/db/client";
import { resolveApplicationFile } from "@/io/dashboard/files";

export const dynamic = "force-dynamic";

/** GET /api/files?app=<id>&file=cv.pdf|cover.md|answers.json|confirmation.png|job.json */
export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const { current } = await getProfileContext();
  return fileResponse(current ? resolveApplicationFile(getDb(), current, searchParams.get("app"), searchParams.get("file")) : null);
}
