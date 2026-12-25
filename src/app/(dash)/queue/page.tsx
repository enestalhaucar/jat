import Link from "next/link";
import { Field, FilterBar, inputClass, one } from "@/app/(dash)/list-parts";
import { AppliedByOwnerForm, NoProfile, Flash, PostingLink, fmtDate } from "@/app/(dash)/queue/shared";
import { approveQueueAction, markQueuedAppliedAction, rejectQueueAction, unapproveQueueAction } from "@/app/actions/queue";
import { getProfileContext } from "@/app/current-profile";
import { detailHref, listHref, parseScore, parseSort, rowId, type Params } from "@/core/dashboard/lists";
import { getDb } from "@/io/db/client";
import { loadQueue, type QueueItem } from "@/io/dashboard/queue";

export const dynamic = "force-dynamic";

const PATH = "/queue";
const btn = "rounded-md border px-3 py-1.5 text-sm font-medium";

/** `here`: this list with its filters; the detail page and the buttons come back to it. */
function Item({ item, here }: { item: QueueItem; here: string }) {
  const hidden = (
    <>
      <input type="hidden" name="app" value={item.applicationId} />
      <input type="hidden" name="list" value={here} />
    </>
  );
  return (
    <li id={rowId(item.applicationId)} className="scroll-mt-4 rounded-lg border border-neutral-200 bg-white p-4 target:border-indigo-400">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-neutral-900">
            <Link href={detailHref(item.applicationId, here)} className="text-indigo-700 hover:underline">
              {item.company}
            </Link>
            <span className="text-neutral-400"> · </span>
            {item.title}
          </p>
          <p className="mt-0.5 text-xs text-neutral-500">
            {item.site} · bulundu {fmtDate(item.discoveredAt)} · <PostingLink url={item.postingUrl} />
          </p>
        </div>
        <p className="text-right">
          <span className="text-2xl font-semibold text-neutral-900">{item.score ?? "—"}</span>
          <span className="block text-xs text-neutral-500">puan</span>
        </p>
      </div>

      {item.scoreReasons && <p className="mt-2 text-sm text-neutral-800">{item.scoreReasons}</p>}
      {item.statusReasonLabel && <p className="mt-1 text-xs text-amber-800">Kuyruğa dönme nedeni: {item.statusReasonLabel}</p>}
      {item.reasonCodes.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {item.reasonCodes.map((c) => (
            <li key={c.code} title={c.code} className="rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs text-neutral-700">
              {c.label}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {item.approved ? (
          <>
            <span className="text-sm text-green-800">Onaylandı{item.approvedAt ? ` (${fmtDate(item.approvedAt)})` : ""}</span>
            <form action={unapproveQueueAction}>
              {hidden}
              <button type="submit" className={`${btn} border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-100`}>
                Onayı geri al
              </button>
            </form>
          </>
        ) : (
          <form action={approveQueueAction}>
            {hidden}
            <button type="submit" className={`${btn} border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700`}>
              Onayla
            </button>
          </form>
        )}
        <form action={rejectQueueAction}>
          {hidden}
          <button type="submit" className={`${btn} border-red-300 bg-white text-red-800 hover:bg-red-50`}>
            Reddet
          </button>
        </form>
        <AppliedByOwnerForm appId={item.applicationId} action={markQueuedAppliedAction} list={here} />
      </div>
    </li>
  );
}

export default async function QueuePage({ searchParams }: { searchParams: Promise<Params> }) {
  const { current } = await getProfileContext();
  if (!current) return <NoProfile title="Kuyruk" />;
  const sp = await searchParams;
  const sort = parseSort(one(sp.sort), "score_desc");
  const { approved, pending, total, sites } = loadQueue(getDb(), current, {
    site: one(sp.site),
    q: one(sp.q),
    min: parseScore(one(sp.min)),
    max: parseScore(one(sp.max)),
    sort,
  });
  const here = listHref(PATH, sp);
  const shown = approved.length + pending.length;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-neutral-900">
        Kuyruk <span className="font-normal text-neutral-500">· {current}</span>
      </h1>
      <p className="text-sm text-neutral-600">
        Sınırda kalan ilanlar burada bekler. Onay yalnızca bu sayfadan verilir; onaylananlar, bir sonraki /jat-run komutunda kuyruktakileri de göndermesini
        istersen gönderilir. Bir ilana sitede kendin başvurduysan &quot;Kendim başvurdum&quot; de; aynı ilan bir daha gönderilmez.
      </p>
      <Flash msg={one(sp.msg)} err={one(sp.err)} />

      {total > 0 && (
        <FilterBar path={PATH} params={sp} sort={sort}>
          <Field label="Site">
            <select name="site" defaultValue={one(sp.site)} className={inputClass}>
              <option value="">Hepsi</option>
              {sites.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </Field>
        </FilterBar>
      )}
      {shown < total && (
        <p className="text-sm text-neutral-500">
          {total} ilandan {shown} tanesi gösteriliyor.
        </p>
      )}

      {shown === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-center text-sm text-neutral-500">
          {total > 0 ? "Filtreye uyan ilan yok." : "Kuyrukta ilan yok."}
        </p>
      ) : (
        <>
          {approved.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold text-neutral-700">Onaylananlar ({approved.length})</h2>
              <ul className="space-y-3">
                {approved.map((i) => (
                  <Item key={i.applicationId} item={i} here={here} />
                ))}
              </ul>
            </section>
          )}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-neutral-700">Onay bekleyenler ({pending.length})</h2>
            {pending.length === 0 ? (
              <p className="text-sm text-neutral-500">Onay bekleyen ilan yok.</p>
            ) : (
              <ul className="space-y-3">
                {pending.map((i) => (
                  <Item key={i.applicationId} item={i} here={here} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
