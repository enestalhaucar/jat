import { type Board, BOARD_SITES, type BoardPosting, type BoardSite, detailUrl, listUrls, parseDetail, parseList } from "@/core/boards/boards";

/**
 * Reads the public job lists (src/core/boards/boards.ts). GET only, no account, nothing about the
 * owner in the request. A site that answers "too many requests" or refuses is left alone for the
 * rest of the scan, with no way around it (RULES §9).
 */

export type FetchLike = (url: string, init: { headers: Record<string, string>; signal: AbortSignal; redirect: "error" }) => Promise<Pick<Response, "status" | "ok" | "json">>;

const HEADERS = { "User-Agent": "jat-job-search", Accept: "application/json" };
const TIMEOUT_MS = 15_000;
/** Requests at the same time per site. */
const PER_SITE = 4;

export type FailCode = "NOT_FOUND" | "REFUSED" | "SITE_STOPPED" | "TIMEOUT" | "NO_CONNECTION" | "BAD_ANSWER";
export interface BoardFailure {
  site: BoardSite;
  board: string;
  company: string;
  code: FailCode;
}

type Answer = { ok: true; body: unknown } | { ok: false; code: FailCode };

/** One scan's requests; remembers which sites refused. */
export class BoardClient {
  private readonly stopped = new Set<BoardSite>();

  constructor(private readonly fetcher: FetchLike = fetch) {}

  /** A dropped connection or a timeout is tried once more; a refusal never is. */
  private async get(site: BoardSite, url: string): Promise<Answer> {
    const first = await this.once(site, url);
    return !first.ok && (first.code === "TIMEOUT" || first.code === "NO_CONNECTION") ? this.once(site, url) : first;
  }

  private async once(site: BoardSite, url: string): Promise<Answer> {
    if (this.stopped.has(site)) return { ok: false, code: "SITE_STOPPED" };
    try {
      const res = await this.fetcher(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
      if (res.status === 429 || res.status === 403) {
        this.stopped.add(site);
        return { ok: false, code: "REFUSED" };
      }
      if (res.status === 404) return { ok: false, code: "NOT_FOUND" };
      return res.ok ? { ok: true, body: await res.json() } : { ok: false, code: "BAD_ANSWER" };
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      return { ok: false, code: name === "TimeoutError" ? "TIMEOUT" : name === "SyntaxError" ? "BAD_ANSWER" : "NO_CONNECTION" };
    }
  }

  /** Every item's work, at most PER_SITE at once per site; sites run side by side. */
  private async perSite<T extends { site: BoardSite }>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
    const lanes = BOARD_SITES.flatMap((site) => {
      const queue = items.filter((i) => i.site === site);
      return Array.from({ length: Math.min(PER_SITE, queue.length) }, async () => {
        for (let item = queue.shift(); item; item = queue.shift()) await work(item);
      });
    });
    await Promise.all(lanes);
  }

  async lists(boards: readonly Board[], countries: readonly string[]): Promise<{ postings: BoardPosting[]; read: number; failed: BoardFailure[] }> {
    const postings: BoardPosting[] = [];
    const failed: BoardFailure[] = [];
    let read = 0;
    await this.perSite(boards, async (board) => {
      const found = new Map<string, BoardPosting>();
      for (const url of listUrls(board, countries)) {
        const answer = await this.get(board.site, url);
        const list = answer.ok ? parseList(board, answer.body) : null;
        if (list === null) {
          failed.push({ site: board.site, board: board.slug, company: board.company, code: answer.ok ? "BAD_ANSWER" : answer.code });
          return;
        }
        for (const p of list) found.set(p.id, p);
      }
      read += 1;
      postings.push(...found.values());
    });
    return { postings, read, failed };
  }

  /** The same postings with their text, where the list had none. It stays null when it cannot be read. */
  async withText(postings: readonly BoardPosting[]): Promise<BoardPosting[]> {
    const texts = new Map<BoardPosting, string | null>();
    await this.perSite(postings.filter((p) => p.text === null), async (p) => {
      const url = detailUrl(p);
      const answer = url === null ? null : await this.get(p.site, url);
      texts.set(p, answer?.ok ? parseDetail(p.site, answer.body) : null);
    });
    return postings.map((p) => (texts.has(p) ? { ...p, text: texts.get(p)! } : p));
  }
}
