import Link from "next/link";
import { runPreflightAction } from "@/app/actions/preflight";
import { PendingButton } from "@/app/components/PendingButton";
import type { SetupStep, SetupStepState } from "@/core/profile/checklist";
import type { SetupView } from "@/io/dashboard/overview";

const MARKS: Record<SetupStepState, { text: string; look: string }> = {
  done: { text: "Tamam", look: "bg-green-100 text-green-800" },
  missing: { text: "Eksik", look: "bg-red-100 text-red-800" },
  unknown: { text: "Kontrol edilmedi", look: "bg-neutral-100 text-neutral-600" },
};

/** A new profile misses some twenty fields: the first few are enough to see what it is about. */
const SHOWN = 3;

function Problems({ lines }: { lines: string[] }) {
  return (
    <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-neutral-700">
      {lines.map((p, i) => (
        <li key={i}>{p}</li>
      ))}
    </ul>
  );
}

function Step({ step }: { step: SetupStep }) {
  const mark = MARKS[step.state];
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-3 text-sm">
          <span className={`inline-block rounded-full px-2.5 py-0.5 font-medium ${mark.look}`}>{mark.text}</span>
          <span className="font-medium text-neutral-900">{step.label}</span>
        </span>
        {step.state !== "done" && (
          <Link href={step.href} className="text-sm text-indigo-700 hover:underline">
            {step.state === "missing" ? "Düzelt" : "Aç"} →
          </Link>
        )}
      </div>
      {step.problems.length > 0 && <Problems lines={step.problems.slice(0, SHOWN)} />}
      {step.problems.length > SHOWN && (
        <details className="mt-1 text-sm">
          <summary className="cursor-pointer pl-5 text-neutral-600">{step.problems.length - SHOWN} eksik daha</summary>
          <Problems lines={step.problems.slice(SHOWN)} />
        </details>
      )}
    </li>
  );
}

/** Shown until the preflight is green. Everything here comes from the last check; nothing runs on render. */
export function SetupChecklist({ setup, checkedAt, profile }: { setup: SetupView; checkedAt: string | null; profile: string }) {
  const done = setup.steps.filter((s) => s.state === "done").length;
  return (
    <section className="rounded-lg border border-indigo-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-neutral-700">
        Başlamak için ({done}/{setup.steps.length})
      </h2>
      <p className="mt-1 text-sm text-neutral-600">
        Hepsini Claude ile de tamamlayabilirsin: Claude Code&apos;da <code className="rounded bg-neutral-100 px-1">/jat-setup {profile}</code> yaz.
      </p>
      <ol className="mt-3 divide-y divide-neutral-100">
        {setup.steps.map((s) => (
          <Step key={s.id} step={s} />
        ))}
      </ol>
      <form action={runPreflightAction} className="mt-4 flex flex-wrap items-center gap-3 text-sm text-neutral-500">
        <PendingButton pendingText="Kontrol ediliyor…">Yeniden kontrol et</PendingButton>
        <span>{checkedAt ? `Son kontrol: ${checkedAt}` : "Henüz kontrol edilmedi."}</span>
        {setup.outdated && <span className="text-amber-800">Son kontrolden sonra değişiklik yapıldı.</span>}
      </form>
    </section>
  );
}
