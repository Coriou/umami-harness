/**
 * Argument parsing: `umami-harness <command> [options]`. Options are `--name value` or boolean `--flag`. A repeated
 * option, an unknown option, or an option the command does not take is a usage error naming the command's options.
 */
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
export declare const GLOBAL_OPTIONS: readonly OptionSpec[];
export declare function globalsFor(command: string | null): readonly OptionSpec[];
export interface ParsedArgs {
    positional: string[];
    flags: Record<string, boolean>;
    opts: Record<string, string>;
}
/** A first pass that only finds --json, --help and --version (so errors can be shaped before the full parse). */
export declare function sniff(argv: readonly string[]): {
    json: boolean;
    help: boolean;
    version: boolean;
};
/** Parse argv against the global options plus a command's own. */
export declare function parseArgs(argv: readonly string[], command: string | null, specs: readonly OptionSpec[]): ParsedArgs;
/** An integer option, or the default. */
export declare function intOpt(opts: Record<string, string>, name: string, fallback: number, { min, max }?: {
    min?: number | undefined;
    max?: number | undefined;
}): number;
