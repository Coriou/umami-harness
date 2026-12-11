/** What a CLI command is: its options, whether it needs a config, and how it runs. */
import type { Harness } from "../core/harness.js";
import type { ParsedArgs, OptionSpec } from "./args.js";
import type { Warning } from "./envelope.js";
export interface CommandContext {
    args: ParsedArgs;
    harness: Harness;
    now: number;
}
export interface CommandResult {
    data: unknown;
    text: string;
    warnings?: Warning[];
    /** Non-zero for --fail-on hits (exit 10, kind findings); the envelope stays ok. */
    exitCode?: number;
    /** True when the answer used a capability the privacy profile unlocks. */
    affected?: boolean;
    /** The detected Umami version (status only), for the envelope's umami.version. */
    version?: {
        value: string;
        source: string;
    } | null;
}
export interface CommandDef {
    name: string;
    summary: string;
    /** The synopsis after the command name. */
    synopsis: string;
    options: readonly OptionSpec[];
    /** Longer help text (lines). */
    details?: readonly string[];
    run(ctx: CommandContext): Promise<CommandResult>;
}
