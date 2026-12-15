import { getProfileContext } from "@/app/current-profile";
import { fileResponse } from "@/app/file-response";
import { resolveCvFile } from "@/io/cv/master";
import { linkedinCvDownload } from "@/io/dashboard/linkedin-cv";
import { getDb } from "@/io/db/client";

export const dynamic = "force-dynamic";

/**
 * GET /api/cv?file=cv.pdf|source.pdf: the current profile's compiled CV or the PDF it was made from.
 * ?file=linkedin: the CV that is sent, saved under the name it is sent with.
 */
export async function GET(request: Request): Promise<Response> {
  const { current } = await getProfileContext();
  const file = new URL(request.url).searchParams.get("file");
  if (!current) return fileResponse(null);
  if (file === "linkedin") return fileResponse(linkedinCvDownload(getDb(), current), { download: true });
  return fileResponse(resolveCvFile(current, file));
}
