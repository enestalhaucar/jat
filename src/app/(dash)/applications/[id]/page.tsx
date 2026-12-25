import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AppliedByOwnerForm, fmtDate } from "@/app/(dash)/queue/shared";
import { StatusBadge } from "@/app/(dash)/applications/StatusBadge";
import { getProfileContext } from "@/app/current-profile";
import { markAppliedAction, resolveUncertainAction, setStatusAction } from "@/app/actions/applications";
import { parseListHref, rowId } from "@/core/dashboard/lists";
import { TRANSITION_NOTE_LABELS } from "@/core/status";
import { APPLIED_ELSEWHERE, BLOCKED_TYPE_LABELS, REMOTE_TYPE_LABELS } from "@/core/status-values";
import { getDb } from "@/io/db/client";
import { BLOCKED_STATUS_HINT, UNCERTAIN_CHOICES, UNCERTAIN_CHOICE_LABELS } from "@/io/dashboard/application-actions";
import { APPLIED_ELSEWHERE_LABEL, loadApplicationDetail } from "@/io/dashboard/applications";
import { readFolderText, type ApplicationFileName } from "@/io/dashboard/files";
import { DASHBOARD_TIME_ZONE } from "@/io/dashboard/overview";

export const dynamic = "force-dynamic";

function fmt(iso: string): string {
  return new Date(iso).toLocaleString("tr-TR", {
    timeZone: DASHBOARD_TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-neutral-200 bg-white p-4">
      <h2 className="mb-3 text-sm font-semibold text-neutral-700">{title}</h2>
      {children}
    </section>
  );
}

const NO_FILE = <p className="text-sm text-neutral-500">dosya yok</p>;

function fileUrl(app: number, file: ApplicationFileName): string {
  return `/api/files?app=${app}&file=${encodeURIComponent(file)}`;
}

/** Rows for the answers table: [{question, answer}] arrays, {question: answer} maps; anything else is shown raw. */
function answerRows(value: unknown): { question: string; answer: string }[] | null {
  const text = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
  if (Array.isArray(value)) {
    const rows: { question: string; answer: string }[] = [];
    for (const item of value) {
      if (typeof item !== "object" || item === null) return null;
      const o = item as Record<string, unknown>;
      const q = o.question ?? o.q ?? o.label;
      const a = o.answer ?? o.a ?? o.value;
      if (typeof q !== "string" || a === undefined) return null;
      rows.push({ question: q, answer: text(a) });
    }
    return rows;
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value as Record<string, unknown>).map(([question, answer]) => ({ question, answer: text(answer) }));
  }
  return null;
}

function Answers({ raw }: { raw: string | null }) {
  if (raw === null) return NO_FILE;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return <pre className="overflow-x-auto whitespace-pre-wrap text-xs text-neutral-800">{raw}</pre>;
  }
  const rows = answerRows(parsed);
  if (!rows) return <pre className="overflow-x-auto whitespace-pre-wrap text-xs text-neutral-800">{JSON.stringify(parsed, null, 2)}</pre>;
  if (rows.length === 0) return <p className="text-sm text-neutral-500">Forma cevap verilmedi.</p>;
  return (
    <table className="w-full text-left text-sm">
      <thead className="text-xs text-neutral-500">
        <tr>
          <th className="py-1 pr-3 font-medium">Soru</th>
          <th className="py-1 font-medium">Cevap</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-t border-neutral-100 align-top">
            <td className="py-1.5 pr-3 text-neutral-700">{r.question}</td>
            <td className="whitespace-pre-wrap py-1.5 text-neutral-900">{r.answer}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function safeHttpUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export default async function ApplicationDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ msg?: string; err?: string; back?: string }>;
}) {
  const { current } = await getProfileContext();
  const { id } = await params;
  const { msg, err, back: rawBack } = await searchParams;
  const back = parseListHref(rawBack) ?? { href: "/applications", label: "Başvurular" };
  if (!current || !/^[0-9]{1,15}$/.test(id)) notFound();
  const detail = loadApplicationDetail(getDb(), current, Number(id));
  if (!detail) notFound();
  const { application: app, job, evaluation, history, blocked, files, targets } = detail;

  const postingUrl = safeHttpUrl(job.url);
  const cover = files["cover.md"] ? readFolderText(current, app.folder, "cover.md") : null;
  const answers = files["answers.json"] ? readFolderText(current, app.folder, "answers.json") : null;
  const openBlocked = blocked.filter((b) => b.resolvedAt === null);

  return (
    <div className="space-y-4">
      <div>
        <Link href={`${back.href}#${rowId(app.id)}`} className="text-sm text-indigo-700 hover:underline">
          ← {back.label}
        </Link>
        <h1 className="mt-1 flex flex-wrap items-center gap-3 text-xl font-semibold text-neutral-900">
          {job.company} <span className="font-normal text-neutral-500">·</span> {job.title}
          <StatusBadge status={app.status} label={detail.statusLabel} />
        </h1>
        {detail.appliedElsewhere && (
          <p className="mt-1 text-sm text-neutral-600">
            {APPLIED_ELSEWHERE_LABEL}
            {app.appliedElsewhereAt ? ` (${fmtDate(app.appliedElsewhereAt)})` : ""}. Sitede başvurulmuş göründüğü için kaydedildi, JAT göndermedi.
          </p>
        )}
        {detail.statusReasonLabel && app.statusReason !== APPLIED_ELSEWHERE && (
          <p className="mt-1 text-sm text-neutral-600">Neden: {detail.statusReasonLabel}</p>
        )}
      </div>

      {msg && (
        <p role="status" className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900">
          {msg}
        </p>
      )}
      {err && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {err}
        </p>
      )}

      <Card title="Durumu değiştir">
        {detail.uncertainSubmit ? (
          <div className="space-y-3">
            <p className="text-sm text-neutral-800">
              Gönder&apos;e basıldı ama sonucu kaydedilemedi. Başvurunun gidip gitmediğini işveren sitesinden veya e-postandan kontrol et, sonra karar ver.
            </p>
            <div className="flex flex-wrap gap-2">
              {UNCERTAIN_CHOICES.map((choice) => (
                <form key={choice} action={resolveUncertainAction}>
                  <input type="hidden" name="app" value={app.id} />
                  <input type="hidden" name="list" value={back.href} />
                  <input type="hidden" name="choice" value={choice} />
                  <button
                    type="submit"
                    className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-800 hover:bg-neutral-100"
                  >
                    {UNCERTAIN_CHOICE_LABELS[choice]}
                  </button>
                </form>
              ))}
            </div>
          </div>
        ) : app.status === "blocked" ? (
          <div className="space-y-1 text-sm text-neutral-800">
            <p>Takılma nedeni: {detail.statusReasonLabel ?? "bilinmiyor"}</p>
            <p className="text-neutral-600">{BLOCKED_STATUS_HINT}</p>
          </div>
        ) : targets.length === 0 ? (
          <p className="text-sm text-neutral-500">Bu durumdan elle geçilebilecek başka durum yok.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {targets.map((t) => (
              <form key={t.status} action={setStatusAction}>
                <input type="hidden" name="app" value={app.id} />
                <input type="hidden" name="list" value={back.href} />
                <input type="hidden" name="status" value={t.status} />
                <button
                  type="submit"
                  className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-800 hover:bg-neutral-100"
                >
                  {t.label}
                </button>
              </form>
            ))}
          </div>
        )}
        {detail.canMarkApplied && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-neutral-600">
            <span>Bu ilana sitede kendin başvurduysan:</span>
            <AppliedByOwnerForm appId={app.id} action={markAppliedAction} list={back.href} />
          </div>
        )}
        {targets.some((t) => t.status === "rejected") && (
          <p className="mt-3 text-xs text-neutral-500">&quot;Red&quot; seçilirse ilan kara listeye eklenir.</p>
        )}
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="İlan">
          <dl className="grid grid-cols-[7rem_1fr] gap-y-1 text-sm">
            <dt className="text-neutral-500">Şirket</dt>
            <dd>{job.company}</dd>
            <dt className="text-neutral-500">Pozisyon</dt>
            <dd>{job.title}</dd>
            <dt className="text-neutral-500">Konum</dt>
            <dd>
              {job.location ?? "—"}
              {job.remoteType ? ` (${REMOTE_TYPE_LABELS[job.remoteType]})` : ""}
            </dd>
            <dt className="text-neutral-500">Site</dt>
            <dd>{app.applySite ?? job.sourceSite}</dd>
            <dt className="text-neutral-500">Mod</dt>
            <dd>{app.mode === "dry" ? "deneme" : "gerçek"}</dd>
            <dt className="text-neutral-500">Gönderildi</dt>
            <dd>{app.submittedAt ? fmt(app.submittedAt) : app.appliedElsewhereAt ? `${fmtDate(app.appliedElsewhereAt)} (kendin)` : "—"}</dd>
            <dt className="text-neutral-500">İlan linki</dt>
            <dd className="break-all">
              {postingUrl ? (
                <a href={postingUrl} target="_blank" rel="noreferrer noopener" className="text-indigo-700 hover:underline">
                  {postingUrl}
                </a>
              ) : (
                "—"
              )}
            </dd>
          </dl>
        </Card>

        <Card title="Puan ve gerekçe">
          {evaluation ? (
            <div className="space-y-2 text-sm">
              <p>
                <span className="text-2xl font-semibold text-neutral-900">{evaluation.score ?? "—"}</span>
                <span className="ml-2 text-neutral-500">karar: {evaluation.decisionLabel}</span>
              </p>
              {evaluation.scoreReasons && <p className="text-neutral-800">{evaluation.scoreReasons}</p>}
              {evaluation.reasonCodes.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-5 text-neutral-700">
                  {evaluation.reasonCodes.map((c) => (
                    <li key={c.code}>
                      {c.label} <span className="text-xs text-neutral-400">({c.code})</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <p className="text-sm text-neutral-500">Henüz değerlendirme yok.</p>
          )}
        </Card>
      </div>

      {openBlocked.length > 0 && (
        <Card title="Açık takılma kayıtları">
          <ul className="space-y-1 text-sm text-neutral-800">
            {openBlocked.map((b) => (
              <li key={b.id}>
                <span className="font-medium">{BLOCKED_TYPE_LABELS[b.type]}</span>
                {b.text ? `: ${b.text}` : ""}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Durum geçmişi">
        <ol className="space-y-2 border-l border-neutral-200 pl-4 text-sm">
          {history.map((h) => (
            <li key={h.id}>
              <span className="text-neutral-500">{fmt(h.at)}</span> · {h.fromLabel ? `${h.fromLabel} → ` : ""}
              <span className="font-medium text-neutral-900">{h.toLabel}</span>
              <span className="text-neutral-500"> · {h.byLabel}</span>
              {h.reasonLabel && <span className="text-neutral-600"> · {h.reasonLabel}</span>}
            </li>
          ))}
        </ol>
      </Card>

      {app.notes.length > 0 && (
        <Card title="Notlar">
          <ul className="space-y-1 text-sm text-neutral-800">
            {app.notes.map((n, i) => (
              <li key={i}>
                <span className="text-neutral-500">{fmt(n.at)}</span> · {(TRANSITION_NOTE_LABELS as Record<string, string>)[n.text] ?? n.text}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="CV (PDF)">
        {files["cv.pdf"] ? (
          <div className="space-y-2">
            <iframe src={fileUrl(app.id, "cv.pdf")} title="CV" className="h-[40rem] w-full rounded border border-neutral-200" />
            <a href={fileUrl(app.id, "cv.pdf")} target="_blank" rel="noreferrer noopener" className="text-sm text-indigo-700 hover:underline">
              PDF&apos;i yeni sekmede aç
            </a>
          </div>
        ) : (
          NO_FILE
        )}
      </Card>

      <Card title="Ön yazı">
        {cover !== null ? <pre className="whitespace-pre-wrap font-sans text-sm text-neutral-900">{cover}</pre> : NO_FILE}
      </Card>

      <Card title="Form cevapları">
        <Answers raw={answers} />
      </Card>

      <Card title="Onay ekranı">
        {files["confirmation.png"] ? (
          // eslint-disable-next-line @next/next/no-img-element -- local, no-store file served by our own route
          <img src={fileUrl(app.id, "confirmation.png")} alt="Gönderim sonrası onay ekranı" className="max-w-full rounded border border-neutral-200" />
        ) : (
          NO_FILE
        )}
      </Card>
    </div>
  );
}
