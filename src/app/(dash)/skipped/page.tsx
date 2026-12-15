import Link from "next/link";
import { NoProfile, PostingLink, fmtDate } from "@/app/(dash)/queue/shared";
import { getProfileContext } from "@/app/current-profile";
import { getDb } from "@/io/db/client";
import { listSkipped } from "@/io/dashboard/queue";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;

function one(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

function queryString(f: { code: string; q: string }, page: number): string {
  const p = new URLSearchParams();
  if (f.code) p.set("code", f.code);
  if (f.q) p.set("q", f.q);
  if (page > 1) p.set("page", String(page));
  const s = p.toString();
  return s ? `?${s}` : "";
}

const inputClass = "rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm";

export default async function SkippedPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { current } = await getProfileContext();
  if (!current) return <NoProfile title="Atlananlar" />;
  const sp = await searchParams;
  const filters = { code: one(sp.code), q: one(sp.q) };
  const list = listSkipped(getDb(), current, { ...filters, page: Number(one(sp.page)) || 1 });
  const filtered = Boolean(filters.code || filters.q);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-neutral-900">
        Atlananlar <span className="font-normal text-neutral-500">· {current}</span>
      </h1>
      <p className="text-sm text-neutral-600">Kurallara veya senin kararına göre atlanan ilanlar. Atlama kesindir; bu sayfa denetim içindir.</p>

      <form method="get" className="flex flex-wrap items-end gap-3 rounded-lg border border-neutral-200 bg-white p-3">
        <label className="flex flex-col gap-1 text-xs text-neutral-600">
          Neden
          <select name="code" defaultValue={filters.code} className={inputClass}>
            <option value="">Hepsi</option>
            {list.codes.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </select>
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
            <Link href="/skipped" className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-100">
              Temizle
            </Link>
          )}
        </div>
      </form>

      {list.total === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-center text-sm text-neutral-500">
          {filtered ? "Filtreye uyan ilan yok." : "Atlanan ilan yok."}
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
                  <th className="px-3 py-2 text-right font-medium">Puan</th>
                  <th className="px-3 py-2 font-medium">Neden</th>
                  <th className="px-3 py-2 font-medium">İlan</th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((r) => (
                  <tr key={r.applicationId} className="border-b border-neutral-100 align-top last:border-0 hover:bg-neutral-50">
                    <td className="whitespace-nowrap px-3 py-2 text-neutral-600">{fmtDate(r.date)}</td>
                    <td className="px-3 py-2 font-medium">
                      <Link href={`/applications/${r.applicationId}`} className="text-indigo-700 hover:underline">
                        {r.company}
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-neutral-800">{r.title}</td>
                    <td className="px-3 py-2 text-right text-neutral-800">{r.score ?? "—"}</td>
                    <td className="px-3 py-2">
                      <ul className="space-y-0.5 text-neutral-800">
                        {r.reasons.length === 0 ? (
                          <li className="text-neutral-400">—</li>
                        ) : (
                          r.reasons.map((c) => (
                            <li key={c.code} title={c.code}>
                              {c.label}
                            </li>
                          ))
                        )}
                      </ul>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <PostingLink url={r.postingUrl} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {list.pageCount > 1 && (
            <nav aria-label="Sayfalar" className="flex items-center justify-between text-sm">
              {list.page > 1 ? (
                <Link href={`/skipped${queryString(filters, list.page - 1)}`} className="text-indigo-700 hover:underline">
                  ← Önceki
                </Link>
              ) : (
                <span />
              )}
              <span className="text-neutral-500">
                Sayfa {list.page} / {list.pageCount}
              </span>
              {list.page < list.pageCount ? (
                <Link href={`/skipped${queryString(filters, list.page + 1)}`} className="text-indigo-700 hover:underline">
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
