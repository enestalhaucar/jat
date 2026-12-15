"use client";

import { useActionState, useState, type FormEvent } from "react";
import { uploadCvAction } from "@/app/actions/cv";
import { PendingButton } from "@/app/components/PendingButton";
import { MAX_CV_BYTES, tooBig } from "@/core/cv/upload";

export const NOTICE_TONES = { ok: "bg-green-50 text-green-800", info: "bg-indigo-50 text-indigo-900", error: "bg-red-50 text-red-800" } as const;

export function CvUploadForm({ profile }: { profile: string }) {
  const [notice, action] = useActionState(uploadCvAction, null);
  const [refused, setRefused] = useState<string | null>(null);

  // The server checks again; here a huge file is stopped before it is sent at all.
  function check(e: FormEvent<HTMLFormElement>) {
    const file = new FormData(e.currentTarget).get("cv");
    const big = file instanceof File && file.size > MAX_CV_BYTES;
    setRefused(big ? tooBig().message_tr : null);
    if (big) e.preventDefault();
  }

  const shown = refused ? { tone: "error" as const, text: refused } : notice;
  return (
    <form action={action} onSubmit={check} className="space-y-2">
      <input type="hidden" name="profile" value={profile} />
      <label htmlFor="cv-file" className="block text-sm text-neutral-700">
        CV dosyan (.pdf veya .tex, en fazla {MAX_CV_BYTES / 1024 / 1024} MB)
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <input
          id="cv-file"
          name="cv"
          type="file"
          accept=".pdf,.tex"
          required
          className="text-sm text-neutral-700 file:mr-3 file:rounded-md file:border file:border-neutral-300 file:bg-white file:px-3 file:py-1.5 file:text-sm file:text-neutral-800 hover:file:bg-neutral-100"
        />
        <PendingButton primary pendingText="Yükleniyor ve kontrol ediliyor…">
          Yükle
        </PendingButton>
      </div>
      {shown && (
        <p role={shown.tone === "error" ? "alert" : "status"} className={`rounded-md px-3 py-2 text-sm ${NOTICE_TONES[shown.tone]}`}>
          {shown.text}
        </p>
      )}
    </form>
  );
}
