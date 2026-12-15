import { NewProfileForm } from "@/app/components/NewProfileForm";

export const dynamic = "force-dynamic";

export default function NewProfilePage() {
  return (
    <div>
      <h1 className="text-xl font-semibold text-neutral-900">Yeni profil</h1>
      <p className="mt-2 text-sm text-neutral-600">Her kişinin kendi profili olur: CV, tercihler, cevaplar ve başvurular ayrı tutulur.</p>
      <div className="mt-4 rounded-lg border border-neutral-200 bg-white p-4">
        <NewProfileForm />
      </div>
    </div>
  );
}
