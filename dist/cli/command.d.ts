/** What a CLI command is: its options, what it needs before it runs (a connected harness, the config, or nothing), and how it runs. */
import type { Env } from "../config/load.js";
import type { LoadedConfig } from "../config/types.js";
import type { Harness } from "../core/harness.js";
import type { ParsedArgs, OptionSpec } from "./args.js";
import type { EnvelopeHead, Warning } from "./envelope.js";
/** A question asked on a terminal (init); absent when stdin is not a TTY. */
export type Prompt = (question: string, fallback?: string) => Promise<string>;
/** What every command gets, whatever it needs. */
export interface BaseContext {
    args: ParsedArgs;
    now: number;
    env: Env;
    /** The directory the CLI runs in (absolute). */
    cwd: string;
    json: boolean;
    fetch?: typeof fetch | undefined;
    sleep?: ((ms: number) => Promise<void>) | undefined;
    /** Retry notes and other side lines (stderr in text mode, warnings in --json). */
    log: (line: string) => void;
    /** Values never to print (a key, a password, a token): every output line is scrubbed of them. */
    addSecrets: (...values: (string | null | undefined)[]) => void;
    /** Ask on the terminal (init), or undefined when not interactive. */
    prompt?: Prompt | undefined;
    /** Every registered command (doctor and help use the list). */
    commands: readonly CommandDef[];
    /** --timeout: the total time one request may take, in ms. */
    timeoutMs?: number;
}
export interface CommandContext extends BaseContext {
    harness: Harness;
}
export interface ConfigContext extends BaseContext {
    loaded: LoadedConfig;
}
export interface CommandResult {
    data: unknown;
    text: string;
    warnings?: Warning[];
    /** Non-zero for --fail-on hits (exit 10, kind findings); the envelope stays ok. */
    exitCode?: number;
    /** True when the answer used a capability the privacy profile unlocks. */
    affected?: boolean;
    /** The detected Umami version (status, doctor), for the envelope's umami.version. */
    version?: {
        value: string;
        source: string;
    } | null;
    /** Envelope head fields a config-less command learned (doctor: the config it found). */
    head?: Partial<EnvelopeHead>;
}
interface CommandBase {
    name: string;
    summary: string;
    /** The synopsis after the command name. */
    synopsis: string;
    options: readonly OptionSpec[];
    /** Longer help text (lines). */
    details?: readonly string[];
    /** The most positional arguments it takes (default 0). */
    maxPositionals?: number;
}
/** A read command: runs on a connected harness (the config, the credential, the privacy profile). */
export interface HarnessCommand extends CommandBase {
    needs?: "harness";
    run(ctx: CommandContext): Promise<CommandResult>;
}
/** A command that needs the config but brings its own credential (provision). */
export interface ConfigCommand extends CommandBase {
    needs: "config";
    run(ctx: ConfigContext): Promise<CommandResult>;
}
/** A command that runs without a config (init, doctor, install-skill). */
export interface FreeCommand extends CommandBase {
    needs: "none";
    run(ctx: BaseContext): Promise<CommandResult>;
}
export type CommandDef = HarnessCommand | ConfigCommand | FreeCommand;
export {};
