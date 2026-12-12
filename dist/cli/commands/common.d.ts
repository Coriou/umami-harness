/** Options and checks shared by the read commands. */
import { refusePersonal } from "../../privacy/personal.js";
export { refusePersonal };
import { type ResolvedPeriod } from "../../core/period.js";
import type { Filter, Harness, HostChoice } from "../../core/harness.js";
import { type OptionSpec, type ParsedArgs } from "../args.js";
import type { Warning } from "../envelope.js";
export declare const PERIOD_OPTIONS: readonly OptionSpec[];
/** On the reports that compare with a previous period. */
export declare const COMPARE_OPTION: OptionSpec;
export declare const FILTER_OPTIONS: readonly OptionSpec[];
/** The filters on a report joined to conversions: accepted under the attribution profile only. */
export declare const ACQUISITION_OPTIONS: readonly OptionSpec[];
/** Filters a command always refuses (exit 5 rather than an unknown option): parsed, never listed. */
export declare const REFUSED_FILTER_OPTIONS: readonly OptionSpec[];
export declare const PAGE_OPTION: OptionSpec;
export declare const ALL_HOSTS: OptionSpec;
/** The period of a command's arguments, or the website default. */
export declare function periodArg(args: ParsedArgs, h: Harness, now: number, defaultDays: number): ResolvedPeriod;
export declare const explicitPeriod: (args: ParsedArgs) => boolean;
/** --compare on a form of a command that has no previous period. */
export declare const noCompare: (args: ParsedArgs, form: string) => void;
export declare const hostsArg: (args: ParsedArgs) => HostChoice;
export declare function filterArg(args: ParsedArgs): Filter | undefined;
export declare const isAnyStep: (v: string) => boolean;
export declare const isPathStep: (v: string) => boolean;
export declare const isEventStep: (v: string) => boolean;
/** Warnings every period answer may carry: the website's dated caveats, and no hostname filter. */
export declare function standardWarnings(h: Harness, command: string, data: unknown, o?: {
    allHosts?: boolean;
}): Warning[];
export declare const exclusive: (args: ParsedArgs, a: string, b: string) => void;
