import { type BuildCvOptions } from "@/io/cv/build";
import { type CvImportResult, buildMasterCv, cvVerdict, importCv } from "@/io/cv/master";
import type { Db } from "@/io/db/repo";
import { runDashboardPreflight } from "@/io/preflight";

/** The CV card's actions: the import itself plus what the dashboard says about it, in Turkish. */

export interface CvNotice {
  tone: "ok" | "info" | "error";
  text: string;
}

export const setupCommand = (profile: string) => `/jat-setup ${profile}`;

/** The owner's next step after a PDF: the dashboard does not start Claude (RULES §8). */
export const convertHint = (profile: string) => `Claude Code'da \`${setupCommand(profile)}\` yaz, CV'ni .tex'e çevirip sana gösterecek.`;

export function importNotice(profile: string, r: CvImportResult): CvNotice {
  if (!r.ok) return { tone: "error", text: r.message_tr };
  const kept = r.backup ? " Önceki dosya cv/backup klasöründe saklandı." : "";
  if (r.kind === "pdf") {
    const long = r.pages > 1 ? " JAT tek sayfa ister; neyin kısaltılacağını sana soracak." : "";
    const scan = r.readable_text
      ? ""
      : " Bu PDF'te seçilebilir yazı yok (taranmış olabilir): otomatik karşılaştırma yapılamaz, bilgileri daha dikkatli kontrol et.";
    return { tone: "info", text: `PDF alındı (${r.pages} sayfa). ${convertHint(profile)}${long}${scan}${kept}` };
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

/** A preflight that fails to run must not hide that the CV was taken over. */
async function refresh(profile: string, db: Db, cv: ReturnType<typeof cvVerdict>): Promise<void> {
  try {
    await runDashboardPreflight(profile, { cv, db });
  } catch {
    // the checklist keeps its old result and says that the CV changed since
  }
}

export async function uploadCv(profile: string, file: { name: string; bytes: Uint8Array }, deps: Deps): Promise<CvNotice> {
  const r = await importCv(profile, file, deps);
  if (r.ok && r.kind === "tex") await refresh(profile, deps.db, cvVerdict(r.build));
  return importNotice(profile, r);
}

/** For a main.tex that was placed or edited by hand. */
export async function rebuildCv(profile: string, deps: Deps): Promise<void> {
  await refresh(profile, deps.db, cvVerdict(await buildMasterCv(profile, deps)));
}
