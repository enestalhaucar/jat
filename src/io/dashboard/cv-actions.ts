import type { PreflightCheckResult, PreflightIssue } from "@/core/profile/preflight";
import type { CvSettings } from "@/core/profile/schema";
import { type BuildCvOptions } from "@/io/cv/build";
import { type CvImportResult, buildMasterCv, buildProblem, importCv } from "@/io/cv/master";
import type { Db } from "@/io/db/repo";
import { runDashboardPreflight } from "@/io/preflight";
import { setAtPath } from "@/io/profile/edit";
import { ProfileError } from "@/io/profile/errors";
import { loadCvSettings } from "@/io/profile/load";
import { updateProfileFile } from "@/io/profile/save";

/** The CV card's actions: the import itself plus what the dashboard says about it, in Turkish. */

export interface CvNotice {
  tone: "ok" | "info" | "error";
  text: string;
}

export const setupCommand = (profile: string) => `/jat-setup ${profile}`;

/** The owner's next step after a PDF that has to be tailored: the dashboard does not start Claude (RULES §8). */
export const convertHint = (profile: string) => `Claude Code'da \`${setupCommand(profile)}\` yaz, CV'ni .tex'e çevirip sana gösterecek.`;

export function importNotice(profile: string, r: CvImportResult): CvNotice {
  if (!r.ok) return { tone: "error", text: r.message_tr };
  const kept = r.backup ? " Önceki dosya cv/backup klasöründe saklandı." : "";
  if (r.kind === "pdf") {
    const got = `PDF alındı (${r.pages} sayfa).`;
    if (r.mode === "as_is") {
      return r.problem
        ? { tone: "error", text: `${got} Ama bu hâliyle gönderilemez: ${r.problem.message_tr}${kept}` }
        : { tone: "ok", text: `${got} Başvurularda bu dosya hiç değiştirilmeden gönderilecek.${kept}` };
    }
    const scan = r.readable_text
      ? ""
      : " Bu PDF'te seçilebilir yazı yok (taranmış olabilir): otomatik karşılaştırma yapılamaz, bilgileri daha dikkatli kontrol et.";
    return { tone: "info", text: `${got} ${convertHint(profile)}${scan}${kept}` };
  }
  const adapted =
    r.commented_out > 0 ? ` Derleyiciye uymayan ${r.commented_out} pdfTeX satırı yorum satırı yapıldı; CV'nin içeriği değişmedi.` : "";
  const ready = r.build.problem === null;
  return {
    tone: ready ? "ok" : "error",
    text: `${ready ? "CV yüklendi ve derlendi." : "CV yüklendi ama henüz kullanılamaz; nedeni yukarıda."}${adapted}${kept}`,
  };
}

interface Deps {
  db: Db;
  build?: Pick<BuildCvOptions, "tectonic" | "timeoutMs">;
}

const verdict = (problem: PreflightIssue | null): PreflightCheckResult => ({ problems: problem ? [problem] : [] });

/** A preflight that fails to run must not hide that the CV was taken over. */
async function refresh(profile: string, db: Db, cv?: PreflightCheckResult): Promise<void> {
  try {
    await runDashboardPreflight(profile, { cv, db });
  } catch {
    // the checklist keeps its old result and says that the CV changed since
  }
}

export async function uploadCv(profile: string, file: { name: string; bytes: Uint8Array }, deps: Deps): Promise<CvNotice> {
  const r = await importCv(profile, file, deps);
  if (r.ok && r.kind === "tex") await refresh(profile, deps.db, verdict(r.build.problem));
  // With tailoring on, a PDF is only the source of a main.tex that is still to come: nothing to check again.
  else if (r.ok && r.kind === "pdf" && r.mode === "as_is") await refresh(profile, deps.db, verdict(r.problem));
  return importNotice(profile, r);
}

/** For a main.tex that was placed or edited by hand. */
export async function rebuildCv(profile: string, deps: Deps): Promise<void> {
  const build = await buildMasterCv(profile, deps);
  await refresh(profile, deps.db, verdict(buildProblem(build, loadCvSettings(profile).max_pages)));
}

/** Saves which CV is sent and how long it may be, then checks the CV under the new rule. */
export async function saveCvSettings(profile: string, settings: CvSettings, deps: Pick<Deps, "db">): Promise<CvNotice> {
  try {
    await updateProfileFile(profile, "profile", (doc) => {
      setAtPath(doc, ["cv", "mode"], settings.mode);
      setAtPath(doc, ["cv", "max_pages"], settings.max_pages);
    });
  } catch (err) {
    if (err instanceof ProfileError) return { tone: "error", text: `Kaydedilemedi: ${err.message}` };
    throw err;
  }
  await refresh(profile, deps.db);
  return { tone: "ok", text: "Kaydedildi." };
}
