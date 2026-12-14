import type { ReactNode } from "react";
import { addBlacklistAction, removeBlacklistAction } from "@/app/actions/blacklist";
import { getProfileContext } from "@/app/current-profile";
import { NO_EMPLOYER } from "@/core/profile/preflight";
import { loadProfileOrThrow } from "@/io/profile/load";
import { ProfileError } from "@/io/profile/errors";
import type { BlacklistType } from "@/io/profile/settings-form";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, string> = {
  added: "Eklendi.",
  exists: "Zaten listede, değişiklik yok.",
  removed: "Kaldırıldı.",
  absent: "Listede yoktu, değişiklik yok.",
};

const INPUT = "rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900";
const BUTTON = "rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700";

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-neutral-200 bg-white p-4">
      <h2 className="mb-3 text-sm font-semibold text-neutral-700">{title}</h2>
      {children}
    </section>
  );
}

function RemoveButton({ type, value }: { type: BlacklistType; value: string }) {
  return (
    <form action={removeBlacklistAction}>
      <input type="hidden" name="type" value={type} />
      <input type="hidden" name="value" value={value} />
      <button type="submit" className="text-sm text-red-700 hover:underline" aria-label={`Kaldır: ${value}`}>
        Kaldır
      </button>
    </form>
  );
}

function AddForm({ type, placeholder, withReason }: { type: BlacklistType; placeholder: string; withReason?: boolean }) {
  return (
    <form action={addBlacklistAction} className="mt-3 flex flex-wrap gap-2">
      <input type="hidden" name="type" value={type} />
      <input name="value" required placeholder={placeholder} aria-label={placeholder} className={`${INPUT} min-w-64 flex-1`} />
      {withReason && <input name="reason" placeholder="Neden (isteğe bağlı)" aria-label="Neden" className={INPUT} />}
      <button type="submit" className={BUTTON}>
        Ekle
      </button>
    </form>
  );
}

export default async function BlacklistPage({ searchParams }: { searchParams: Promise<{ msg?: string; err?: string }> }) {
  const { current } = await getProfileContext();
  const { msg, err } = await searchParams;
  if (!current) {
    return (
      <div>
        <h1 className="text-xl font-semibold text-neutral-900">Kara liste</h1>
        <p className="mt-3 text-sm text-neutral-500">Önce bir profil oluştur.</p>
      </div>
    );
  }

  let data;
  try {
    data = loadProfileOrThrow(current);
  } catch (e) {
    if (!(e instanceof ProfileError)) throw e;
    return (
      <div>
        <h1 className="text-xl font-semibold text-neutral-900">Kara liste</h1>
        <p className="mt-3 text-sm text-red-700">Profil dosyaları okunamadı: {e.message}</p>
      </div>
    );
  }
  const { blacklist, profile } = data;
  const employer = profile.current_employer.trim();
  const hasEmployer = employer !== "" && employer.toLowerCase() !== NO_EMPLOYER;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-neutral-900">
        Kara liste <span className="font-normal text-neutral-500">· {current}</span>
      </h1>

      {msg && MESSAGES[msg] && (
        <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">
          {MESSAGES[msg]}
        </p>
      )}
      {err && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          {err}
        </p>
      )}

      <Card title={`Şirketler (${blacklist.companies.length + (hasEmployer ? 1 : 0)})`}>
        <ul className="divide-y divide-neutral-100 text-sm">
          {hasEmployer && (
            <li className="flex items-center justify-between py-1.5">
              <span>
                {employer} <span className="ml-2 rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-600">otomatik</span>
              </span>
              <span className="text-xs text-neutral-500">Şu anki işveren, otomatik eklenir. Ayarlar &gt; Kimlik&apos;ten değişir.</span>
            </li>
          )}
          {blacklist.companies.map((c) => (
            <li key={c} className="flex items-center justify-between py-1.5">
              <span>{c}</span>
              <RemoveButton type="company" value={c} />
            </li>
          ))}
          {!hasEmployer && blacklist.companies.length === 0 && <li className="py-1.5 text-neutral-500">Boş</li>}
        </ul>
        <AddForm type="company" placeholder="Şirket adı" />
      </Card>

      <Card title={`İlanlar (${blacklist.jobs.length})`}>
        <ul className="divide-y divide-neutral-100 text-sm">
          {blacklist.jobs.map((j) => (
            <li key={j.url} className="flex items-center justify-between gap-3 py-1.5">
              <span className="min-w-0 break-all">
                {j.url}
                {j.reason && <span className="ml-2 text-xs text-neutral-500">({j.reason})</span>}
              </span>
              <RemoveButton type="job" value={j.url} />
            </li>
          ))}
          {blacklist.jobs.length === 0 && <li className="py-1.5 text-neutral-500">Boş</li>}
        </ul>
        <AddForm type="job" placeholder="İlan adresi (https://...)" withReason />
      </Card>

      <Card title={`Anahtar kelimeler (${blacklist.keywords.length})`}>
        <ul className="divide-y divide-neutral-100 text-sm">
          {blacklist.keywords.map((k) => (
            <li key={k} className="flex items-center justify-between py-1.5">
              <span>{k}</span>
              <RemoveButton type="keyword" value={k} />
            </li>
          ))}
          {blacklist.keywords.length === 0 && <li className="py-1.5 text-neutral-500">Boş</li>}
        </ul>
        <AddForm type="keyword" placeholder="Anahtar kelime" />
      </Card>
    </div>
  );
}
