#!/usr/bin/env node
/**
 * The CLI entry point. It checks the Node.js version BEFORE importing anything else (everything else is
 * loaded with a dynamic import), so an old Node gets one clear line instead of a syntax error.
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { CliDeps } from "./run.js";

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

const NODE_FLOOR = 24;

/** The Node.js major version check: null when fine, else the message to print. */
export function nodeTooOld(version: string = process.versions.node): string | null {
  const major = Number.parseInt(version.split(".")[0] ?? "0", 10);
  return major >= NODE_FLOOR ? null : `umami-harness needs Node.js ${NODE_FLOOR} or newer (found ${version}): install it from https://nodejs.org`;
}

/** Run the CLI with `argv` (without the node and script paths) and return the exit code. */
export async function run(argv: string[], deps: CliDeps = {}): Promise<number> {
  const { runCli } = await import("./run.js");
  return runCli(argv, deps);
}

/** `run` with the process's own streams and environment. */
export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  return run(argv, { env: process.env });
}

/** True when this module is the process entry point (symlinked bin shims included). */
export function isMainModule(metaUrl: string, argv1: string | undefined): boolean {
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(argv1);
  } catch {
    return false;
  }
}

/* v8 ignore start -- the process entry; exercised by the CI smoke of the built CLI */
if (isMainModule(import.meta.url, process.argv[1])) {
  const old = nodeTooOld();
  if (old) {
    process.stderr.write(`${old}\n`);
    process.exitCode = 3;
  } else {
    process.exitCode = await main();
  }
}
/* v8 ignore stop */
