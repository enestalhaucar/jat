"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";

/** Submit button of a server action form; says what is going on while it runs. */
export function PendingButton({ children, pendingText, primary = false }: { children: ReactNode; pendingText: string; primary?: boolean }) {
  const { pending } = useFormStatus();
  const look = primary
    ? "border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700"
    : "border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-100";
  return (
    <button
      type="submit"
      disabled={pending}
      aria-busy={pending}
      className={`rounded-md border px-3 py-1.5 text-sm font-medium disabled:cursor-wait disabled:opacity-60 ${look}`}
    >
      {pending ? pendingText : children}
    </button>
  );
}
