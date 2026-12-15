import type { ApplicationStatus } from "@/core/status-values";

const TONE: Record<ApplicationStatus, string> = {
  found: "bg-neutral-100 text-neutral-700",
  scored: "bg-neutral-100 text-neutral-700",
  skipped: "bg-neutral-100 text-neutral-600",
  queued: "bg-amber-100 text-amber-800",
  dry: "bg-sky-100 text-sky-800",
  applying: "bg-sky-100 text-sky-800",
  blocked: "bg-red-100 text-red-800",
  applied: "bg-green-100 text-green-800",
  seen: "bg-green-100 text-green-800",
  interview: "bg-indigo-100 text-indigo-800",
  offer: "bg-emerald-200 text-emerald-900",
  rejected: "bg-red-100 text-red-800",
  silent: "bg-neutral-100 text-neutral-600",
  suspicious: "bg-orange-100 text-orange-800",
};

export function StatusBadge({ status, label }: { status: ApplicationStatus; label: string }) {
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[status]}`}>{label}</span>;
}
