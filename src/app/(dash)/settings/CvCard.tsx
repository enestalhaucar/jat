import Link from "next/link";
import type { ReactNode } from "react";
import { fmtDate } from "@/app/(dash)/queue/shared";
import { CvSettingsForm } from "@/app/(dash)/settings/CvSettingsForm";
import { LinkedinCvForm } from "@/app/(dash)/settings/LinkedinCvForm";
import { CvUploadForm } from "@/app/(dash)/settings/CvUploadForm";
import { rebuildCvAction } from "@/app/actions/cv";
import { CopyCommand } from "@/app/components/CopyCommand";
import { PendingButton } from "@/app/components/PendingButton";
import { type CvView, loadCvView } from "@/io/cv/view";
import { convertHint, setupCommand } from "@/io/dashboard/cv-actions";
import { type LinkedinCvView, loadLinkedinCvView } from "@/io/dashboard/linkedin-cv";
import { getDb } from "@/io/db/client";
import { TEMPLATE_PROFILE } from "@/io/profile/create";

const LOOKS = {
  green: "bg-green-100 text-green-800",
  red: "bg-red-100 text-red-800",
  amber: "bg-amber-100 text-amber-900",
  grey: "bg-neutral-100 text-neutral-600",
} as const;

function Badge({ look, children }: { look: keyof typeof LOOKS; children: ReactNode }) {
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-sm font-medium ${LOOKS[look]}`}>{children}</span>;
}

function PdfLink({ file, children }: { file: "cv.pdf" | "source.pdf"; children: ReactNode }) {
  return (
    <a href={`/api/cv?file=${file}`} target="_blank" rel="noreferrer" className="text-sm text-indigo-700 hover:underline">
      {children}
    </a>
  );
}

function Convert({ profile, newer }: { profile: string; newer: boolean }) {
  return (
    <div className="space-y-2">
      <p className="text-sm text-neutral-800">
        {newer ? "Daha yeni bir PDF yükledin. " : ""}
        {convertHint(profile)}
      </p>
      <CopyCommand command={setupCommand(profile)} />
    </div>
  );
}

/** Which file goes out (RULES §6.0), so a second CV in the profile is never a surprise. */
function SentFile({ view }: { view: CvView }) {
  if (view.mode === "tailored") {
    return (
      <p>
        <strong className="font-medium">Gönderilecek CV:</strong> her ilana göre uyarlanmış hâli (kaynak: cv/main.tex)
      </p>
    );
  }
  if (view.sent === null) return null;
  const file = view.sent === "pdf" ? "source.pdf" : "cv.pdf";
  const name = view.sent === "pdf" ? "yüklediğin PDF, olduğu gibi" : "yüklediğin .tex dosyasının derlenmiş hâli";
  return (
    <div className="space-y-1">
      <p className="flex flex-wrap items-baseline gap-x-3">
        <span>
          <strong className="font-medium">Gönderilecek CV:</strong> {name}
        </span>
        {(view.sent === "pdf" || view.preview) && <PdfLink file={file}>Aç</PdfLink>}
      </p>
      {view.unused && (
        <p className="text-neutral-600">
          Profilde bir {view.unused === "tex" ? ".tex" : "PDF"} de var, o gönderilmez. Onu göndermek istersen yeniden yükle: son yüklediğin dosya gönderilir.
        </p>
      )}
    </div>
  );
}

/** What the CV is worth right now, from the files and the last build (nothing is compiled here). */
export function CvStatus({ view, profile }: { view: CvView; profile: string }) {
  return (
    <div className="space-y-3 text-sm text-neutral-800">
      <SentFile view={view} />
      {view.state === "none" && (
        <>
          <Badge look="grey">CV yok</Badge>
          <p>
            CV&apos;ni PDF olarak yükle (LaTeX dosyan varsa .tex de olur). İngilizce ve en fazla {view.maxPages} sayfa olmalı.
          </p>
        </>
      )}
      {view.state === "pdf_waiting" && <Badge look="amber">PDF alındı, çevrilmesi gerekiyor</Badge>}
      {view.state === "example" && (
        <>
          <Badge look="red">Örnek CV</Badge>
          <p>{view.problem}</p>
        </>
      )}
      {view.state === "unbuilt" && (
        <>
          <Badge look="amber">Derlenmedi</Badge>
          <p>cv/main.tex var ama son hâli henüz derlenip kontrol edilmedi.</p>
          <form action={rebuildCvAction}>
            <input type="hidden" name="profile" value={profile} />
            <PendingButton pendingText="Derleniyor…">Derle ve kontrol et</PendingButton>
          </form>
        </>
      )}
      {view.state === "ready" && <Badge look="green">Hazır · {view.pages} sayfa</Badge>}
      {view.state === "too_long" && (
        <>
          <Badge look="red">{view.pages} sayfa</Badge>
          <p>
            Sınır {view.maxPages} sayfa. CV&apos;ni kısaltıp yeniden yükle ya da aşağıdan sınırı değiştir.
            {view.sent !== "pdf" && (
              <>
                {" "}
                Claude Code&apos;da <code className="rounded bg-neutral-100 px-1">{setupCommand(profile)}</code> yazarsan neyin çıkarılabileceğini önerir, sen
                onaylarsın.
              </>
            )}
          </p>
        </>
      )}
      {view.state === "unusable" && (
        <>
          <Badge look="red">Gönderilemez</Badge>
          <p>{view.problem}</p>
        </>
      )}
      {view.state === "failed" && (
        <>
          <Badge look="red">Derlenemedi</Badge>
          <p>{view.problem?.split(" Son satırlar:")[0]}</p>
          {view.log.length > 0 && (
            <pre className="max-h-56 overflow-auto rounded-md border border-neutral-200 bg-neutral-50 p-3 text-xs whitespace-pre-wrap">{view.log.join("\n")}</pre>
          )}
        </>
      )}
      {view.source?.waiting && <Convert profile={profile} newer={view.state !== "pdf_waiting"} />}
      {view.mode === "tailored" && (view.preview || view.source) && (
        <p className="flex flex-wrap gap-4">
          {view.preview && <PdfLink file="cv.pdf">Derlenmiş CV&apos;yi aç (PDF)</PdfLink>}
          {view.source && <PdfLink file="source.pdf">Yüklediğin PDF&apos;i aç</PdfLink>}
        </p>
      )}
    </div>
  );
}

/** The step that only the owner can do (RULES §4): LinkedIn's form takes no file. */
export function LinkedinStep({ profile, view }: { profile: string; view: LinkedinCvView }) {
  return (
    <section id="linkedin-cv" className="scroll-mt-4 space-y-3 border-t border-neutral-100 pt-4 text-sm text-neutral-800">
      <h3 className="font-medium text-neutral-900">LinkedIn &quot;Easy Apply&quot; için CV</h3>
      {view.state === "tailored" && (
        <p>
          <Badge look="amber">Çalışmıyor</Badge> Easy Apply yalnızca CV&apos;n olduğu gibi gönderilirken çalışır. Aşağıdan &quot;CV&apos;m olduğu gibi
          gönderilsin&quot;i seç ya da Easy Apply&apos;ı kapat.
        </p>
      )}
      {view.state === "no_cv" && <p>Önce CV&apos;ni yükle. Gönderilebilir duruma gelince LinkedIn&apos;e yükleme adımı burada görünür.</p>}
      {view.cv && (
        <>
          {view.state === "confirmed" && view.confirmedAt && <Badge look="green">LinkedIn&apos;e yüklendi · {fmtDate(view.confirmedAt)}</Badge>}
          {view.state === "never" && <Badge look="amber">LinkedIn&apos;e yüklenmesi gerekiyor</Badge>}
          {view.state === "changed" && <Badge look="red">CV değişti, LinkedIn&apos;e yeniden yükle</Badge>}
          <p>
            LinkedIn&apos;in formu dosya kabul etmiyor, orada kayıtlı CV&apos;lerden biri seçiliyor. Bu yüzden CV&apos;ni LinkedIn&apos;e bir kere sen
            yüklersin. Bu adım bitmeden Easy Apply başvurusu gönderilmez.
          </p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>
              <a href="/api/cv?file=linkedin" download={view.cv.name} className="text-indigo-700 hover:underline">
                {view.cv.name} dosyasını indir
              </a>
              . Adını değiştirme: JAT LinkedIn&apos;de tam bu adı arar.
            </li>
            <li>LinkedIn&apos;de <a className="underline" href="https://www.linkedin.com/jobs/application-settings/" target="_blank" rel="noreferrer">başvuru ayarları</a> sayfasını aç, CV&apos;ni orada yükle ve listede göründüğünü kontrol et. Başvuru formunun içinde yükleyip kapatma: LinkedIn o dosyayı saklamaz.</li>
            <li>Aşağıdaki düğmeye bas. CV&apos;ni değiştirirsen bu adımları tekrarla.</li>
          </ol>
        </>
      )}
      {view.cv && <LinkedinCvForm key={`${view.cv.name}-${view.cv.hash}`} profile={profile} name={view.cv.name} hash={view.cv.hash} confirmed={view.state === "confirmed"} />}
    </section>
  );
}

export interface CvCardView {
  cv: CvView;
  /** null: Easy Apply is off. */
  linkedin: LinkedinCvView | null;
}

/** null for the template profile, which takes no CV. */
export async function loadCvCard(profile: string): Promise<CvCardView | null> {
  if (profile === TEMPLATE_PROFILE) return null;
  const cv = await loadCvView(getDb(), profile);
  return { cv, linkedin: loadLinkedinCvView(getDb(), profile, cv) };
}

/** The owner's CV: state, upload and which CV is sent. Used in the settings and on the overview while the CV is missing. */
export function CvCard({ profile, view }: { profile: string; view: CvCardView | null }) {
  return (
    <section id="cv" className="scroll-mt-4 rounded-lg border border-neutral-200 bg-white p-4">
      <h2 className="mb-3 text-sm font-semibold text-neutral-700">CV</h2>
      {view === null ? (
        <p className="text-sm text-neutral-700">
          Örnek profile CV yüklenmez.{" "}
          <Link href="/new-profile" className="text-indigo-700 hover:underline">
            Önce kendi profilini oluştur →
          </Link>
        </p>
      ) : (
        <div className="space-y-4">
          <CvStatus view={view.cv} profile={profile} />
          <CvUploadForm profile={profile} />
          {view.linkedin && <LinkedinStep profile={profile} view={view.linkedin} />}
          <CvSettingsForm key={profile} profile={profile} mode={view.cv.mode} maxPages={view.cv.maxPages} />
        </div>
      )}
    </section>
  );
}
