import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Command, CommanderError } from "commander";
import { closeAllDbs } from "@/io/db/client";
import { CliError, EXIT_OK, EXIT_UNEXPECTED, EXIT_USER, printJson } from "@/cli/output";

/** Every module in commands/ exports register(program); new commands never touch this file. */
export interface CommandModule {
  register(program: Command): void;
}

const COMMANDS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "commands");

function isCommandFile(file: string): boolean {
  return /\.(ts|js|mjs)$/.test(file) && !/\.(test|spec|d)\.[cm]?[tj]s$/.test(file) && !file.startsWith("_");
}

export async function buildProgram(): Promise<Command> {
  const program = new Command()
    .name("jat")
    .description("JAT CLI. Every command prints JSON to stdout. Exit: 0 ok, 2 user/rule error, 1 unexpected.")
    .exitOverride()
    .configureOutput({ writeErr: () => {} }) // errors are re-emitted as JSON below
    .showHelpAfterError(false);

  for (const file of readdirSync(COMMANDS_DIR).filter(isCommandFile).sort()) {
    const mod = (await import(pathToFileURL(path.join(COMMANDS_DIR, file)).href)) as Partial<CommandModule>;
    if (typeof mod.register !== "function") {
      throw new Error(`CLI command module ${file} does not export register(program)`);
    }
    mod.register(program);
  }
  return program;
}

export async function main(argv: string[]): Promise<number> {
  try {
    const program = await buildProgram();
    await program.parseAsync(argv);
    return process.exitCode === undefined ? EXIT_OK : Number(process.exitCode);
  } catch (err) {
    if (err instanceof CommanderError) {
      if (err.exitCode === 0) return EXIT_OK; // --help, --version
      printJson({ error: err.message.replace(/^error: /, ""), code: "USAGE" });
      return EXIT_USER;
    }
    if (err instanceof CliError) {
      printJson({ error: err.message, code: err.code, ...err.details });
      return EXIT_USER;
    }
    printJson({ error: err instanceof Error ? err.message : String(err), code: "UNEXPECTED" });
    return EXIT_UNEXPECTED;
  } finally {
    closeAllDbs();
  }
}

process.exitCode = await main(process.argv);
