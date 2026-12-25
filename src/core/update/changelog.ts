/** Versions and CHANGELOG.md: "## 0.2.0 (2026-12-25)" headings with "- " items under them, newest first. */

export interface Release {
  version: string;
  date: string | null;
  notes: string[];
}

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

export function isVersion(v: unknown): v is string {
  return typeof v === "string" && VERSION.test(v);
}

/** a - b, by number: 0.10.0 is newer than 0.9.0. */
export function compareVersions(a: string, b: string): number {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

export function parseChangelog(text: string): Release[] {
  const releases: Release[] = [];
  for (const line of text.split(/\r?\n/)) {
    const head = /^## (\S+)(?: \((\d{4}-\d{2}-\d{2})\))?\s*$/.exec(line);
    if (head) {
      if (isVersion(head[1])) releases.push({ version: head[1], date: head[2] ?? null, notes: [] });
      continue;
    }
    const item = /^- (.+)$/.exec(line);
    if (item) releases.at(-1)?.notes.push(item[1]!.trim());
  }
  return releases;
}

/** What the owner gets by updating: every release after `current`, newest first. */
export function newerThan(releases: Release[], current: string): Release[] {
  return releases.filter((r) => compareVersions(r.version, current) > 0).sort((a, b) => compareVersions(b.version, a.version));
}
