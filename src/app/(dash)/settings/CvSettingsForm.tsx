"use client";

import { useActionState } from "react";
import { saveCvSettingsAction } from "@/app/actions/cv";
import { PendingButton } from "@/app/components/PendingButton";
import { NOTICE_TONES } from "@/app/(dash)/settings/CvUploadForm";
import type { CvSettings } from "@/core/profile/schema";

const CHOICES: { mode: CvSettings["mode"]; label: string; hint: string }[] = [
  { mode: "as_is", label: "CV'm olduğu gibi gönderilsin", hint: "Her ilana yüklediğin CV gider. İlana göre yalnızca ön yazı ve form cevapları yazılır." },
  { mode: "tailored", label: "Her ilana göre uyarlansın", hint: "Maddeler ilana göre sıralanır ve kısaltılır, bilgi eklenmez. CV'nin LaTeX (.tex) hâli ve tectonic gerekir." },
];

/** Which CV is sent (RULES §6.0). The key remounts the inputs when the stored values change. */
export function CvSettingsForm({ profile, mode, maxPages }: { profile: string; mode: CvSettings["mode"]; maxPages: number }) {
  const [notice, action] = useActionState(saveCvSettingsAction, null);
  return (
    <form action={action} key={`${mode}-${maxPages}`} className="space-y-3 border-t border-neutral-100 pt-4 text-sm">
      <input type="hidden" name="profile" value={profile} />
      <fieldset className="space-y-2">
        <legend className="mb-2 text-neutral-700">Başvurularda hangi CV gitsin?</legend>
        {CHOICES.map((c) => (
          <label key={c.mode} className="flex items-start gap-2">
            <input type="radio" name="mode" value={c.mode} defaultChecked={c.mode === mode} className="mt-1" />
            <span>
              <span className="text-neutral-900">{c.label}</span>
              <span className="block text-xs text-neutral-500">{c.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="cv-max-pages" className="text-neutral-700">
          En fazla sayfa
        </label>
        <select id="cv-max-pages" name="max_pages" defaultValue={String(maxPages)} className="rounded-md border border-neutral-300 bg-white px-2.5 py-1.5">
          {["1", "2", "3"].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        <PendingButton pendingText="Kaydediliyor…">Kaydet</PendingButton>
      </div>
      {notice && (
        <p role={notice.tone === "error" ? "alert" : "status"} className={`rounded-md px-3 py-2 ${NOTICE_TONES[notice.tone]}`}>
          {notice.text}
        </p>
      )}
    </form>
  );
}
