/**
 * The CLI: parse, connect, run one command, print the answer (text on stdout, or one JSON envelope), map errors to
 * exit codes. In --json mode stdout is exactly one document and stderr stays empty on success: retry notes and
 * warnings become fields. Every line printed is scrubbed of the credential's values.
 */
import { type Env } from "../config/load.js";
import type { CommandDef, Prompt } from "./command.js";
export interface CliDeps {
    env?: Env;
    cwd?: string;
    stdout?: (text: string) => void;
    stderr?: (text: string) => void;
    fetch?: typeof fetch;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    /** Extra commands registered by tests. */
    commands?: readonly CommandDef[];
    /** Asks a question on a terminal (init). The CLI entry sets it when stdin and stdout are TTYs. */
    prompt?: Prompt;
}
export declare function commandName(argv: readonly string[]): string | null;
/**
 * How the harness was started: through a package script (npm, pnpm, yarn, bun), through npx (npm exec), or directly
 * (a global install: the bare name is on PATH). Null for the bare name.
 */
export declare function hintPrefix(env: Env, root: string): string | null;
export declare function runCli(argv: string[], deps?: CliDeps): Promise<number>;
