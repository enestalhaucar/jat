import Link from "next/link";
import type { ReactNode } from "react";
import { CvUploadForm } from "@/app/(dash)/settings/CvUploadForm";
import { rebuildCvAction } from "@/app/actions/cv";
import { CopyCommand } from "@/app/components/CopyCommand";
import { PendingButton } from "@/app/components/PendingButton";
import type { CvView } from "@/io/cv/master";
import { loadCvView } from "@/io/cv/master";
import { convertHint, setupCommand } from "@/io/dashboard/cv-actions";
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

/** What the CV is worth right now, from the files and the last build (nothing is compiled here). */
export function CvStatus({ view, profile }: { view: CvView; profile: string }) {
  return (
    <div className="space-y-3 text-sm text-neutral-800">
      {view.state === "none" && (
        <>
          <Badge look="grey">CV yok</Badge>
          <p>
            CV&apos;nin LaTeX (.tex) dosyası varsa onu, yoksa PDF&apos;ini yükle. İngilizce ve tek sayfa olmalı; PDF&apos;in daha uzunsa kısaltmayı Claude ile
            birlikte yaparsın.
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
      {view.state === "ready" && <Badge look="green">Hazır · 1 sayfa</Badge>}
      {view.state === "too_long" && (
        <>
          <Badge look="red">{view.pages} sayfa</Badge>
          <p>
            CV tek sayfa olmalı. Kısaltıp yeniden yükle ya da Claude Code&apos;da <code className="rounded bg-neutral-100 px-1">{setupCommand(profile)}</code> yaz:
            neyin çıkarılabileceğini önerir, sen onaylarsın.
          </p>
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
      {(view.preview || view.source) && (
        <p className="flex flex-wrap gap-4">
          {view.preview && <PdfLink file="cv.pdf">Derlenmiş CV&apos;yi aç (PDF)</PdfLink>}
          {view.source && <PdfLink file="source.pdf">Yüklediğin PDF&apos;i aç</PdfLink>}
        </p>
      )}
    </div>
  );
}

/** The owner's CV: state and upload. Used in the settings and on the overview while the CV is missing. */
export function CvCard({ profile }: { profile: string }) {
  return (
    <section id="cv" className="scroll-mt-4 rounded-lg border border-neutral-200 bg-white p-4">
      <h2 className="mb-3 text-sm font-semibold text-neutral-700">CV</h2>
      {profile === TEMPLATE_PROFILE ? (
        <p className="text-sm text-neutral-700">
          Örnek profile CV yüklenmez.{" "}
          <Link href="/new-profile" className="text-indigo-700 hover:underline">
            Önce kendi profilini oluştur →
          </Link>
        </p>
      ) : (
        <div className="space-y-4">
          <CvStatus view={loadCvView(getDb(), profile)} profile={profile} />
          <CvUploadForm profile={profile} />
        </div>
      )}
    </section>
  );
}
