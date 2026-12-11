import { versionLine } from "../version.js";

/** Placeholder until the commands land (P5). */
export async function runCli(argv: string[], _deps: Record<string, unknown> = {}): Promise<number> {
  if (argv.length === 1 && argv[0] === "--version") {
    process.stdout.write(`${versionLine()}\n`);
    return 0;
  }
  process.stderr.write("umami-harness: no commands yet\n");
  return 2;
}
