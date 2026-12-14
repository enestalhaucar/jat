import type { Command } from "commander";
import { printJson } from "@/cli/output";
import { profileAction } from "@/cli/commands/profile";
import { upsertCustomAnswer } from "@/io/profile/edit";
import { ProfileError } from "@/io/profile/errors";
import { updateProfileFile } from "@/io/profile/save";

export async function addAnswer(name: string, question: string, answer: string) {
  const q = question.trim();
  const a = answer.trim();
  if (q === "" || a === "") throw new ProfileError("INVALID_VALUE", "--question and --answer must not be empty");
  const { changed, result } = await updateProfileFile(name, "answers", (doc) => upsertCustomAnswer(doc, q, a));
  return { ok: true, name, status: result, changed, question: q, answer: a };
}

export function register(program: Command): void {
  const answers = program.command("answers").description("Form answer bank (answers.yaml).");

  answers
    .command("add")
    .description("Add a custom answer. The same question (case, punctuation and spacing ignored) replaces its answer.")
    .argument("<name>", "profile name")
    .requiredOption("--question <text>", "question as asked on the form")
    .requiredOption("--answer <text>", "answer given by the profile owner")
    .action((name: string, opts: { question: string; answer: string }) =>
      profileAction(async () => {
        printJson(await addAnswer(name, opts.question, opts.answer));
      }),
    );
}
