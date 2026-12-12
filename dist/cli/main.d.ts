#!/usr/bin/env node
import type { CliDeps } from "./run.js";
import { nodeTooOld } from "./node.js";
export interface CliIo {
    stdout: (text: string) => void;
    stderr: (text: string) => void;
}
export { nodeTooOld };
/** What a caller of `run` may pass: the environment, the streams, fetch and the clock. Never extra commands. */
export type RunDeps = Omit<CliDeps, "commands">;
/** Run the CLI with `argv` (without the node and script paths) and return the exit code. */
export declare function run(argv: string[], deps?: RunDeps): Promise<number>;
/** `run` with the process's own streams and environment; questions are asked only on a terminal. */
export declare function main(argv?: string[]): Promise<number>;
/** True when this module is the process entry point (symlinked bin shims included). */
export declare function isMainModule(metaUrl: string, argv1: string | undefined): boolean;
