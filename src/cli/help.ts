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
    "PERIOD = --days N | --from YYYY-MM-DD --to YYYY-MM-DD | --week last|this|YYYY-Www | --month last|this|YYYY-MM",
    "FILTER = --segment NAME|ID --referrer D[,D] --utm-source V[,V] --utm-medium V[,V] --utm-campaign V[,V]",
    "",
    "global options:",
    ...optionLines([...GLOBAL_OPTIONS, { name: "version", kind: "boolean", help: "print the version" }]),
    "",
    "Exit codes: 0 ok, 1 internal, 2 usage, 3 config, 4 auth, 5 privacy_guard, 6 upstream, 7 network, 10 findings.",
  ].join("\n");
}

/**
 * The options help lists for a command under a profile: never the hidden ones; with a known profile, only those it
 * accepts; without a config (profile null), all of them, the profile-bound ones marked.
 */
export function visibleOptions(c: CommandDef, profile: "strict" | "attribution" | null): OptionSpec[] {
  return c.options
    .filter((o) => !o.hidden && (!profile || !o.profiles || o.profiles.includes(profile)))
    .map((o) => (!profile && o.profiles ? { ...o, help: `${o.help} (${o.profiles.join(" or ")} profile only)` } : o));
}

export function commandHelp(c: CommandDef, profile: "strict" | "attribution" | null = null): string {
  const options = visibleOptions(c, profile);
  return [
    `usage: umami-harness ${c.name}${c.synopsis ? ` ${c.synopsis}` : ""}`,
    "",
    c.summary,
    ...(c.details?.length ? ["", ...c.details] : []),
    ...(options.length ? ["", "options:", ...optionLines(options)] : []),
    "",
    "global options:",
    ...optionLines(globalsFor(c.name)),
  ].join("\n");
}
