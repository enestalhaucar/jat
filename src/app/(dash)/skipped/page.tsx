import Link from "next/link";
import { Field, FilterBar, inputClass, one, Pager, SortHeader } from "@/app/(dash)/list-parts";
import { NoProfile, PostingLink, fmtDate } from "@/app/(dash)/queue/shared";
import { getProfileContext } from "@/app/current-profile";
import { detailHref, listHref, parseScore, parseSort, rowId, type Params } from "@/core/dashboard/lists";
import { getDb } from "@/io/db/client";
import { listSkipped } from "@/io/dashboard/queue";

export const dynamic = "force-dynamic";

const PATH = "/skipped";

export default async function SkippedPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { current } = await getProfileContext();
  if (!current) return <NoProfile title="Atlananlar" />;
  const sp = await searchParams;
  const code = one(sp.code);
  const sort = parseSort(one(sp.sort), "date_desc");
  const list = listSkipped(getDb(), current, {
    code,
    q: one(sp.q),
    min: parseScore(one(sp.min)),
    max: parseScore(one(sp.max)),
    sort,
    page: Number(one(sp.page)) || 1,
  });
  const here = listHref(PATH, sp);
  const filtered = listHref(PATH, { ...sp, sort: undefined, page: undefined }) !== PATH;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-neutral-900">
        Atlananlar <span className="font-normal text-neutral-500">· {current}</span>
      </h1>
      <p className="text-sm text-neutral-600">Kurallara veya senin kararına göre atlanan ilanlar. Atlama kesindir; bu sayfa denetim içindir.</p>

      <FilterBar path={PATH} params={sp} sort={sort}>
        <Field label="Neden">
          <select name="code" defaultValue={code} className={inputClass}>
            <option value="">Hepsi</option>
            {list.codes.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
      </FilterBar>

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
                  <SortHeader path={PATH} params={sp} sort={sort} first="date_desc" second="date_asc">
                    Tarih
                  </SortHeader>
                  <SortHeader path={PATH} params={sp} sort={sort} first="company">
                    Şirket
                  </SortHeader>
                  <th className="px-3 py-2 font-medium">Pozisyon</th>
                  <SortHeader path={PATH} params={sp} sort={sort} first="score_desc" second="score_asc" right>
                    Puan
                  </SortHeader>
                  <th className="px-3 py-2 font-medium">Neden</th>
                  <th className="px-3 py-2 font-medium">İlan</th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((r) => (
                  <tr key={r.applicationId} id={rowId(r.applicationId)} className="scroll-mt-4 target:bg-indigo-50 border-b border-neutral-100 align-top last:border-0 hover:bg-neutral-50">
                    <td className="whitespace-nowrap px-3 py-2 text-neutral-600">{fmtDate(r.date)}</td>
                    <td className="px-3 py-2 font-medium">
                      <Link href={detailHref(r.applicationId, here)} className="text-indigo-700 hover:underline">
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
          <Pager path={PATH} params={sp} page={list.page} pageCount={list.pageCount} />
        </>
      )}
    </div>
  );
}
