import { knownJobUrl } from "@/core/rules/job-url";

/**
 * Public job boards of companies (RULES §4 "Şirket kariyer sayfaları"). Four hosting services
 * publish every company's open jobs as JSON, without an account: this file knows their addresses
 * and turns their answers into one shape. Pure; the requests are in src/io/boards/fetch.ts.
 */

export const BOARD_SITES = ["greenhouse", "lever", "ashby", "smartrecruiters"] as const;
export type BoardSite = (typeof BOARD_SITES)[number];

export interface Board {
  site: BoardSite;
  /** The company's name on the service: jobs.lever.co/<slug>. */
  slug: string;
  company: string;
}

export interface BoardPosting {
  site: BoardSite;
  slug: string;
  company: string;
  id: string;
  title: string;
  url: string;
  /** Every place the board lists for the job. */
  places: string[];
  /** null: the board has no such field. */
  remote: boolean | null;
  /** ISO time; null when missing. */
  published_at: string | null;
  /** Plain text; null when the list does not carry it (detailUrl). */
  text: string | null;
}

const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function isBoardSite(value: string): value is BoardSite {
  return (BOARD_SITES as readonly string[]).includes(value);
}

export function sameBoard(a: Pick<Board, "site" | "slug">, b: Pick<Board, "site" | "slug">): boolean {
  return a.site === b.site && a.slug.toLowerCase() === b.slug.toLowerCase();
}

/** companies.txt: "<site> <board> | <company>" lines; "#" starts a comment line. */
export function parseCompanies(text: string): Board[] {
  const boards: Board[] = [];
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const [address = "", company = ""] = line.split("|").map((p) => p.trim());
    const [site = "", slug = "", ...rest] = address.split(/\s+/);
    if (!isBoardSite(site) || !SLUG.test(slug) || rest.length > 0 || company === "") {
      throw new Error(`companies.txt line ${i + 1}: expected "<site> <board> | <company>", got ${JSON.stringify(line)}`);
    }
    boards.push({ site, slug, company });
  }
  return boards;
}

/** The board an address belongs to: a company's job list or one of its postings. null: not one of the four services. */
export function boardFromUrl(raw: string): Pick<Board, "site" | "slug"> | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const first = url.pathname.split("/").find((s) => s !== "") ?? "";
  let site: BoardSite;
  if (/^(?:job-)?boards(?:\.eu)?\.greenhouse\.io$/.test(host)) site = "greenhouse";
  else if (host === "jobs.lever.co") site = "lever"; // jobs.eu.lever.co has another API, not read here
  else if (host === "jobs.ashbyhq.com") site = "ashby";
  else if (host === "jobs.smartrecruiters.com" || host === "careers.smartrecruiters.com") site = "smartrecruiters";
  else return null;
  const slug = site === "greenhouse" && first === "embed" ? (url.searchParams.get("for") ?? "") : first;
  return SLUG.test(slug) ? { site, slug } : null;
}

/** Addresses of a company's open jobs. SmartRecruiters lists 100 at a time, so it is asked per country. */
export function listUrls(board: Pick<Board, "site" | "slug">, countries: readonly string[]): string[] {
  const slug = encodeURIComponent(board.slug);
  switch (board.site) {
    case "greenhouse":
      return [`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`];
    case "lever":
      return [`https://api.lever.co/v0/postings/${slug}?mode=json`];
    case "ashby":
      return [`https://api.ashbyhq.com/posting-api/job-board/${slug}`];
    case "smartrecruiters":
      return countries.map((c) => `https://api.smartrecruiters.com/v1/companies/${slug}/postings?limit=100&country=${encodeURIComponent(c.toLowerCase())}`);
  }
}

/** Where the text of a posting is when the list does not carry it. */
export function detailUrl(posting: Pick<BoardPosting, "site" | "slug" | "id">): string | null {
  const [slug, id] = [encodeURIComponent(posting.slug), encodeURIComponent(posting.id)];
  if (posting.site === "greenhouse") return `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs/${id}`;
  if (posting.site === "smartrecruiters") return `https://api.smartrecruiters.com/v1/companies/${slug}/postings/${id}`;
  return null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—", bull: "•", hellip: "…" };

function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, dec?: string, hex?: string, name?: string) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? whole;
    const code = dec ? Number(dec) : parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

export function htmlToText(html: string): string {
  const text = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(?:br|\/p|\/div|\/h\d|\/ul|\/ol|\/tr)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(text)
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

function isoTime(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const at = new Date(v);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

function places(...values: unknown[]): string[] {
  return [...new Set(values.map(str).filter((p) => p !== ""))];
}

type Parsed = Omit<BoardPosting, "site" | "slug" | "company">;

const PARSERS: Record<BoardSite, (body: unknown) => Parsed[]> = {
  greenhouse: (body) =>
    arr(obj(body).jobs).map((raw) => {
      const j = obj(raw);
      return {
        id: str(j.id),
        title: str(j.title),
        url: str(j.absolute_url),
        places: places(obj(j.location).name),
        remote: null,
        published_at: isoTime(j.first_published ?? j.updated_at),
        text: null,
      };
    }),
  lever: (body) =>
    arr(body).map((raw) => {
      const j = obj(raw);
      const c = obj(j.categories);
      const lists = arr(j.lists).map((l) => `${str(obj(l).text)}\n${htmlToText(str(obj(l).content))}`);
      return {
        id: str(j.id),
        title: str(j.text),
        url: str(j.hostedUrl),
        places: places(...arr(c.allLocations), c.location, j.country),
        remote: str(j.workplaceType) === "" || j.workplaceType === "unspecified" ? null : j.workplaceType === "remote",
        published_at: isoTime(j.createdAt),
        text: [str(j.descriptionPlain), ...lists, str(j.additionalPlain)].filter((t) => t !== "").join("\n\n"),
      };
    }),
  ashby: (body) =>
    arr(obj(body).jobs)
      .map(obj)
      .filter((j) => j.isListed !== false)
      .map((j) => ({
        id: str(j.id),
        title: str(j.title),
        url: str(j.jobUrl),
        places: places(j.location, ...arr(j.secondaryLocations).map((l) => obj(l).location)),
        remote: typeof j.isRemote === "boolean" ? j.isRemote : null,
        published_at: isoTime(j.publishedAt),
        text: str(j.descriptionPlain) || htmlToText(str(j.descriptionHtml)),
      })),
  smartrecruiters: (body) =>
    arr(obj(body).content).map((raw) => {
      const j = obj(raw);
      const loc = obj(j.location);
      const id = str(j.id);
      return {
        id,
        title: str(j.name),
        url: `https://jobs.smartrecruiters.com/${encodeURIComponent(str(obj(j.company).identifier))}/${encodeURIComponent(id)}`,
        places: places([str(loc.city), str(loc.country).toUpperCase()].filter((p) => p !== "").join(", ")),
        remote: typeof loc.remote === "boolean" ? loc.remote : null,
        published_at: isoTime(j.releasedDate),
        text: null,
      };
    }),
};

/** null: the answer is not a job list of this service (it changed, or the board is not a board). */
export function parseList(board: Board, body: unknown): BoardPosting[] | null {
  const list = { greenhouse: obj(body).jobs, lever: body, ashby: obj(body).jobs, smartrecruiters: obj(body).content }[board.site];
  if (!Array.isArray(list)) return null;
  return PARSERS[board.site](body)
    .filter((p) => p.id !== "" && p.title !== "" && /^https?:\/\//i.test(p.url))
    .map((p) => ({ site: board.site, slug: board.slug, company: board.company, ...p, url: postingUrl(board, p) }));
}

/**
 * Companies may give a Greenhouse job an address on their own site. It is kept when it carries the
 * job's id (gh_jid), which is what duplicates are found by; otherwise the hosted address is used.
 */
function postingUrl(board: Board, p: Parsed): string {
  if (board.site !== "greenhouse") return p.url;
  return knownJobUrl(new URL(p.url))?.id ? p.url : `https://job-boards.greenhouse.io/${board.slug}/jobs/${p.id}`;
}

export function parseDetail(site: BoardSite, body: unknown): string | null {
  const j = obj(body);
  // Greenhouse sends HTML that is itself escaped once more.
  if (site === "greenhouse") return htmlToText(decodeEntities(str(j.content))) || null;
  if (site !== "smartrecruiters") return null;
  const sections = Object.values(obj(obj(j.jobAd).sections)).map(obj);
  return sections.map((s) => `${str(s.title)}\n${htmlToText(str(s.text))}`.trim()).filter((t) => t !== "").join("\n\n") || null;
}
