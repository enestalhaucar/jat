import Link from "next/link";
import { getProfileContext } from "@/app/current-profile";
import { StatusBadge } from "@/app/(dash)/applications/StatusBadge";
import { APPLICATION_STATUSES, APPLICATION_STATUS_LABELS } from "@/core/status-values";
import { getDb } from "@/io/db/client";
import { APPLIED_ELSEWHERE_LABEL, listApplications, type ApplicationFilters } from "@/io/dashboard/applications";
import { DASHBOARD_TIME_ZONE } from "@/io/dashboard/overview";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;

function many(v: string | string[] | undefined): string[] {
  return v === undefined ? [] : Array.isArray(v) ? v : [v];
}

function one(v: string | string[] | undefined): string {
  return many(v)[0] ?? "";
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("tr-TR", { timeZone: DASHBOARD_TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric" });
}

function queryString(filters: { statuses: string[]; site: string; from: string; to: string; q: string }, page: number): string {
  const p = new URLSearchParams();
  for (const s of filters.statuses) p.append("status", s);
  if (filters.site) p.set("site", filters.site);
  if (filters.from) p.set("from", filters.from);
  if (filters.to) p.set("to", filters.to);
  if (filters.q) p.set("q", filters.q);
  if (page > 1) p.set("page", String(page));
  const s = p.toString();
  return s ? `?${s}` : "";
}

const inputClass = "rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm";

export default async function ApplicationsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { current } = await getProfileContext();
  const title = (
    <h1 className="text-xl font-semibold text-neutral-900">
      Başvurular {current && <span className="font-normal text-neutral-500">· {current}</span>}
    </h1>
  );
  if (!current) {
    return (
      <div>
        {title}
        <p className="mt-3 text-sm text-neutral-500">Önce bir profil oluştur (Genel bakış sayfasındaki kurulum adımları).</p>
      </div>
    );
  }

  const sp = await searchParams;
  const filters = {
    statuses: many(sp.status),
    site: one(sp.site),
    from: one(sp.from),
    to: one(sp.to),
    q: one(sp.q),
  };
  const requested: ApplicationFilters = { ...filters, page: Number(one(sp.page)) || 1 };
  const list = listApplications(getDb(), current, requested);
  const filtered = filters.statuses.length > 0 || filters.site || filters.from || filters.to || filters.q;

  return (
    <div className="space-y-4">
      {title}

      <form method="get" className="flex flex-wrap items-end gap-3 rounded-lg border border-neutral-200 bg-white p-3">
        <label className="flex flex-col gap-1 text-xs text-neutral-600">
          Durum (birden fazla seçilebilir)
          <select name="status" multiple size={5} defaultValue={filters.statuses} className={inputClass}>
            {APPLICATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {APPLICATION_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-neutral-600">
          Site
          <select name="site" defaultValue={filters.site} className={inputClass}>
            <option value="">Hepsi</option>
            {list.sites.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-neutral-600">
          Başlangıç tarihi
          <input type="date" name="from" defaultValue={filters.from} className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-neutral-600">
          Bitiş tarihi
          <input type="date" name="to" defaultValue={filters.to} className={inputClass} />
        </label>
        <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs text-neutral-600">
          Ara (şirket veya başlık)
          <input type="search" name="q" defaultValue={filters.q} className={inputClass} />
        </label>
        <div className="flex gap-2">
          <button type="submit" className="rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700">
            Filtrele
          </button>
          {filtered && (
            <Link href="/applications" className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-100">
              Temizle
            </Link>
          )}
        </div>
      </form>

      {list.total === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-center text-sm text-neutral-500">
          {filtered ? "Filtreye uyan başvuru yok." : "Henüz başvuru yok. İlanlar bulundukça burada görünür."}
        </p>
      ) : (
        <>
          <p className="text-sm text-neutral-500">{list.total} kayıt</p>
          <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50 text-xs text-neutral-600">
                <tr>
                  <th className="px-3 py-2 font-medium">Tarih</th>
                  <th className="px-3 py-2 font-medium">Şirket</th>
                  <th className="px-3 py-2 font-medium">Pozisyon</th>
                  <th className="px-3 py-2 font-medium">Site</th>
                  <th className="px-3 py-2 font-medium">Durum</th>
                  <th className="px-3 py-2 text-right font-medium">Puan</th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((r) => (
                  <tr key={r.id} className="border-b border-neutral-100 last:border-0 hover:bg-neutral-50">
                    <td className="whitespace-nowrap px-3 py-2 text-neutral-600">{fmtDate(r.date)}</td>
                    <td className="px-3 py-2 font-medium text-neutral-900">
                      <Link href={`/applications/${r.id}`} className="text-indigo-700 hover:underline">
                        {r.company}
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-neutral-800">{r.title}</td>
                    <td className="px-3 py-2 text-neutral-600">{r.site}</td>
                    <td className="px-3 py-2">
                      <StatusBadge status={r.status} label={r.statusLabel} />
                      {r.appliedElsewhere && <span className="mt-0.5 block text-xs text-neutral-500">{APPLIED_ELSEWHERE_LABEL}</span>}
                    </td>
                    <td className="px-3 py-2 text-right text-neutral-800">{r.score ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {list.pageCount > 1 && (
            <nav aria-label="Sayfalar" className="flex items-center justify-between text-sm">
              {list.page > 1 ? (
                <Link href={`/applications${queryString(filters, list.page - 1)}`} className="text-indigo-700 hover:underline">
                  ← Önceki
                </Link>
              ) : (
                <span />
              )}
              <span className="text-neutral-500">
                Sayfa {list.page} / {list.pageCount}
              </span>
              {list.page < list.pageCount ? (
                <Link href={`/applications${queryString(filters, list.page + 1)}`} className="text-indigo-700 hover:underline">
                  Sonraki →
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
