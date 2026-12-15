import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { getProfileContext } from "@/app/current-profile";
import { getDb } from "@/io/db/client";
import { resolveApplicationFile } from "@/io/dashboard/files";

export const dynamic = "force-dynamic";

function notFound(): Response {
  // No details: the caller learns nothing about which part was wrong.
  return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

/** GET /api/files?app=<id>&file=cv.pdf|cover.md|answers.json|confirmation.png|job.json */
export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const { current } = await getProfileContext();
  if (!current) return notFound();
  const file = resolveApplicationFile(getDb(), current, searchParams.get("app"), searchParams.get("file"));
  if (!file) return notFound();
  let stream: ReturnType<typeof createReadStream>;
  try {
    stream = createReadStream(file.path);
  } catch {
    return notFound();
  }
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": `inline; filename="${file.name}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
