import { APPLIED_BY_OWNER_LABEL } from "@/io/dashboard/application-actions";
import { DASHBOARD_TIME_ZONE } from "@/io/dashboard/overview";

export function safeHttpUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("tr-TR", { timeZone: DASHBOARD_TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric" });
}

export function Flash({ msg, err }: { msg?: string; err?: string }) {
  return (
    <>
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
    </>
  );
}

export function PostingLink({ url }: { url: string }) {
  const safe = safeHttpUrl(url);
  return safe ? (
    <a href={safe} target="_blank" rel="noreferrer noopener" className="text-indigo-700 hover:underline">
      İlanı aç
    </a>
  ) : (
    <span className="text-neutral-400">link yok</span>
  );
}

/** The owner applied on the site themselves: the job counts as applied and is never sent again. */
export function AppliedByOwnerForm({ appId, action, list }: { appId: number; action: (formData: FormData) => Promise<void>; list?: string }) {
  return (
    <form action={action}>
      <input type="hidden" name="app" value={appId} />
      {/* The list to come back to, with its filters. */}
      {list && <input type="hidden" name="list" value={list} />}
      <button
        type="submit"
        title="Bu ilana sitede kendin başvurduysan bas: başvuruldu sayılır, Claude göndermez"
        className="rounded-md border border-green-700 bg-white px-3 py-1.5 text-sm font-medium text-green-800 hover:bg-green-50"
      >
        {APPLIED_BY_OWNER_LABEL}
      </button>
    </form>
  );
}

export function NoProfile({ title }: { title: string }) {
  return (
    <div>
      <h1 className="text-xl font-semibold text-neutral-900">{title}</h1>
      <p className="mt-3 text-sm text-neutral-500">Önce bir profil oluştur (Genel bakış sayfasındaki kurulum adımları).</p>
    </div>
  );
}
