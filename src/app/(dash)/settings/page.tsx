import { getProfileContext } from "@/app/current-profile";
import { CvCard, loadCvCard } from "@/app/(dash)/settings/CvCard";
import { MailCard } from "@/app/(dash)/settings/MailCard";
import { SettingsForm, type FieldProblem } from "@/app/(dash)/settings/SettingsForm";
import { REQUIRED_FIELDS, checkProfileFields, type PreflightIssue } from "@/core/profile/preflight";
import { SITE_KEYS } from "@/core/profile/schema";
import { loadMailCard } from "@/io/dashboard/mail-settings";
import { getDb } from "@/io/db/client";
import { loadProfile, formatIssueLines } from "@/io/profile/load";
import { readRawFiles, toFormValues } from "@/io/profile/settings-form";

export const dynamic = "force-dynamic";

function formName(issue: PreflightIssue): string {
  return issue.file === "answers.yaml" ? `answers.${issue.path}` : issue.path;
}

export default async function SettingsPage() {
  const { current } = await getProfileContext();
  if (!current) {
    return (
      <div>
        <h1 className="text-xl font-semibold text-neutral-900">Ayarlar</h1>
        <p className="mt-3 text-sm text-neutral-500">Önce bir profil oluştur (Genel bakış sayfasındaki kurulum adımları).</p>
      </div>
    );
  }

  const loaded = loadProfile(current);
  const checks = checkProfileFields(readRawFiles(current));
  const problems: FieldProblem[] = checks.problems.filter((p) => p.path !== "").map((p) => ({ name: formName(p), message: p.message_tr }));
  const cv = await loadCvCard(current);
  const required = REQUIRED_FIELDS.map((r) => (r.file === "answers.yaml" ? `answers.${r.path}` : r.path));

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-neutral-900">
        Ayarlar <span className="font-normal text-neutral-500">· {current}</span>
      </h1>

      {checks.problems.length > 0 && (
        <section className="rounded-lg border border-red-200 bg-red-50 p-4">
          <h2 className="text-sm font-semibold text-red-800">Eksikler ({checks.problems.length})</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-red-900">
            {checks.problems.map((p, i) => (
              <li key={i}>{p.message_tr}</li>
            ))}
          </ul>
        </section>
      )}
      {checks.warnings.length > 0 && (
        <section className="rounded-lg border border-amber-200 bg-amber-50 p-4">
          <h2 className="text-sm font-semibold text-amber-800">Uyarılar</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-900">
            {checks.warnings.map((p, i) => (
              <li key={i}>{p.message_tr}</li>
            ))}
          </ul>
        </section>
      )}

      <CvCard profile={current} view={cv} />
      <MailCard key={`mail-${current}`} view={loadMailCard(getDb(), current)} />

      {loaded.ok ? (
        <SettingsForm
          email={loaded.data.profile.email}
          initial={toFormValues(loaded.data.profile, loaded.data.answers)}
          problems={problems}
          required={required}
          siteKeys={[...SITE_KEYS]}
        />
      ) : (
        <section className="rounded-lg border border-neutral-200 bg-white p-4 text-sm text-neutral-700">
          <p>Profil dosyaları okunamadı, form gösterilemiyor. Dosyaları düzeltip sayfayı yenile:</p>
          <ul className="mt-2 list-disc pl-5">
            {formatIssueLines(loaded.issues).map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
