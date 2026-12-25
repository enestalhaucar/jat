import { applyUpdateAction } from "@/app/actions/update";
import { PendingButton } from "@/app/components/PendingButton";
import { checkForUpdate } from "@/io/update/check";

/** "Yeni sürüm var": what is new and a button; nothing is shown when JAT is up to date or offline. */
export async function UpdateBanner() {
  const update = await checkForUpdate();
  if (!update.available) return null;
  const notes = update.releases.flatMap((r) => r.notes);
  return (
    <aside aria-label="Yeni sürüm" className="border-b border-indigo-200 bg-indigo-50 px-5 py-3 text-sm text-indigo-950">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>
          <span className="font-semibold">Yeni JAT sürümü var: {update.latest}</span> (sende {update.current}). Profilin ve başvuruların yerinde kalır.
        </p>
        <form action={applyUpdateAction}>
          <PendingButton primary pendingText="Güncelleniyor, bir dakika sürebilir…">
            Güncelle
          </PendingButton>
        </form>
      </div>
      {notes.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer text-indigo-800">Neler değişti?</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </details>
      )}
    </aside>
  );
}
