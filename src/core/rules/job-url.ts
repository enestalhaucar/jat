/**
 * Job identity inside a URL, per site (docs/sites/*.md). The same posting has many addresses: with
 * and without /apply, on two Greenhouse hosts, as a LinkedIn search with currentJobId, embedded in
 * a company page with gh_jid. Comparing addresses as text misses those, so the sites that put an id
 * into the URL are compared by that id.
 */

export type JobUrlSite = "linkedin" | "indeed" | "glassdoor" | "greenhouse" | "lever" | "ashby" | "workday" | "smartrecruiters";

export interface JobUrlId {
  site: JobUrlSite;
  /** The company's board or tenant; null when the URL does not name it (gh_jid on a company page). */
  board: string | null;
  id: string;
}

export interface KnownJobUrl {
  /** null: a page of the site that names no job (a search, Indeed's shared application form). */
  id: JobUrlId | null;
  /** One address for the job; null: keep the generic canonical form. */
  url: string | null;
}

interface Parts {
  /** Lower case, without "www.". */
  host: string;
  path: string[];
  param(name: string): string | null;
}

const LOCALE = /^[a-z]{2}-[a-z]{2}$/i;

function found(site: JobUrlSite, board: string | null, id: string, url: string | null): KnownJobUrl {
  return { id: { site, board: board?.toLowerCase() ?? null, id: id.toLowerCase() }, url };
}

const NO_JOB: KnownJobUrl = { id: null, url: null };

function onHost(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function linkedin({ host, path, param }: Parts): KnownJobUrl | null {
  if (!onHost(host, "linkedin.com")) return null;
  // /jobs/view/123 or /jobs/view/backend-developer-at-acme-123
  const viewed = path[0] === "jobs" && path[1] === "view" ? /(?:^|-)(\d+)$/.exec(path[2] ?? "")?.[1] : undefined;
  const id = viewed ?? param("currentjobid");
  return id ? found("linkedin", null, id, `https://linkedin.com/jobs/view/${id}`) : NO_JOB;
}

function indeed({ host, param }: Parts): KnownJobUrl | null {
  if (!onHost(host, "indeed.com")) return null;
  const id = param("jk") ?? param("vjk");
  return id ? found("indeed", null, id, `https://indeed.com/viewjob?jk=${encodeURIComponent(id)}`) : NO_JOB;
}

function glassdoor({ host, path, param }: Parts): KnownJobUrl | null {
  if (!/(?:^|\.)glassdoor\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(host)) return null;
  const id = param("jl") ?? param("joblistingid");
  return id ? found("glassdoor", null, id, `https://${host}/${path.join("/")}?jl=${encodeURIComponent(id)}`) : NO_JOB;
}

function greenhouse({ host, path, param }: Parts): KnownJobUrl | null {
  const boards = /^(?:job-)?boards(\.eu)?\.greenhouse\.io$/.exec(host);
  if (!boards) {
    const embedded = param("gh_jid");
    return embedded && /^\d+$/.test(embedded) ? found("greenhouse", null, embedded, null) : null;
  }
  const embed = path[0] === "embed";
  const board = embed ? param("for") : (path[0] ?? null);
  const id = embed ? param("token") : path[1] === "jobs" ? path[2] : param("gh_jid");
  if (!id) return null;
  return found("greenhouse", board, id, board ? `https://boards${boards[1] ?? ""}.greenhouse.io/${board.toLowerCase()}/jobs/${id}` : null);
}

function lever({ host, path }: Parts): KnownJobUrl | null {
  if (!/^jobs(?:\.eu)?\.lever\.co$/.test(host) || !path[0] || !path[1]) return null;
  return found("lever", path[0], path[1], `https://${host}/${path[0]}/${path[1]}`);
}

function ashby({ host, path, param }: Parts): KnownJobUrl | null {
  if (host !== "jobs.ashbyhq.com") {
    const embedded = param("ashby_jid");
    return embedded ? found("ashby", null, embedded, null) : null;
  }
  return path[0] && path[1] ? found("ashby", path[0], path[1], `https://${host}/${path[0]}/${path[1]}`) : null;
}

function workday({ host, path }: Parts): KnownJobUrl | null {
  const own = /^([a-z0-9-]+)\.(?:wd\d+\.)?myworkdayjobs\.com$/.exec(host);
  const shared = /^(?:wd\d+\.)?myworkdaysite\.com$/.test(host);
  if (!own && !shared) return null;
  const rest = LOCALE.test(path[0] ?? "") ? path.slice(1) : path;
  const tenant = own ? own[1]! : rest[0] === "recruiting" ? (rest[1] ?? null) : null;
  const end = rest.indexOf("apply");
  const posting = end === -1 ? rest : rest.slice(0, end);
  // …/job/Istanbul/Backend-Developer_JR-100: the requisition number follows the last underscore
  const id = /_([^_]*\d[^_]*)$/.exec(posting.at(-1) ?? "")?.[1];
  const url = `https://${host}/${posting.join("/")}`;
  return id ? found("workday", tenant, id, url) : { id: null, url };
}

function smartrecruiters({ host, path }: Parts): KnownJobUrl | null {
  if (!onHost(host, "smartrecruiters.com")) return null;
  const id = /^(\d{6,})(?:-|$)/.exec(path[1] ?? "")?.[1];
  return id && path[0] ? found("smartrecruiters", path[0], id, `https://jobs.smartrecruiters.com/${path[0]}/${id}`) : null;
}

const SITES = [linkedin, indeed, glassdoor, greenhouse, lever, ashby, workday, smartrecruiters];

/** null: not a site we know; the address itself is all there is. */
export function knownJobUrl(url: URL): KnownJobUrl | null {
  const params = new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v.trim()]));
  const parts: Parts = {
    host: url.hostname.toLowerCase().replace(/^www\./, ""),
    path: url.pathname.split("/").filter((s) => s !== ""),
    param: (name) => params.get(name) || null,
  };
  for (const site of SITES) {
    const known = site(parts);
    if (known) return known;
  }
  return null;
}

export function sameJobId(a: JobUrlId, b: JobUrlId): boolean {
  return a.site === b.site && a.id === b.id && (a.board === null || b.board === null || a.board === b.board);
}
