/** Help text. */
import type { CommandDef } from "./command.js";
export declare function generalHelp(commands: readonly CommandDef[]): string;
export declare function commandHelp(c: CommandDef): string;
