import Link from "next/link";
import { AppliedByOwnerForm, NoProfile, PostingLink, fmtDate, safeHttpUrl } from "@/app/(dash)/queue/shared";
import { markAppliedAction, resolveUncertainAction } from "@/app/actions/applications";
import { getProfileContext } from "@/app/current-profile";
import { detailHref, rowId } from "@/core/dashboard/lists";
import { getDb } from "@/io/db/client";
import { UNCERTAIN_CHOICES, UNCERTAIN_CHOICE_LABELS } from "@/io/dashboard/application-actions";
import { loadBlocked, type BlockedRow } from "@/io/dashboard/queue";

export const dynamic = "force-dynamic";

function isLogin(row: BlockedRow): boolean {
  return row.statusReason === "LOGIN_REQUIRED" || row.statusReason === "ACCOUNT_REQUIRED" || row.types.includes("login") || row.types.includes("account");
}

function Todo({ row, profile }: { row: BlockedRow; profile: string }) {
  if (row.uncertainSubmit) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-neutral-800">
          Gönder&apos;e basıldı ama sonucu kaydedilemedi. Başvurunun gidip gitmediğini işveren sitesinden veya e-postandan kontrol et, sonra karar ver.
        </p>
        <div className="flex flex-wrap gap-2">
          {UNCERTAIN_CHOICES.map((choice) => (
            <form key={choice} action={resolveUncertainAction}>
              <input type="hidden" name="app" value={row.applicationId} />
              <input type="hidden" name="list" value="/blocked" />
              <input type="hidden" name="choice" value={choice} />
              <button type="submit" className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-800 hover:bg-neutral-100">
                {UNCERTAIN_CHOICE_LABELS[choice]}
              </button>
            </form>
          ))}
        </div>
      </div>
    );
  }
  if (isLogin(row)) {
    return (
      <p className="text-sm text-neutral-800">
        <span className="font-medium">Giriş yap:</span> ilgili sitede Claude in Chrome profilinde oturum aç (şifreyi sen gir), sonra Claude Code&apos;da{" "}
        <code className="rounded bg-neutral-100 px-1.5 py-0.5">/jat-answer {profile}</code> çalıştır.
      </p>
    );
  }
  return (
    <p className="text-sm text-neutral-800">
      Claude Code&apos;da <code className="rounded bg-neutral-100 px-1.5 py-0.5">/jat-answer {profile}</code> çalıştır; cevabın bankaya eklenir ve başvuru yeniden denenir.
    </p>
  );
}

export default async function BlockedPage() {
  const { current } = await getProfileContext();
  if (!current) return <NoProfile title="Takılanlar" />;
  const rows = loadBlocked(getDb(), current);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-neutral-900">
        Takılanlar <span className="font-normal text-neutral-500">· {current}</span>
      </h1>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-center text-sm text-neutral-500">Takılan başvuru yok.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <li key={row.applicationId} id={rowId(row.applicationId)} className="scroll-mt-4 target:border-indigo-400 rounded-lg border border-neutral-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-neutral-900">
                    {row.company} <span className="text-neutral-400">·</span> {row.title}
                  </p>
                  <p className="mt-0.5 text-xs text-neutral-500">
                    Takıldı {fmtDate(row.since)} · <PostingLink url={row.postingUrl} />
                  </p>
                </div>
                <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-800">{row.statusReasonLabel ?? "neden bilinmiyor"}</span>
              </div>

              {row.items.length > 0 && (
                <ul className="mt-3 space-y-2 text-sm">
                  {row.items.map((b) => {
                    const link = safeHttpUrl(b.url);
                    return (
                      <li key={b.id} className="rounded-md bg-neutral-50 px-3 py-2">
                        <span className="font-medium text-neutral-900">{b.typeLabel}</span>
                        {b.text && <span className="whitespace-pre-wrap text-neutral-800">: {b.text}</span>}
                        {link && (
                          <>
                            {" "}
                            <a href={link} target="_blank" rel="noreferrer noopener" className="break-all text-indigo-700 hover:underline">
                              Sayfayı aç
                            </a>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="mt-3">
                <Todo row={row} profile={current} />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-neutral-600">
                <span>Bu ilana sitede kendin başvurduysan:</span>
                <AppliedByOwnerForm appId={row.applicationId} action={markAppliedAction} list="/blocked" />
              </div>
              <p className="mt-3 text-sm">
                <Link href={detailHref(row.applicationId, "/blocked")} className="text-indigo-700 hover:underline">
                  Başvuru detayı →
                </Link>
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
