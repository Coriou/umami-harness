/**
 * Argument parsing: `umami-harness <command> [options]`. Options are `--name value` or boolean `--flag`. A repeated
 * option, an unknown option, or an option the command does not take is a usage error naming the command's options.
 */

import { usageError } from "../errors.js";

/** boolean: a flag; value: `--name VALUE`; optional: `--name` alone (value "") or `--name VALUE`. */
export type OptionKind = "boolean" | "value" | "optional";
export interface OptionSpec {
  name: string;
  kind: OptionKind;
  /** Shown in help: the value's placeholder. */
  value?: string;
  help: string;
  /** The privacy profiles that accept it (absent: every profile). Help lists it only under these. */
  profiles?: readonly ("strict" | "attribution")[];
  /** Parsed (so the guard can refuse it with exit 5) but never listed in help. */
  hidden?: boolean;
}

/** Options shared across commands. */
export const GLOBAL_OPTIONS: readonly OptionSpec[] = Object.freeze([
  { name: "json", kind: "boolean", help: "print one JSON document (umami-harness.v1) on stdout" },
  { name: "config", kind: "value", value: "PATH", help: "the config file (default: umami-harness.config.json, found from the current directory up)" },
  { name: "website", kind: "value", value: "KEY", help: "the configured website to read (default: defaultWebsite or the only one)" },
  { name: "dotenv", kind: "value", value: "PATH", help: "read credentials from this file instead of the config's dotenv" },
  { name: "timeout", kind: "value", value: "SECONDS", help: "the most one request may take, retries included (default 30); past it: exit 7, TIMEOUT" },
  { name: "help", kind: "boolean", help: "show help; nothing runs" },
]);

export function globalsFor(command: string | null): readonly OptionSpec[] {
  return GLOBAL_OPTIONS.filter(({ name, kind }) => {
    if (kind === "boolean") return true;
    if (command === "init" || command === "install-skill") return false;
    if (name === "timeout") return command !== "provision";
    return name !== "website" || (command !== "provision" && command !== "doctor");
  });
}

export interface ParsedArgs {
  positional: string[];
  flags: Record<string, boolean>;
  opts: Record<string, string>;
}

/** A first pass that only finds --json, --help and --version (so errors can be shaped before the full parse). */
export function sniff(argv: readonly string[]): { json: boolean; help: boolean; version: boolean } {
  return { json: argv.includes("--json"), help: argv.includes("--help") || argv.includes("-h"), version: argv.includes("--version") };
}

/** Parse argv against the global options plus a command's own. */
export function parseArgs(argv: readonly string[], command: string | null, specs: readonly OptionSpec[]): ParsedArgs {
  const all = [...globalsFor(command), ...specs];
  const byName = new Map(all.map((s) => [s.name, s]));
  const positional: string[] = [];
  const flags: Record<string, boolean> = {};
  const opts: Record<string, string> = {};
  // As help lists them: never a hidden option, a profile-bound one only as such (the profile is not known yet).
  const offered = (): string => {
    const shown = specs.filter((s) => !s.hidden);
    const names = (list: readonly OptionSpec[]): string => list.map((s) => `--${s.name}`).join(", ");
    const all = shown.filter((s) => !s.profiles || s.profiles.includes("strict"));
    const bound = shown.filter((s) => s.profiles && !s.profiles.includes("strict"));
    return `${all.length ? names(all) : "none of its own"}${bound.length ? `; under the attribution profile also ${names(bound)}` : ""}`;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = arg.slice(2, eq === -1 ? undefined : eq);
    const spec = byName.get(name);
    if (!spec && GLOBAL_OPTIONS.some((g) => g.name === name)) {
      const fix = command === "provision" || command === "doctor"
        ? `${command} covers all configured websites. Use --config PATH to select a configuration with the intended scope`
        : command === "init" ? "run init in the target project and use --website-id UUID to select the website" : "run install-skill in the target project";
      throw usageError("OPTION_NOT_APPLICABLE", `--${name} does not apply to ${command}`, fix);
    }
    if (!spec) {
      throw usageError("UNKNOWN_OPTION", `unknown option --${name}${command ? ` for ${command} (its options: ${offered()})` : ""}`, command ? `umami-harness help ${command}` : "umami-harness help");
    }
    if (name in flags || name in opts) throw usageError("UNKNOWN_OPTION", `--${name} given more than once`);
    if (spec.kind === "boolean") {
      if (eq !== -1) throw usageError("BAD_VALUE", `--${name} takes no value`);
      flags[name] = true;
    } else if (spec.kind === "optional") {
      const next = argv[i + 1];
      if (eq !== -1) opts[name] = arg.slice(eq + 1);
      else if (next !== undefined && !next.startsWith("-")) {
        opts[name] = next;
        i++;
      } else opts[name] = "";
    } else {
      const v = eq !== -1 ? arg.slice(eq + 1) : argv[i + 1];
      if (v === undefined || !v.trim() || (eq === -1 && v.startsWith("--"))) throw usageError("MISSING_OPTION", `--${name} needs a value${spec.value ? ` (${spec.value})` : ""}`);
      opts[name] = v;
      if (eq === -1) i++;
    }
  }
  return { positional, flags, opts };
}

/** An integer option, or the default. */
export function intOpt(opts: Record<string, string>, name: string, fallback: number, { min = 1, max = 10_000 } = {}): number {
  const raw = opts[name];
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!/^-?\d+$/.test(raw.trim()) || !Number.isInteger(n) || n < min || n > max) throw usageError("BAD_VALUE", `--${name} must be an integer from ${min} to ${max} (got "${raw}")`);
  return n;
}
