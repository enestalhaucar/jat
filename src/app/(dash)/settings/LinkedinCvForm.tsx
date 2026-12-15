"use client";

import { useActionState } from "react";
import { confirmLinkedinCvAction } from "@/app/actions/cv";
import { PendingButton } from "@/app/components/PendingButton";
import { NOTICE_TONES } from "@/app/(dash)/settings/CvUploadForm";

/** "LinkedIn'e yükledim" for exactly the file this page offered. */
export function LinkedinCvForm({ profile, name, hash, confirmed }: { profile: string; name: string; hash: string; confirmed: boolean }) {
  const [notice, action] = useActionState(confirmLinkedinCvAction, null);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="profile" value={profile} />
      <input type="hidden" name="name" value={name} />
      <input type="hidden" name="hash" value={hash} />
      {!confirmed && <PendingButton pendingText="Kaydediliyor…">LinkedIn&apos;e yükledim</PendingButton>}
      {notice && (
        <p role={notice.tone === "error" ? "alert" : "status"} className={`rounded-md px-3 py-2 ${NOTICE_TONES[notice.tone]}`}>
          {notice.text}
        </p>
      )}
    </form>
  );
}
