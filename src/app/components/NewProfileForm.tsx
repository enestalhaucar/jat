"use client";

import { useActionState } from "react";
import { createProfileAction } from "@/app/actions/profile";
import { PendingButton } from "@/app/components/PendingButton";

export function NewProfileForm() {
  const [state, action] = useActionState(createProfileAction, { name: "" });
  return (
    <form action={action} key={state.name} className="space-y-2">
      <label htmlFor="new-profile" className="block text-sm font-medium text-neutral-800">
        Profil adı
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <input
          id="new-profile"
          name="name"
          type="text"
          required
          maxLength={64}
          defaultValue={state.name}
          placeholder="ayse"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby="new-profile-hint"
          aria-invalid={state.error !== undefined}
          className="w-64 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900"
        />
        <PendingButton primary pendingText="Oluşturuluyor…">
          Profili oluştur
        </PendingButton>
      </div>
      {state.error && (
        <p role="alert" className="text-sm font-medium text-red-700">
          {state.error}
        </p>
      )}
      <p id="new-profile-hint" className="text-xs text-neutral-500">
        Küçük harf (a-z), rakam ve - kullan. Dosyaların <code>profiles/&lt;ad&gt;/</code> klasöründe, yalnızca bu bilgisayarda durur.
      </p>
    </form>
  );
}
