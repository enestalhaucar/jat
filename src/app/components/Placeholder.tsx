/** Stand-in for a page a later step builds; the nav link works meanwhile. */
export function Placeholder({ title, step }: { title: string; step: string }) {
  return (
    <div>
      <h1 className="text-xl font-semibold text-neutral-900">{title}</h1>
      <p className="mt-3 text-sm text-neutral-500">Yakında: {step}</p>
    </div>
  );
}
