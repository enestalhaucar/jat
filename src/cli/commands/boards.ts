import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { checkJob } from "@/cli/commands/job";
import { profileAction } from "@/cli/commands/profile";
import { CliError, printJson } from "@/cli/output";
import { type Board, boardFromUrl, type BoardPosting, type BoardSite, parseCompanies, sameBoard } from "@/core/boards/boards";
import { type Candidate, type PlaceFit, rank, sieve } from "@/core/boards/select";
import type { ProfileData } from "@/core/profile/schema";
import { matchKey } from "@/core/text";
import { BoardClient, type BoardFailure } from "@/io/boards/fetch";
import { getDb } from "@/io/db/client";
import { type Db, kvGet, kvSet } from "@/io/db/repo";
import { dataDir } from "@/io/paths";
import { loadProfileOrThrow } from "@/io/profile/load";
import { closedSites } from "@/io/runs";

/**
 * `jat boards` (RULES §4): reads the public job lists of companies' own career pages and answers
 * with the postings that may suit the profile. Records nothing: the agent reads each text and goes
 * on with `job add` and `eval save`, like for a posting found in the browser.
 */

/** The owner's own additions to companies.txt. */
const KV_KEY = "boards";
export const DEFAULT_LIMIT = 25;
/** So that one large company does not fill the answer. */
export const MAX_PER_COMPANY = 5;

const sharedBoards = () => parseCompanies(readFileSync(new URL("../../core/boards/companies.txt", import.meta.url), "utf8"));
const ownBoards = (db: Db, profile: string) => kvGet<Board[]>(db, profile, KV_KEY)?.value ?? [];

export function boardsFor(db: Db, profile: string): Board[] {
  const own = ownBoards(db, profile);
  return [...own, ...sharedBoards().filter((b) => !own.some((o) => sameBoard(o, b)))];
}

function boardOrThrow(url: string): Pick<Board, "site" | "slug"> {
  const board = boardFromUrl(url);
  if (!board) {
    throw new CliError("INVALID_URL", `not a job board of Greenhouse, Lever, Ashby or SmartRecruiters: ${JSON.stringify(url)}`);
  }
  return board;
}

export function addBoard(db: Db, profile: string, input: { url: string; company: string }) {
  const company = input.company.trim();
  if (company === "") throw new CliError("INVALID_VALUE", "--company must not be empty");
  const board: Board = { ...boardOrThrow(input.url), company };
  const known = boardsFor(db, profile).find((b) => sameBoard(b, board));
  if (known) return { added: false, ...known };
  kvSet(db, profile, KV_KEY, [...ownBoards(db, profile), board]);
  return { added: true, ...board };
}

export function removeBoard(db: Db, profile: string, url: string) {
  const board = boardOrThrow(url);
  const own = ownBoards(db, profile);
  const left = own.filter((b) => !sameBoard(b, board));
  if (left.length < own.length) kvSet(db, profile, KV_KEY, left);
  return { removed: left.length < own.length, ...board };
}

export interface ScanCandidate {
  site: BoardSite;
  company: string;
  title: string;
  location: string;
  url: string;
  role: Candidate["role"];
  place: PlaceFit;
  published_at: string | null;
  /** Plain text of the posting for `job add --raw-text-file`; null when it could not be read. */
  text_file: string | null;
}

export interface ScanAnswer {
  boards: number;
  postings: number;
  dropped: { role: number; seniority: number; location: number; known: number; blacklisted: number };
  candidates: ScanCandidate[];
  /** Suitable postings left out by --limit or MAX_PER_COMPANY. */
  more: number;
  failed: BoardFailure[];
  /** Sites closed today by a CAPTCHA, a block or errors; not asked. */
  sites_closed: BoardSite[];
}

/** The previous scan's texts are replaced: `job add` has stored the ones that matter. */
function writeTexts(profile: string, postings: readonly BoardPosting[]): (string | null)[] {
  const dir = path.join(dataDir(), profile, "board-scan");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return postings.map((p, i) => {
    if (p.text === null) return null;
    const file = path.join(dir, `${String(i + 1).padStart(2, "0")}-${p.site}-${p.slug.replace(/[^A-Za-z0-9-]+/g, "-")}.txt`);
    writeFileSync(file, `${p.title}\n${p.company}\nLocation: ${p.places.join(" / ")}${p.remote ? " (remote)" : ""}\n\n${p.text}\n`);
    return file;
  });
}

export async function scanBoards(
  db: Db,
  profile: string,
  data: ProfileData,
  opts: { limit?: number; company?: string; client?: BoardClient; now?: Date } = {},
): Promise<ScanAnswer> {
  if (!data.profile.sites.company_ats) {
    throw new CliError("SITE_DISABLED", "company career pages are switched off for this profile (sites.company_ats)", { site: "company_ats" });
  }
  const { limit = DEFAULT_LIMIT, client = new BoardClient() } = opts;
  let boards = boardsFor(db, profile);
  if (opts.company !== undefined) {
    const wanted = matchKey(opts.company);
    boards = boards.filter((b) => wanted !== "" && (matchKey(b.company).includes(wanted) || matchKey(b.slug) === wanted));
    if (boards.length === 0) throw new CliError("BOARD_NOT_FOUND", `no job board known for ${JSON.stringify(opts.company)}; add it with boards add`);
  }
  const closed = new Set(closedSites(db, profile, opts.now ?? new Date()).map((c) => c.site));
  const sites_closed = [...new Set(boards.map((b) => b.site))].filter((s) => closed.has(s));

  const countries = data.profile.location.onsite_countries;
  const { postings, read, failed } = await client.lists(boards.filter((b) => !closed.has(b.site)), countries);

  const dropped = { role: 0, seniority: 0, location: 0, known: 0, blacklisted: 0 };
  const kept: Candidate[] = [];
  for (const posting of postings) {
    const s = sieve(posting, data.profile);
    if (!s.keep) {
      dropped[s.why] += 1;
      continue;
    }
    const known = checkJob(db, profile, data, {
      url: posting.url,
      company: posting.company,
      title: posting.title,
      location: posting.places[0] ?? null,
      rawText: posting.text,
    });
    if (known.duplicate) dropped.known += 1;
    else if (known.blocked) dropped.blacklisted += 1;
    else kept.push({ posting, role: s.role, fit: s.fit });
  }

  const perCompany = new Map<string, number>();
  const chosen = rank(kept)
    .filter(({ posting }) => {
      const n = (perCompany.get(posting.company) ?? 0) + 1;
      perCompany.set(posting.company, n);
      return opts.company !== undefined || n <= MAX_PER_COMPANY;
    })
    .slice(0, limit);
  const files = writeTexts(profile, await client.withText(chosen.map((c) => c.posting)));
  return {
    boards: read,
    postings: postings.length,
    dropped,
    candidates: chosen.map(({ posting: p, role, fit }, i) => ({
      site: p.site,
      company: p.company,
      title: p.title,
      location: p.places.join(" / "),
      url: p.url,
      role,
      place: fit,
      published_at: p.published_at,
      text_file: files[i]!,
    })),
    more: kept.length - chosen.length,
    failed,
    sites_closed,
  };
}

function parseLimit(raw: string): number {
  const n = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || n < 1 || n > 100) throw new CliError("INVALID_VALUE", `--limit must be 1-100, got ${JSON.stringify(raw)}`);
  return n;
}

export function register(program: Command): void {
  const boards = program.command("boards").description("Companies' own career pages on Greenhouse, Lever, Ashby and SmartRecruiters (RULES §4).");

  boards
    .command("scan")
    .description("Reads the public job lists → {boards, postings, dropped, candidates[], more, failed, sites_closed}. Records nothing.")
    .argument("<profile>", "profile name")
    .option("--limit <n>", `at most this many candidates (default ${DEFAULT_LIMIT})`)
    .option("--company <company>", "only this company")
    .action((profile: string, opts: { limit?: string; company?: string }) =>
      profileAction(async () => {
        const limit = opts.limit === undefined ? undefined : parseLimit(opts.limit);
        printJson(await scanBoards(getDb(), profile, loadProfileOrThrow(profile), { limit, company: opts.company }));
      }),
    );

  boards
    .command("add")
    .description("Adds a company to this profile's scan → {added, site, slug, company}.")
    .argument("<profile>", "profile name")
    .requiredOption("--url <url>", "address of the company's job list or of one of its postings")
    .requiredOption("--company <company>", "company name")
    .action((profile: string, opts: { url: string; company: string }) =>
      profileAction(() => {
        loadProfileOrThrow(profile);
        printJson(addBoard(getDb(), profile, opts));
      }),
    );

  boards
    .command("remove")
    .description("Removes a company added with boards add → {removed, site, slug}. The shared list stays; use blacklist add for a company you never want.")
    .argument("<profile>", "profile name")
    .requiredOption("--url <url>", "address of the company's job list or of one of its postings")
    .action((profile: string, opts: { url: string }) =>
      profileAction(() => {
        loadProfileOrThrow(profile);
        printJson(removeBoard(getDb(), profile, opts.url));
      }),
    );

  boards
    .command("list")
    .description("→ {count, own[], boards[]}")
    .argument("<profile>", "profile name")
    .action((profile: string) =>
      profileAction(() => {
        loadProfileOrThrow(profile);
        const all = boardsFor(getDb(), profile);
        printJson({ count: all.length, own: ownBoards(getDb(), profile), boards: all });
      }),
    );
}
