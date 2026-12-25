"use client";

import { SORTS, type SortKey } from "@/core/dashboard/lists";

/** The order of a list; applies as soon as it is chosen, with the filters typed so far. */
export function SortSelect({ value, className }: { value: SortKey; className: string }) {
  return (
    <select name="sort" key={value} defaultValue={value} onChange={(e) => e.currentTarget.form?.requestSubmit()} className={className}>
      {Object.entries(SORTS).map(([key, label]) => (
        <option key={key} value={key}>
          {label}
        </option>
      ))}
    </select>
  );
}
