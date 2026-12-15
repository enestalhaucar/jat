import { FIELDS_CHECK, type PreflightIssue, type PreflightReport } from "@/core/profile/preflight";

/**
 * "Başlamak için": the last preflight report, sorted into the five things a new owner has to set up,
 * each with the place where it is fixed. Pure: it only reads the cached report, nothing is checked.
 */

export type SetupStepId = "profile" | "cv" | "fields" | "mail" | "sites";
/** "unknown": the last preflight did not look at it (never ran, or the check was skipped). */
export type SetupStepState = "done" | "missing" | "unknown";

export interface SetupStep {
  id: SetupStepId;
  label: string;
  state: SetupStepState;
  /** Turkish lines of the preflight, as they are. */
  problems: string[];
  href: string;
}

const STEPS: readonly { id: SetupStepId; label: string; check: string }[] = [
  { id: "profile", label: "Profil", check: FIELDS_CHECK },
  { id: "cv", label: "CV (tek sayfa, İngilizce)", check: "cv" },
  { id: "fields", label: "Zorunlu bilgiler (kimlik, roller, maaş, form cevapları)", check: FIELDS_CHECK },
  { id: "mail", label: "Başvuru e-postası", check: "mail" },
  { id: "sites", label: "Siteler (en az biri açık)", check: FIELDS_CHECK },
];

function stepOf(p: PreflightIssue): SetupStepId {
  if (p.code.startsWith("CV_") || p.file.startsWith("cv/") || p.message_tr.startsWith('"cv" ')) return "cv";
  if (p.code.startsWith("MAIL_") || p.file.endsWith(".env") || p.message_tr.startsWith('"mail" ')) return "mail";
  if (/^email(?:_|$)/.test(p.path)) return "mail";
  if (p.path === "") return "profile"; // a whole file is missing or unreadable
  return /^sites(?:\.|$)/.test(p.path) ? "sites" : "fields";
}

/** The settings form gives every input its dotted path as id (answers.yaml fields with a prefix). */
function fieldAnchor(p: PreflightIssue | undefined): string {
  if (!p) return "";
  return `#${p.file === "answers.yaml" ? `answers.${p.path}` : p.path}`;
}

export function setupSteps(report: Pick<PreflightReport, "problems" | "checks"> | undefined): SetupStep[] {
  return STEPS.map(({ id, label, check }) => {
    const problems = (report?.problems ?? []).filter((p) => stepOf(p) === id);
    const looked = id === "profile" || (report?.checks.includes(check) ?? false);
    return {
      id,
      label,
      state: problems.length > 0 ? "missing" : looked ? "done" : "unknown",
      problems: problems.map((p) => p.message_tr),
      href: id === "profile" ? "/settings" : id === "fields" ? `/settings${fieldAnchor(problems[0])}` : `/settings#${id}`,
    };
  });
}
