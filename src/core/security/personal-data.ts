/**
 * Which repo paths are personal data and must never be committed.
 * Pure: takes repo-relative paths (forward slashes), returns the offending ones.
 */

const DB_SUFFIXES = [".db", ".db-wal", ".db-shm"];

export function isPersonalDataPath(rawPath: string): boolean {
  const p = rawPath.replace(/\\/g, "/").replace(/^\.\//, "");
  const base = p.slice(p.lastIndexOf("/") + 1);

  if (DB_SUFFIXES.some((s) => base.endsWith(s))) return true;
  if (p === "data" || p.startsWith("data/")) return true;

  if (p.startsWith("profiles/")) {
    // Secrets: any profile's .env, example included. Only .env.example is allowed.
    if (base === ".env") return true;
    return !p.startsWith("profiles/example/");
  }
  return false;
}

export function findPersonalData(paths: readonly string[]): string[] {
  return paths.filter((p) => p !== "" && isPersonalDataPath(p));
}
