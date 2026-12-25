/**
 * The dashboard's list pages and what their address may carry. The filters live in the address, so
 * the browser's back button keeps them; the menu, the detail page and the server actions carry them
 * on through the functions here. Everything read from an address is checked against this table, so a
 * crafted `back` can never lead out of these pages.
 */

export const LIST_PAGES = {
  "/applications": { label: "Başvurular", keys: ["status", "site", "from", "to", "q", "min", "max", "sort", "page"] },
  "/queue": { label: "Kuyruk", keys: ["site", "q", "min", "max", "sort"] },
  "/skipped": { label: "Atlananlar", keys: ["code", "q", "min", "max", "sort", "page"] },
  "/blocked": { label: "Takılanlar", keys: [] },
  "/inbox": { label: "Gelen kutusu", keys: [] },
} as const satisfies Record<string, { label: string; keys: readonly string[] }>;

export type ListPath = keyof typeof LIST_PAGES;

export function isListPath(path: string): path is ListPath {
  return Object.hasOwn(LIST_PAGES, path);
}

export type Params = Record<string, string | string[] | undefined>;

/** The list's address with the parameters it knows; empty ones and one-time messages are left out. */
export function listHref(path: ListPath, params: Params | URLSearchParams): string {
  const get = (key: string): string[] => {
    if (params instanceof URLSearchParams) return params.getAll(key);
    const v = params[key];
    return v === undefined ? [] : Array.isArray(v) ? v : [v];
  };
  const out = new URLSearchParams();
  for (const key of LIST_PAGES[path].keys as readonly string[]) {
    for (const value of get(key)) if (value.trim() !== "" && !(key === "page" && value === "1")) out.append(key, value);
  }
  const qs = out.toString();
  return qs ? `${path}?${qs}` : path;
}

/** Reads a `back` / `list` value: one of the list pages with known parameters, else null. */
export function parseListHref(raw: unknown): { href: string; path: ListPath; label: string } | null {
  if (typeof raw !== "string" || raw.length > 2000) return null;
  const cut = raw.indexOf("?");
  const path = cut < 0 ? raw : raw.slice(0, cut);
  if (!isListPath(path)) return null;
  return { href: listHref(path, new URLSearchParams(cut < 0 ? "" : raw.slice(cut + 1))), path, label: LIST_PAGES[path].label };
}

/** Adds one-time parameters (msg, err, back) to an address that may already have a query. */
export function withParams(href: string, extra: Record<string, string>): string {
  const qs = new URLSearchParams(extra).toString();
  return qs ? `${href}${href.includes("?") ? "&" : "?"}${qs}` : href;
}

/** A detail page that knows which list, with which filters, it was opened from. */
export function detailHref(applicationId: number, back: string): string {
  return withParams(`/applications/${applicationId}`, { back });
}

/** Where a row is on its list, so coming back lands on it. */
export function rowId(applicationId: number): string {
  return `app-${applicationId}`;
}

export const SORTS = {
  score_desc: "Puan: yüksekten düşüğe",
  score_asc: "Puan: düşükten yükseğe",
  date_desc: "Tarih: yeniden eskiye",
  date_asc: "Tarih: eskiden yeniye",
  company: "Şirket: A-Z",
} as const;

export type SortKey = keyof typeof SORTS;

export function parseSort(raw: string | undefined, fallback: SortKey): SortKey {
  return raw !== undefined && Object.hasOwn(SORTS, raw) ? (raw as SortKey) : fallback;
}

/** A score typed in a filter, 0-100; anything else means "no limit". */
export function parseScore(raw: string | undefined): number | null {
  const t = raw?.trim() ?? "";
  return /^\d{1,3}$/.test(t) && Number(t) <= 100 ? Number(t) : null;
}
