import { notFound } from "next/navigation";
import { UploadTestForm } from "./upload-test-form";

// Development-only page for P2: proves whether the agent's browser can put a local file
// into an <input type="file">, the way job application forms ask for a CV.
export const dynamic = "force-dynamic";

export default function UploadTestPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <main className="mx-auto max-w-2xl p-8">
      <h1 className="text-2xl font-semibold">Dosya yükleme testi</h1>
      <p className="mt-2 text-sm text-neutral-500">
        Yalnızca geliştirme modunda açılır. Bir başvuru formundaki CV alanını taklit eder.
      </p>
      <UploadTestForm />
    </main>
  );
}
