import { getProfileContext } from "@/app/current-profile";
import { fileResponse } from "@/app/file-response";
import { resolveCvFile } from "@/io/cv/master";

export const dynamic = "force-dynamic";

/** GET /api/cv?file=cv.pdf|source.pdf: the current profile's compiled CV or the PDF it was made from. */
export async function GET(request: Request): Promise<Response> {
  const { current } = await getProfileContext();
  return fileResponse(current ? resolveCvFile(current, new URL(request.url).searchParams.get("file")) : null);
}
