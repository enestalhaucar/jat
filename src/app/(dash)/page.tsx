import Link from "next/link";
import type { ReactNode } from "react";
import { Flash } from "@/app/(dash)/queue/shared";
import { CvCard, loadCvCard } from "@/app/(dash)/settings/CvCard";
import { reopenSiteAction } from "@/app/actions/sites";
import { CopyCommand } from "@/app/components/CopyCommand";
import { NewProfileForm } from "@/app/components/NewProfileForm";
import { SetupChecklist } from "@/app/components/SetupChecklist";
import { getProfileContext } from "@/app/current-profile";
import { APPLICATION_STATUS_LABELS, type ApplicationStatus, MODE_LABELS, runEndReasonLabel } from "@/core/status-values";
import { getDb } from "@/io/db/client";
import { countImportantRecent } from "@/io/dashboard/inbox";
import {
  DASHBOARD_TIME_ZONE,
  loadOverview,
  runCommandText,
  type OverviewData,
  type PreflightView,
} from "@/io/dashboard/overview";
import { TEMPLATE_PROFILE } from "@/io/profile/create";

// Never prerender: the DB is read per request, so `next build` must not open or create it.
export const dynamic = "force-dynamic";

function statusLabel(key: string): string {
  return APPLICATION_STATUS_LABELS[key as ApplicationStatus] ?? key;
}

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

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <div className="text-2xl font-semibold text-neutral-900">{value}</div>
      <div className="mt-1 text-sm text-neutral-500">{label}</div>
    </div>
  );
}

/** No profile of the owner's own yet (only the template): the start page. */
function StartPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-neutral-900">JAT&apos;a hoş geldin</h1>
      <p className="text-sm text-neutral-600">
        Önce kendine bir profil aç. Sonra bu sayfa sırayla neyin eksik olduğunu gösterir: CV, bilgilerin, başvuru e-postası ve siteler.
      </p>
      <Card title="1. Profilini oluştur">
        <NewProfileForm />
      </Card>
      <p className="text-sm text-neutral-600">
        Claude ile kurmayı tercih edersen Claude Code&apos;u bu klasörde aç ve <code className="rounded bg-neutral-100 px-1">/jat-setup</code> yaz; aynı adımları
        seninle birlikte yapar.
      </p>
    </div>
  );
}

function PreflightCard({ view, profile }: { view: PreflightView; profile: string }) {
  if (view.state === "never") {
    return (
      <div className="text-sm">
        <span className="inline-block rounded-full bg-neutral-100 px-2.5 py-0.5 font-medium text-neutral-600">Çalışmadı</span>
        <p className="mt-2 text-neutral-600">
          Ön kontrol hiç çalışmadı — <code className="rounded bg-neutral-100 px-1">pnpm -s jat preflight {profile}</code>
        </p>
      </div>
    );
  }
  if (view.state === "ok") {
    return (
      <div className="text-sm">
        <span className="inline-block rounded-full bg-green-100 px-2.5 py-0.5 font-medium text-green-800">Hazır</span>
        <p className="mt-2 text-neutral-500">Kontrol zamanı: {fmt(view.checkedAt)}</p>
      </div>
    );
  }
  return (
    <div className="text-sm">
      <span className="inline-block rounded-full bg-red-100 px-2.5 py-0.5 font-medium text-red-800">
        Eksik var ({view.problems.length})
      </span>
      <p className="mt-2 text-neutral-800">Eksikler yukarıda, &quot;Başlamak için&quot; listesinde.</p>
      <p className="mt-2 text-neutral-500">Kontrol zamanı: {fmt(view.checkedAt)}</p>
    </div>
  );
}

function ClosedSites({ sites }: { sites: OverviewData["closedSites"] }) {
  return (
    <ul className="divide-y divide-neutral-100 text-sm">
      {sites.map((s) => (
        <li key={s.site} className="flex flex-wrap items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
          <div>
            <span className="font-medium text-neutral-900">{s.site}</span>
            <span className="text-neutral-600">
              {" "}
              · {s.reopenable ? "CAPTCHA" : s.code === "SITE_CLOSED_ERRORS" ? "art arda hata" : "engel"} · {fmt(s.closed_at)}
            </span>
          </div>
          {s.reopenable ? (
            <form action={reopenSiteAction}>
              <input type="hidden" name="site" value={s.site} />
              <button type="submit" className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 font-medium text-neutral-800 hover:bg-neutral-100">
                CAPTCHA&apos;yı çözdüm, siteyi yeniden aç
              </button>
            </form>
          ) : (
            <span className="text-neutral-500">Yarına kadar kapalı</span>
          )}
        </li>
      ))}
    </ul>
  );
}

function RunCard({ run }: { run: OverviewData["lastRun"] }) {
  if (!run) return <p className="text-sm text-neutral-500">Henüz çalıştırma yok</p>;
  const counts = Object.entries(run.counts);
  return (
    <dl className="grid grid-cols-[7rem_1fr] gap-y-1 text-sm">
      <dt className="text-neutral-500">Başladı</dt>
      <dd>{fmt(run.startedAt)}</dd>
      <dt className="text-neutral-500">Bitti</dt>
      <dd>{run.endedAt ? fmt(run.endedAt) : "devam ediyor / yarıda kaldı"}</dd>
      <dt className="text-neutral-500">Mod</dt>
      <dd>{MODE_LABELS[run.mode]}</dd>
      <dt className="text-neutral-500">Bitiş nedeni</dt>
      <dd>{runEndReasonLabel(run.endReason)}</dd>
      <dt className="text-neutral-500">Sayılar</dt>
      <dd>{counts.length === 0 ? "—" : counts.map(([k, v]) => `${statusLabel(k)}: ${v}`).join(", ")}</dd>
    </dl>
  );
}

export default async function OverviewPage({ searchParams }: { searchParams: Promise<{ msg?: string; err?: string }> }) {
  const { current } = await getProfileContext();
  if (!current || current === TEMPLATE_PROFILE) return <StartPage />;

  const { msg, err } = await searchParams;
  const data = loadOverview(getDb(), current);
  const importantMails = countImportantRecent(getDb(), current, new Date());
  const cv = data.preflight.state === "ok" ? null : await loadCvCard(current);
  const command = runCommandText(current, data.dailyTotal);
  const disabledReason =
    data.preflight.state === "ok"
      ? undefined
      : data.preflight.state === "red"
        ? "Ön kontrol kırmızı: eksikleri tamamlayıp yukarıdaki \"Yeniden kontrol et\" düğmesine bas, sonra komut kopyalanabilir."
        : "Ön kontrol hiç çalışmadı: yukarıdaki \"Yeniden kontrol et\" düğmesine bas.";

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold text-neutral-900">
        Genel bakış <span className="font-normal text-neutral-500">· {current}</span>
      </h1>

      <Flash msg={msg} err={err} />

      {data.preflight.state !== "ok" && (
        <>
          <SetupChecklist setup={data.setup} checkedAt={data.preflight.state === "red" ? fmt(data.preflight.checkedAt) : null} profile={current} />
          {cv && <CvCard profile={current} view={cv} />}
        </>
      )}

      <div>
        <h2 className="mb-2 text-sm font-semibold text-neutral-700">Bugün</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Başvuruldu" value={data.today.applied} />
          <Stat label="Kuyruğa alındı" value={data.today.queued} />
          <Stat label="Takıldı" value={data.today.blocked} />
          <Stat label="Atlandı" value={data.today.skipped} />
        </div>
      </div>

      {data.closedSites.length > 0 && (
        <Card title="Bugün kapanan siteler">
          <p className="mb-3 text-sm text-neutral-600">
            Claude bu sitelere bugün gitmez. CAPTCHA&apos;yı Chrome&apos;da kendin çözdüysen siteyi yeniden açabilirsin.
          </p>
          <ClosedSites sites={data.closedSites} />
        </Card>
      )}

      {importantMails > 0 && (
        <Link
          href="/inbox?tab=onemli"
          className="block rounded-lg border border-indigo-300 bg-indigo-50 px-4 py-3 text-sm font-medium text-indigo-900 hover:bg-indigo-100"
        >
          Son 7 günde {importantMails} önemli mail (mülakat / test / teklif) →
        </Link>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Son çalıştırma">
          <RunCard run={data.lastRun} />
        </Card>
        <Card title="Ön kontrol">
          <PreflightCard view={data.preflight} profile={current} />
        </Card>
      </div>

      <Card title="Çalıştırma komutu">
        <p className="mb-3 text-sm text-neutral-600">
          Komutu Claude Code&apos;a yapıştır. Bu komut, o gün kriterlere uyan ilanlara gönderme onayıdır. Dashboard Claude&apos;u başlatmaz.
        </p>
        <CopyCommand command={command} disabledReason={disabledReason} />
      </Card>

      <Card title={`Duruma göre toplam (${data.totalApplications})`}>
        {data.totals.length === 0 ? (
          <p className="text-sm text-neutral-500">Henüz kayıt yok</p>
        ) : (
          <ul className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-4">
            {data.totals.map((t) => (
              <li key={t.status} className="flex justify-between border-b border-neutral-100 py-1">
                <span className="text-neutral-700">{t.label}</span>
                <span className="font-medium text-neutral-900">{t.count}</span>
              </li>
            ))}
          </ul>
        )}
        {data.appliedElsewhere > 0 && (
          <p className="mt-3 text-sm text-neutral-600">
            JAT&apos;tan önce kendin başvurdukların: {data.appliedElsewhere}. Bu toplama ve günlük limite sayılmaz, aynı ilana tekrar başvurulmaz.
          </p>
        )}
      </Card>
    </div>
  );
}
