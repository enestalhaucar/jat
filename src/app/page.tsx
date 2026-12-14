import { getDb } from "@/io/db/client";
import { currentVersion } from "@/io/db/migrate";

// Never prerender: the DB is read per request, so `next build` must not open or create it.
export const dynamic = "force-dynamic";

export default function HomePage() {
  const version = currentVersion(getDb());
  const readAt = new Date().toISOString();
  return (
    <main className="mx-auto max-w-2xl p-8">
      <h1 className="text-2xl font-semibold">JAT</h1>
      <p className="mt-4">
        Veritabanı şema sürümü: <strong data-testid="schema-version">{version}</strong>
      </p>
      <p className="mt-1 text-sm text-neutral-500">Okunma zamanı: {readAt}</p>
    </main>
  );
}
