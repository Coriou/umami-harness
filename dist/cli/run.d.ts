/**
 * The CLI: parse, connect, run one command, print the answer (text on stdout, or one JSON envelope), map errors to
 * exit codes. In --json mode stdout is exactly one document and stderr stays empty on success: retry notes and
 * warnings become fields. Every line printed is scrubbed of the credential's values.
 */
import type { Env } from "../config/load.js";
import type { CommandDef } from "./command.js";
export interface CliDeps {
    env?: Env;
    cwd?: string;
    stdout?: (text: string) => void;
    stderr?: (text: string) => void;
    fetch?: typeof fetch;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    /** Extra commands (onboarding, provisioning) registered by later modules or tests. */
    commands?: readonly CommandDef[];
}
/** The command word: the first argument that is neither an option nor a global option's value. */
export declare function commandName(argv: readonly string[]): string | null;
export declare function runCli(argv: string[], deps?: CliDeps): Promise<number>;
