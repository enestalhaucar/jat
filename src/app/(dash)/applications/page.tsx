import Link from "next/link";
import { Field, FilterBar, inputClass, many, one, Pager, SortHeader } from "@/app/(dash)/list-parts";
import { getProfileContext } from "@/app/current-profile";
import { StatusBadge } from "@/app/(dash)/applications/StatusBadge";
import { detailHref, listHref, parseScore, parseSort, rowId, type Params } from "@/core/dashboard/lists";
import { APPLICATION_STATUSES, APPLICATION_STATUS_LABELS } from "@/core/status-values";
import { getDb } from "@/io/db/client";
import { APPLIED_ELSEWHERE_LABEL, listApplications } from "@/io/dashboard/applications";
import { DASHBOARD_TIME_ZONE } from "@/io/dashboard/overview";

export const dynamic = "force-dynamic";

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("tr-TR", { timeZone: DASHBOARD_TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric" });
}

const PATH = "/applications";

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
  const filters = { statuses: many(sp.status), site: one(sp.site), from: one(sp.from), to: one(sp.to), q: one(sp.q) };
  const sort = parseSort(one(sp.sort), "date_desc");
  const list = listApplications(getDb(), current, {
    ...filters,
    min: parseScore(one(sp.min)),
    max: parseScore(one(sp.max)),
    sort,
    page: Number(one(sp.page)) || 1,
  });
  const here = listHref(PATH, sp);
  const filtered = listHref(PATH, { ...sp, sort: undefined, page: undefined }) !== PATH;

  return (
    <div className="space-y-4">
      {title}

      <FilterBar path={PATH} params={sp} sort={sort}>
        <Field label="Durum (birden fazla seçilebilir)">
          <select name="status" multiple size={5} defaultValue={filters.statuses} className={inputClass}>
            {APPLICATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {APPLICATION_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Site">
          <select name="site" defaultValue={filters.site} className={inputClass}>
            <option value="">Hepsi</option>
            {list.sites.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Başlangıç tarihi">
          <input type="date" name="from" defaultValue={filters.from} className={inputClass} />
        </Field>
        <Field label="Bitiş tarihi">
          <input type="date" name="to" defaultValue={filters.to} className={inputClass} />
        </Field>
      </FilterBar>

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
                  <SortHeader path={PATH} params={sp} sort={sort} first="date_desc" second="date_asc">
                    Tarih
                  </SortHeader>
                  <SortHeader path={PATH} params={sp} sort={sort} first="company">
                    Şirket
                  </SortHeader>
                  <th className="px-3 py-2 font-medium">Pozisyon</th>
                  <th className="px-3 py-2 font-medium">Site</th>
                  <th className="px-3 py-2 font-medium">Durum</th>
                  <SortHeader path={PATH} params={sp} sort={sort} first="score_desc" second="score_asc" right>
                    Puan
                  </SortHeader>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((r) => (
                  <tr key={r.id} id={rowId(r.id)} className="scroll-mt-4 target:bg-indigo-50 border-b border-neutral-100 last:border-0 hover:bg-neutral-50">
                    <td className="whitespace-nowrap px-3 py-2 text-neutral-600">{fmtDate(r.date)}</td>
                    <td className="px-3 py-2 font-medium text-neutral-900">
                      <Link href={detailHref(r.id, here)} className="text-indigo-700 hover:underline">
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
          <Pager path={PATH} params={sp} page={list.page} pageCount={list.pageCount} />
        </>
      )}
    </div>
  );
}
