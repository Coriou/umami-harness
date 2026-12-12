/** Help text. */

import { versionLine } from "../version.js";
import { GLOBAL_OPTIONS, globalsFor, type OptionSpec } from "./args.js";
import type { CommandDef } from "./command.js";

const optionLines = (specs: readonly OptionSpec[]): string[] => {
  const left = specs.map((s) => `--${s.name}${s.value ? (s.kind === "optional" ? ` [${s.value}]` : ` ${s.value}`) : ""}`);
  const width = Math.max(...left.map((l) => l.length));
  return specs.map((s, i) => `  ${(left[i] ?? "").padEnd(width)}  ${s.help}`);
};

export function generalHelp(commands: readonly CommandDef[]): string {
  const width = Math.max(...commands.map((c) => c.name.length), 4);
  return [
    versionLine(),
    "Read-only, aggregate-only Umami analytics for agents and scripts, behind a privacy guard.",
    "",
    "usage: umami-harness <command> [options]",
    "",
    "commands:",
    ...commands.map((c) => `  ${c.name.padEnd(width)}  ${c.summary}`),
    `  ${"help".padEnd(width)}  help [command]`,
    "",
    "PERIOD = --days N | --from YYYY-MM-DD --to YYYY-MM-DD",
    "FILTER = --segment NAME|ID --referrer D[,D] --utm-source V[,V] --utm-medium V[,V] --utm-campaign V[,V]",
    "",
    "global options:",
    ...optionLines([...GLOBAL_OPTIONS, { name: "version", kind: "boolean", help: "print the version" }]),
    "",
    "Exit codes: 0 ok, 1 internal, 2 usage, 3 config, 4 auth, 5 privacy_guard, 6 upstream, 7 network, 10 findings.",
  ].join("\n");
}

export function commandHelp(c: CommandDef): string {
  return [
    `usage: umami-harness ${c.name}${c.synopsis ? ` ${c.synopsis}` : ""}`,
    "",
    c.summary,
    ...(c.details?.length ? ["", ...c.details] : []),
    ...(c.options.length ? ["", "options:", ...optionLines(c.options)] : []),
    "",
    "global options:",
    ...optionLines(globalsFor(c.name)),
  ].join("\n");
}
