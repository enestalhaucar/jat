import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkPersonalData } from "@/cli/commands/doctor";
import { HOOK_MARKER, installHook, uninstallHook } from "@/cli/commands/hooks";
import { CliError } from "@/cli/output";

let repo: string;

function git(...args: string[]) {
  return spawnSync("git", args, { cwd: repo, encoding: "utf8" });
}

function write(rel: string, content = "x\n") {
  const file = path.join(repo, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

beforeEach(() => {
  repo = mkdtempSync(path.join(os.tmpdir(), "jat-hooks-"));
  git("init", "-q");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("config", "commit.gpgsign", "false");
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe("checkPersonalData", () => {
  it("passes with a note outside a git repo", () => {
    const plain = mkdtempSync(path.join(os.tmpdir(), "jat-nogit-"));
    try {
      expect(checkPersonalData(plain)).toMatchObject({ name: "personal_data", ok: true });
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it("fails on tracked personal files and lists them in Turkish", () => {
    write("README.md");
    write("profiles/enes/profile.yaml");
    write("profiles/example/.env.example");
    git("add", "-f", ".");
    const c = checkPersonalData(repo);
    expect(c.ok).toBe(false);
    expect(c.detail).toContain("profiles/enes/profile.yaml");
    expect(c.detail).not.toContain("README.md");
    expect(c.detail).not.toContain(".env.example");
  });

  it("passes when only allowed files are tracked", () => {
    write("README.md");
    write("profiles/example/profile.yaml");
    git("add", ".");
    expect(checkPersonalData(repo).ok).toBe(true);
  });

  it("staged mode ignores deletions of a leaked file", () => {
    write("data/jat.db");
    git("add", "-f", ".");
    git("commit", "-q", "--no-verify", "-m", "leak");
    git("rm", "-q", "--cached", "data/jat.db");
    expect(checkPersonalData(repo, true).ok).toBe(true);
  });
});

describe("hooks install / uninstall", () => {
  it("installs an executable hook carrying our marker", () => {
    const r = installHook(repo);
    expect(r.path).toBe(path.join(repo, ".git", "hooks", "pre-commit"));
    const body = readFileSync(r.path, "utf8");
    expect(body).toContain(HOOK_MARKER);
    expect(body).not.toContain("__JAT_CODE_DIR__");
    expect(statSync(r.path).mode & 0o111).not.toBe(0);
  });

  it("is idempotent for our own hook", () => {
    installHook(repo);
    expect(installHook(repo).installed).toBe(true);
  });

  it("refuses to overwrite a foreign hook (HOOK_EXISTS)", () => {
    const file = path.join(repo, ".git", "hooks", "pre-commit");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "#!/bin/sh\necho mine\n");
    try {
      installHook(repo);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      expect((err as CliError).code).toBe("HOOK_EXISTS");
    }
    expect(readFileSync(file, "utf8")).toBe("#!/bin/sh\necho mine\n");
  });

  it("uninstall removes ours, leaves a foreign hook, and tolerates none", () => {
    expect(uninstallHook(repo).removed).toBe(false);
    const { path: file } = installHook(repo);
    expect(uninstallHook(repo).removed).toBe(true);
    expect(existsSync(file)).toBe(false);

    writeFileSync(file, "#!/bin/sh\necho mine\n");
    expect(() => uninstallHook(repo)).toThrowError(/bize ait değil/);
    expect(existsSync(file)).toBe(true);
  });

  it("throws NOT_GIT_REPO outside a repository", () => {
    const plain = mkdtempSync(path.join(os.tmpdir(), "jat-nogit-"));
    try {
      expect(() => installHook(plain)).toThrowError(/git deposu değil/);
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });
});

describe("pre-commit hook in a temp repo", () => {
  it("rejects a commit that stages a personal file", () => {
    installHook(repo);
    write("profiles/enes/profile.yaml");
    git("add", "-f", "profiles/enes/profile.yaml");
    const r = git("commit", "-q", "-m", "oops");
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("profiles/enes/profile.yaml");
    expect(git("log", "--oneline").status).not.toBe(0); // no commit was created
  }, 60_000);

  it("allows a commit of README.md", () => {
    installHook(repo);
    write("README.md");
    git("add", "README.md");
    const r = git("commit", "-q", "-m", "docs");
    expect(r.status, r.stderr).toBe(0);
  }, 60_000);

  it("lets a leaked file be removed from the index", () => {
    write("data/jat.db");
    git("add", "-f", "data/jat.db");
    git("commit", "-q", "--no-verify", "-m", "leak");
    installHook(repo);
    git("rm", "-q", "--cached", "data/jat.db");
    const r = git("commit", "-q", "-m", "remove leak");
    expect(r.status, r.stderr).toBe(0);
  }, 60_000);
});
