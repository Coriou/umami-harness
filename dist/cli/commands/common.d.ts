/** Options and checks shared by the read commands. */
import { type ResolvedPeriod } from "../../core/period.js";
import type { Filter, Harness, HostChoice } from "../../core/harness.js";
import { type OptionSpec, type ParsedArgs } from "../args.js";
import type { Warning } from "../envelope.js";
export declare const PERIOD_OPTIONS: readonly OptionSpec[];
export declare const FILTER_OPTIONS: readonly OptionSpec[];
export declare const ALL_HOSTS: OptionSpec;
/** The period of a command's arguments, or the website default. */
export declare function periodArg(args: ParsedArgs, h: Harness, now: number, defaultDays: number): ResolvedPeriod;
export declare const explicitPeriod: (args: ParsedArgs) => boolean;
export declare const hostsArg: (args: ParsedArgs) => HostChoice;
export declare function filterArg(args: ParsedArgs): Filter | undefined;
export declare const isAnyStep: (v: string) => boolean;
export declare const isPathStep: (v: string) => boolean;
export declare const isEventStep: (v: string) => boolean;
/** Warnings every period answer may carry: the website's dated caveats, and no hostname filter. */
export declare function standardWarnings(h: Harness, command: string, data: unknown, o?: {
    allHosts?: boolean;
}): Warning[];
/**
 * A flag value that reads as one person's data (an e-mail address, a phone number, a long id) is a privacy refusal,
 * exit 5, like every other one; the value is not echoed. `name`: an event name, which the site chose, so only an
 * e-mail address or a phone number is refused (a digit, a date, a long number or a long name is ordinary naming).
 */
export declare function refusePersonal(flag: string, value: string | undefined, kind?: "value" | "name"): void;
export declare const exclusive: (args: ParsedArgs, a: string, b: string) => void;
