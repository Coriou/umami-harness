/** Help text. */
import { type OptionSpec } from "./args.js";
import type { CommandDef } from "./command.js";
export declare function generalHelp(commands: readonly CommandDef[]): string;
/**
 * The options help lists for a command under a profile: never the hidden ones; with a known profile, only those it
 * accepts; without a config (profile null), all of them, the profile-bound ones marked.
 */
export declare function visibleOptions(c: CommandDef, profile: "strict" | "attribution" | null): OptionSpec[];
export declare function commandHelp(c: CommandDef, profile?: "strict" | "attribution" | null): string;
