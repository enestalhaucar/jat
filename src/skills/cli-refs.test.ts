import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Command } from "commander";
import { beforeAll, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { parseExtractedJob } from "@/core/job/extracted";
import { decide } from "@/core/rules/decide";
import { makeBlacklist, makeProfile } from "@/core/rules/testing";
import { isApplicationStatus } from "@/core/status-values";
import { codeOf, type CommandRef, commandRefs, optionValues, problemOf } from "@/skills/markdown";

/** The product skills may only use what the CLI offers, and must not teach what RULES forbid. */

const SKILLS_DIR = path.resolve(".claude/skills");
const COMMANDS_DIR = path.resolve("src/cli/commands");
const SKILLS = ["jat-answer", "jat-mail", "jat-run", "jat-scan", "jat-setup", "jat-status"];

const files = readdirSync(SKILLS_DIR, { recursive: true, encoding: "utf8" })
  .filter((f) => f.startsWith("jat-") && f.endsWith(".md"))
  .sort()
  .map((name) => ({ name, text: readFileSync(path.join(SKILLS_DIR, name), "utf8") }));

function sources(dir: string): string {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("skills"))
    .map((f) => readFileSync(path.join(dir, f), "utf8"))
    .join("\n");
}

let program: Command;
let topLevel: string[];
beforeAll(async () => {
  // Not src/cli/index.ts: importing it runs the CLI with vitest's argv.
  program = new Command("jat");
  for (const file of readdirSync(COMMANDS_DIR).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
    const mod = (await import(pathToFileURL(path.join(COMMANDS_DIR, file)).href)) as { register(p: Command): void };
    mod.register(program);
  }
  topLevel = program.commands.map((c) => c.name());
});

const refsOf = (text: string) => commandRefs(text, topLevel);
const check = (text: string, complete = true) => problemOf(program, { line: 1, text, complete });

describe("skill files", () => {
  it("every planned skill exists with a name and a description with triggers", () => {
    expect([...new Set(files.map((f) => f.name.split(path.sep)[0]))]).toEqual(SKILLS);
    for (const skill of SKILLS) {
      const text = files.find((f) => f.name === path.join(skill, "SKILL.md"))!.text;
      const front = parseYaml(/^---\n([\s\S]*?)\n---\n/.exec(text)![1]!) as Record<string, string>;
      expect(front.name).toBe(skill);
      expect(front.description).toContain(`"/${skill}"`);
      expect(front.description!.length).toBeLessThan(1024);
    }
  });

  it("relative links point to existing files", () => {
    for (const { name, text } of files) {
      for (const m of text.matchAll(/\]\(((?!https?:)[^)#]+)\)/g)) {
        expect(existsSync(path.resolve(SKILLS_DIR, path.dirname(name), m[1]!)), `${name}: ${m[1]}`).toBe(true);
      }
    }
  });
});

describe("CLI references", () => {
  it("every command, option and choice in the skills exists", () => {
    const problems: string[] = [];
    let complete = 0;
    for (const { name, text } of files) {
      for (const ref of refsOf(text)) {
        if (ref.complete) complete++;
        const problem = problemOf(program, ref);
        if (problem) problems.push(`${name}:${ref.line} ${ref.text}: ${problem}`);
      }
    }
    expect(problems).toEqual([]);
    expect(complete).toBeGreaterThan(30);
  });

  it("pnpm is always called as `pnpm -s jat` (the dashboard and a fresh computer aside)", () => {
    for (const { name, text } of files) {
      const bad = [...text.matchAll(/pnpm (?!-s jat\b)(?!(?:dev|install|--version)\b)[^`\n]*/g)].map((m) => m[0]);
      expect(bad, name).toEqual([]);
    }
  });

  it("statuses and codes the skills name exist", () => {
    const known = sources(path.resolve("src"));
    for (const { name, text } of files) {
      for (const ref of refsOf(text).filter((r) => r.text.startsWith("app list"))) {
        for (const status of optionValues(ref, "--status").flatMap((v) => v.split(","))) {
          expect(isApplicationStatus(status), `${name}:${ref.line} ${status}`).toBe(true);
        }
      }
      for (const { line, text: code } of codeOf(text).inline) {
        for (const m of code.matchAll(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b(?!_)/g)) {
          expect(new RegExp(`\\b${m[0]}\\b`).test(known), `${name}:${line} ${m[0]}`).toBe(true);
        }
      }
    }
  });

  it("the run skill covers the calls that keep a submit safe, in order", () => {
    const apply = files.find((f) => f.name.endsWith("apply.md"))!.text;
    const fenced = refsOf(apply).filter((r) => r.complete).map((r) => r.text.split(" ").slice(0, 2).join(" "));
    const order = ["limits check", "app prepare", "cv build", "cv check", "cover check", "wait <profil>", "app applying", "app submitted"];
    expect(fenced.filter((c) => order.includes(c))).toEqual(order);
  });

  it("the checker itself catches drift", () => {
    expect(check("run start <profil> --mode real --max 15")).toBeNull();
    expect(check("run begin <profil>")).toContain("unknown command");
    expect(check("queue approve <profil> --app 1")).toContain("unknown command");
    expect(check("run start <profil> --mode real --turbo")).toContain("no option --turbo");
    expect(check("run start <profil>")).toContain("missing --mode");
    expect(check("run start <profil>", false)).toBeNull();
    expect(check("run start --mode real")).toContain("missing argument");
    expect(check("blocked add <p> --app 1 --reason QUESTION --text 'x'")).toContain("is not one of");
    expect(check(`job check <p> --url "https://x.test/$(id)"`)).toContain("outside single quotes");
    expect(check("job check <p> --url 'https://x.test' --title 'Women'\\''s Health'")).toBeNull();
    const refs: CommandRef[] = refsOf("`eval save` and `apply_url`\n```bash\npnpm -s jat wait \\\n  --seconds 5\n```");
    expect(refs.map((r) => [r.text, r.complete])).toEqual([["wait --seconds 5", true], ["eval save", false]]);
  });
});

/** Instructions RULES forbid. A line that says "don't" is fine, so each rule knows its negations. */
const NEGATED = /açma|okuma\b|isteme|kullanma|düzenleme\b|düzenlenmez|değiştirmezsin|değiştirme\b|profil sahibi|adımları ver/i;
const FORBIDDEN: { what: string; pattern: RegExp; unless?: RegExp }[] = [
  { what: "approving the queue", pattern: /queue approve/ },
  { what: "opening .env with a command", pattern: /\b(?:cat|less|head|tail|grep|source|cp|open|bat|sed)\b[^\n]*\.env(?!\.example|\w)/ },
  { what: "reading .env", pattern: /\.env\b[^\n]*(?:\boku\b|\baç\b|içeriğini|göster)/i, unless: NEGATED },
  { what: "editing profile YAML by hand", pattern: /(?:Edit|Write|sed|elle|düzenle)[^\n]*(?:\.yaml|YAML)|(?:\.yaml|YAML)[^\n]*(?:elle|düzenle)/i, unless: NEGATED },
  { what: "skipping preflight checks", pattern: /preflight[^\n`]*--skip/ },
];

const violations = (text: string) =>
  text.split("\n").flatMap((line, i) =>
    FORBIDDEN.filter((f) => f.pattern.test(line) && !f.unless?.test(line)).map((f) => `${i + 1}: ${f.what}`),
  );

describe("forbidden instructions", () => {
  it("no skill teaches them", () => {
    for (const { name, text } of files) expect(violations(text), name).toEqual([]);
  });

  it("the patterns catch what they are for", () => {
    for (const line of [
      "`queue approve` ile onayla",
      "cat profiles/enes/.env",
      "`.env` dosyasını oku ve kullanıcı adını al",
      "`profile.yaml` dosyasını Edit ile düzenle",
      "Edit `answers.yaml`",
      "pnpm -s jat preflight enes --skip mail",
    ]) {
      expect(violations(line), line).not.toEqual([]);
    }
    expect(violations("`.env` dosyasını açma, YAML dosyasını elle düzenleme")).toEqual([]);
  });
});

describe("worked extraction examples", () => {
  const text = files.find((f) => f.name.endsWith("extraction.md"))!.text;
  const examples = [...text.matchAll(/<!-- expect outcome=(\w+) score=(\d+) codes=([\w,]+) -->\n```json\n([\s\S]*?)\n```/g)];

  it("there are three: auto, skip, queue", () => {
    expect(examples.map((e) => e[1])).toEqual(["auto", "skip", "queue"]);
  });

  it.each(examples.map((e) => [e[1]!, Number(e[2]), e[3]!.split(","), e[4]!] as const))(
    "the %s example gets the documented decision",
    (outcome, score, codes, json) => {
      const parsed = parseExtractedJob(JSON.parse(json));
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
      const verdict = decide({
        job: parsed.job,
        profile: makeProfile(),
        blacklist: makeBlacklist(),
        listing: { url: "https://jobs.test/1", rawText: "posting text" },
        score,
        now: new Date("2026-12-15T09:00:00Z"),
      });
      expect(verdict).toMatchObject({ outcome, codes });
    },
  );
});
