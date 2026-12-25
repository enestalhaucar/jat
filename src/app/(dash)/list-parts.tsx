import Link from "next/link";
import type { ReactNode } from "react";
import { SortSelect } from "@/app/components/SortSelect";
import { listHref, type ListPath, type Params, type SortKey } from "@/core/dashboard/lists";

/** Pieces the list pages (Başvurular, Kuyruk, Atlananlar) share: filter bar, sortable headers, pages. */

export const inputClass = "rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm";

export function many(v: string | string[] | undefined): string[] {
  return v === undefined ? [] : Array.isArray(v) ? v : [v];
}

export function one(v: string | string[] | undefined): string {
  return many(v)[0] ?? "";
}

export function Field({ label, grow = false, children }: { label: string; grow?: boolean; children: ReactNode }) {
  return <label className={`flex flex-col gap-1 text-xs text-neutral-600 ${grow ? "min-w-48 flex-1" : ""}`}>{label}{children}</label>;
}

/** GET form: every filter ends up in the address. `children` are the page's own filters. */
export function FilterBar({ path, params, sort, children }: { path: ListPath; params: Params; sort: SortKey; children?: ReactNode }) {
  const filtered = listHref(path, { ...params, sort: undefined, page: undefined }) !== path;
  return (
    // A new key per address: typed values follow the address after "Temizle" and the back button.
    <form key={listHref(path, params)} method="get" action={path} className="flex flex-wrap items-end gap-3 rounded-lg border border-neutral-200 bg-white p-3">
      {children}
      <Field label="Puan en az">
        <input type="number" name="min" min={0} max={100} placeholder="0" defaultValue={one(params.min)} className={`${inputClass} w-20`} />
      </Field>
      <Field label="Puan en çok">
        <input type="number" name="max" min={0} max={100} placeholder="100" defaultValue={one(params.max)} className={`${inputClass} w-20`} />
      </Field>
      <Field label="Ara (şirket veya başlık)" grow>
        <input type="search" name="q" defaultValue={one(params.q)} className={inputClass} />
      </Field>
      <Field label="Sırala">
        <SortSelect value={sort} className={inputClass} />
      </Field>
      <div className="flex gap-2">
        <button type="submit" className="rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700">
          Filtrele
        </button>
        {filtered && (
          <Link
            href={listHref(path, { sort: params.sort })}
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-100"
          >
            Temizle
          </Link>
        )}
      </div>
    </form>
  );
}

/** Column title that sorts by the column; a second click turns the order around when there are two. */
export function SortHeader({ path, params, sort, first, second, right = false, children }: {
  path: ListPath;
  params: Params;
  sort: SortKey;
  first: SortKey;
  second?: SortKey;
  right?: boolean;
  children: ReactNode;
}) {
  const active = sort === first || sort === second;
  const next = sort === first && second ? second : first;
  const up = sort === "score_asc" || sort === "date_asc" || sort === "company";
  return (
    <th className={`px-3 py-2 font-medium ${right ? "text-right" : ""}`} aria-sort={active ? (up ? "ascending" : "descending") : undefined}>
      <Link href={listHref(path, { ...params, sort: next, page: undefined })} className={`hover:underline ${active ? "text-indigo-700" : ""}`}>
        {children}
        {active ? (up ? " ↑" : " ↓") : ""}
      </Link>
    </th>
  );
}

export function Pager({ path, params, page, pageCount }: { path: ListPath; params: Params; page: number; pageCount: number }) {
  if (pageCount <= 1) return null;
  const link = (to: number, label: string) => (
    <Link href={listHref(path, { ...params, page: String(to) })} className="text-indigo-700 hover:underline">
      {label}
    </Link>
  );
  return (
    <nav aria-label="Sayfalar" className="flex items-center justify-between text-sm">
      {page > 1 ? link(page - 1, "← Önceki") : <span />}
      <span className="text-neutral-500">
        Sayfa {page} / {pageCount}
      </span>
      {page < pageCount ? link(page + 1, "Sonraki →") : <span />}
    </nav>
  );
}
