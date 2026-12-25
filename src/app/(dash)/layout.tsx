import { type ReactNode, Suspense } from "react";
import { getProfileContext } from "@/app/current-profile";
import { Nav } from "@/app/components/Nav";
import { ProfilePicker } from "@/app/components/ProfilePicker";
import { UpdateBanner } from "@/app/components/UpdateBanner";

// The profile list and cookie are read per request.
export const dynamic = "force-dynamic";

export default async function DashLayout({ children }: { children: ReactNode }) {
  const { profiles, current } = await getProfileContext();
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between border-b border-neutral-200 bg-white px-5 py-3">
        <span className="text-lg font-semibold tracking-tight text-indigo-700">JAT</span>
        <ProfilePicker profiles={profiles} current={current} />
      </header>
      {/* Asks GitHub now and then; the page does not wait for it. */}
      <Suspense fallback={null}>
        <UpdateBanner />
      </Suspense>
      <div className="flex flex-1">
        <aside className="w-52 shrink-0 border-r border-neutral-200 bg-white">
          <Nav />
        </aside>
        <main className="min-w-0 flex-1 p-6">
          <div className="mx-auto max-w-5xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
