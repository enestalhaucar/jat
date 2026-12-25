import Link from "next/link";
import { SyncButton } from "@/app/(dash)/inbox/SyncButton";
import { Flash, NoProfile } from "@/app/(dash)/queue/shared";
import { linkMailAction, syncMailAction } from "@/app/actions/inbox";
import { getProfileContext } from "@/app/current-profile";
import { detailHref } from "@/core/dashboard/lists";
import { getDb } from "@/io/db/client";
import {
  INBOX_TABS,
  INBOX_TAB_LABELS,
  listInbox,
  loadMailSyncView,
  parseInboxTab,
  recentApplicationChoices,
  type ApplicationChoice,
  type InboxMail,
  type InboxTab,
} from "@/io/dashboard/inbox";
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

function href(tab: InboxTab, page: number): string {
  return `/inbox?tab=${tab}${page > 1 ? `&page=${page}` : ""}`;
}

function Mail({ mail, tab, choices }: { mail: InboxMail; tab: InboxTab; choices: ApplicationChoice[] }) {
  return (
    <li className={`rounded-lg border bg-white ${mail.important ? "border-indigo-300 ring-1 ring-indigo-200" : "border-neutral-200"}`}>
      <details open={mail.important && tab === "onemli"}>
        <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 p-3">
          {mail.classLabel ? (
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                mail.important ? "bg-indigo-600 text-white" : "bg-neutral-100 text-neutral-700"
              }`}
            >
              {mail.classLabel}
            </span>
          ) : (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">sınıflanmadı</span>
          )}
          <span className="font-medium text-neutral-900">{mail.subject ?? "(konu yok)"}</span>
          <span className="text-xs text-neutral-500">
            {mail.from ?? "—"} · {fmt(mail.receivedAt)}
          </span>
          {mail.application ? (
            <span className="text-xs text-neutral-600">
              → {mail.application.company} · {mail.application.title} ({mail.application.statusLabel})
            </span>
          ) : mail.linkable ? (
            <span className="text-xs text-amber-800">eşleşmedi</span>
          ) : null}
        </summary>

        <div className="space-y-3 border-t border-neutral-100 p-3">
          {mail.application && (
            <p className="text-sm">
              Bağlı başvuru:{" "}
              <Link href={detailHref(mail.application.id, "/inbox")} className="text-indigo-700 hover:underline">
                {mail.application.company} · {mail.application.title}
              </Link>
            </p>
          )}
          {mail.note && !mail.application && <p className="text-xs text-neutral-600">Not: {mail.note}</p>}
          {mail.class === "verification" && (
            <p role="note" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Kodu siteye kendin gir. Kod hiçbir yere otomatik kopyalanmaz.
            </p>
          )}
          {/* Mail text is data: plain text, escaped by React, links are not clickable. */}
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded bg-neutral-50 p-3 font-sans text-sm text-neutral-900">
            {mail.text || "(metin yok)"}
          </pre>
          {mail.textTruncated && <p className="text-xs text-neutral-500">Metin kısaltıldı.</p>}

          {(mail.linkable || mail.relinkable) && (
            <form action={linkMailAction} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="email" value={mail.id} />
              <input type="hidden" name="tab" value={tab} />
              <label className="text-sm text-neutral-700" htmlFor={`app-${mail.id}`}>
                {mail.relinkable ? "Yanlış eşleştiyse başka başvuruya taşı:" : "Başvuruya bağla:"}
              </label>
              <select
                id={`app-${mail.id}`}
                name="application"
                required
                defaultValue=""
                className="max-w-md rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm"
              >
                <option value="" disabled>
                  Başvuru seç…
                </option>
                {choices.filter((c) => c.id !== mail.application?.id).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-800 hover:bg-neutral-100"
              >
                {mail.relinkable ? "Taşı" : "Bağla"}
              </button>
            </form>
          )}
          {mail.relinkable && (
            <p className="text-xs text-neutral-500">
              Taşıyınca önceki başvurunun durumu geri alınmaz, ona bir not eklenir. Durumu yanlışsa{" "}
              <Link href={detailHref(mail.application!.id, "/inbox")} className="text-indigo-700 hover:underline">
                başvuru sayfasından
              </Link>{" "}
              düzelt.
            </p>
          )}
          {mail.linkable && (mail.class === "received" || mail.class === "rejected") && (
            <p className="text-xs text-neutral-500">Bağlayınca mailin sınıfı ({mail.classLabel}) başvuruya uygulanır.</p>
          )}
        </div>
      </details>
    </li>
  );
}

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ tab?: string; page?: string; msg?: string; err?: string }> }) {
  const { current } = await getProfileContext();
  if (!current) return <NoProfile title="Gelen kutusu" />;
  const sp = await searchParams;
  const tab = parseInboxTab(sp.tab);
  const db = getDb();
  const list = listInbox(db, current, { tab, page: Number(sp.page) || 1 });
  const sync = loadMailSyncView(db, current);
  const choices = list.rows.some((m) => m.linkable || m.relinkable) ? recentApplicationChoices(db, current) : [];

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-neutral-900">
        Gelen kutusu <span className="font-normal text-neutral-500">· {current}</span>
      </h1>

      <section className="space-y-2 rounded-lg border border-neutral-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <p className="text-neutral-700">Son senkron: {sync.lastSyncedAt ? fmt(sync.lastSyncedAt) : "hiç yapılmadı"}</p>
            {sync.lastError && (
              <p role="alert" className="mt-1 text-red-700">
                Son hata: {sync.lastError}
              </p>
            )}
          </div>
          <form action={syncMailAction}>
            <input type="hidden" name="tab" value={tab} />
            <SyncButton />
          </form>
        </div>
        <p className="text-xs text-neutral-500">
          Yalnızca başvurduğun şirketler ve başvuru sistemleriyle ilgili mailler alınır; diğerleri kaydedilmez. Sınıflamayı Claude yapar: /jat-mail {current}
        </p>
      </section>

      <Flash {...(sp.msg ? { msg: sp.msg } : {})} {...(sp.err ? { err: sp.err } : {})} />

      <nav aria-label="Gelen kutusu sekmeleri" className="flex flex-wrap gap-1 border-b border-neutral-200">
        {INBOX_TABS.map((t) => (
          <Link
            key={t}
            href={href(t, 1)}
            aria-current={t === tab ? "page" : undefined}
            className={
              t === tab
                ? "border-b-2 border-indigo-600 px-3 py-2 text-sm font-medium text-indigo-700"
                : "px-3 py-2 text-sm text-neutral-600 hover:text-neutral-900"
            }
          >
            {INBOX_TAB_LABELS[t]} <span className="text-xs text-neutral-400">({list.counts[t]})</span>
          </Link>
        ))}
      </nav>

      {list.rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-center text-sm text-neutral-500">Bu sekmede mail yok.</p>
      ) : (
        <ul className="space-y-2">
          {list.rows.map((m) => (
            <Mail key={m.id} mail={m} tab={tab} choices={choices} />
          ))}
        </ul>
      )}

      {list.pageCount > 1 && (
        <div className="flex items-center justify-between text-sm">
          {list.page > 1 ? (
            <Link href={href(tab, list.page - 1)} className="text-indigo-700 hover:underline">
              ← Önceki
            </Link>
          ) : (
            <span />
          )}
          <span className="text-neutral-500">
            {list.page} / {list.pageCount}
          </span>
          {list.page < list.pageCount ? (
            <Link href={href(tab, list.page + 1)} className="text-indigo-700 hover:underline">
              Sonraki →
            </Link>
          ) : (
            <span />
          )}
        </div>
      )}
    </div>
  );
}
