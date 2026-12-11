/** `doctor`: is umami-harness ready in this project? Runs without a config (that is its first check). */
import type { BaseContext, CommandResult, FreeCommand } from "../command.js";
export declare function doctorResult(ctx: BaseContext, o?: {
    offline?: boolean;
    failOnWarn?: boolean;
}): Promise<CommandResult>;
export declare const doctor: FreeCommand;
