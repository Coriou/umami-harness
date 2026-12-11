#!/usr/bin/env node
import type { CliDeps } from "./run.js";
export interface CliIo {
    stdout: (text: string) => void;
    stderr: (text: string) => void;
}
/** The Node.js major version check: null when fine, else the message to print. */
export declare function nodeTooOld(version?: string): string | null;
/** Run the CLI with `argv` (without the node and script paths) and return the exit code. */
export declare function run(argv: string[], deps?: CliDeps): Promise<number>;
/** `run` with the process's own streams and environment. */
export declare function main(argv?: string[]): Promise<number>;
/** True when this module is the process entry point (symlinked bin shims included). */
export declare function isMainModule(metaUrl: string, argv1: string | undefined): boolean;
