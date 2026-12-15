import Link from "next/link";
import { AppliedByOwnerForm, NoProfile, Flash, PostingLink, fmtDate } from "@/app/(dash)/queue/shared";
import { approveQueueAction, markQueuedAppliedAction, rejectQueueAction, unapproveQueueAction } from "@/app/actions/queue";
import { getProfileContext } from "@/app/current-profile";
import { getDb } from "@/io/db/client";
import { loadQueue, type QueueItem } from "@/io/dashboard/queue";

export const dynamic = "force-dynamic";

const btn = "rounded-md border px-3 py-1.5 text-sm font-medium";

function Item({ item }: { item: QueueItem }) {
  return (
    <li className="rounded-lg border border-neutral-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-neutral-900">
            <Link href={`/applications/${item.applicationId}`} className="text-indigo-700 hover:underline">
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
              <input type="hidden" name="app" value={item.applicationId} />
              <button type="submit" className={`${btn} border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-100`}>
                Onayı geri al
              </button>
            </form>
          </>
        ) : (
          <form action={approveQueueAction}>
            <input type="hidden" name="app" value={item.applicationId} />
            <button type="submit" className={`${btn} border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700`}>
              Onayla
            </button>
          </form>
        )}
        <form action={rejectQueueAction}>
          <input type="hidden" name="app" value={item.applicationId} />
          <button type="submit" className={`${btn} border-red-300 bg-white text-red-800 hover:bg-red-50`}>
            Reddet
          </button>
        </form>
        <AppliedByOwnerForm appId={item.applicationId} action={markQueuedAppliedAction} />
      </div>
    </li>
  );
}

export default async function QueuePage({ searchParams }: { searchParams: Promise<{ msg?: string; err?: string }> }) {
  const { current } = await getProfileContext();
  if (!current) return <NoProfile title="Kuyruk" />;
  const { msg, err } = await searchParams;
  const { approved, pending } = loadQueue(getDb(), current);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-neutral-900">
        Kuyruk <span className="font-normal text-neutral-500">· {current}</span>
      </h1>
      <p className="text-sm text-neutral-600">
        Sınırda kalan ilanlar burada bekler. Onay yalnızca bu sayfadan verilir; onaylananlar, bir sonraki /jat-run komutunda kuyruktakileri de göndermesini
        istersen gönderilir. Bir ilana sitede kendin başvurduysan &quot;Kendim başvurdum&quot; de; aynı ilan bir daha gönderilmez.
      </p>
      <Flash msg={msg} err={err} />

      {approved.length + pending.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-center text-sm text-neutral-500">Kuyrukta ilan yok.</p>
      ) : (
        <>
          {approved.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold text-neutral-700">Onaylananlar ({approved.length})</h2>
              <ul className="space-y-3">
                {approved.map((i) => (
                  <Item key={i.applicationId} item={i} />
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
                  <Item key={i.applicationId} item={i} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
