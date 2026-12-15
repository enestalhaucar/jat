"use client";

import Link from "next/link";
import { useRef } from "react";
import { setProfileAction } from "@/app/actions/profile";

function NewProfileLink() {
  return (
    <Link href="/new-profile" className="text-sm text-indigo-700 hover:underline">
      Yeni profil
    </Link>
  );
}

export function ProfilePicker({ profiles, current }: { profiles: string[]; current: string | null }) {
  const form = useRef<HTMLFormElement>(null);
  if (profiles.length === 0) {
    return (
      <span className="flex items-center gap-3 text-sm text-neutral-500">
        Profil yok <NewProfileLink />
      </span>
    );
  }
  return (
    <form ref={form} action={setProfileAction} className="flex items-center gap-2">
      <label htmlFor="profile-picker" className="text-sm text-neutral-500">
        Profil
      </label>
      <select
        id="profile-picker"
        name="profile"
        defaultValue={current ?? undefined}
        onChange={() => form.current?.requestSubmit()}
        className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-sm text-neutral-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
      >
        {profiles.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </select>
      <noscript>
        <button type="submit" className="rounded-md border border-neutral-300 px-2 py-1 text-sm">
          Seç
        </button>
      </noscript>
      <NewProfileLink />
    </form>
  );
}
