import { createReadStream } from "node:fs";
import { Readable } from "node:stream";

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

/** Streams an already resolved and checked file, or a bare 404 that does not say what was wrong. */
export function fileResponse(file: { path: string; name: string; contentType: string } | null, opts: { download?: boolean } = {}): Response {
  const notFound = () => new Response("Not found", { status: 404, headers: HEADERS });
  if (!file) return notFound();
  let stream: ReturnType<typeof createReadStream>;
  try {
    stream = createReadStream(file.path);
  } catch {
    return notFound();
  }
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: { ...HEADERS, "Content-Type": file.contentType, "Content-Disposition": `${opts.download ? "attachment" : "inline"}; filename="${file.name}"` },
  });
}
