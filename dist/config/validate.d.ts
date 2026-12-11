/**
 * Config validation: structure from the declarative spec (spec.ts), then the rules across fields. Every problem
 * is collected and reported in one run, each with its JSON path. Unknown keys are errors, with a suggestion.
 */
import type { HarnessConfig } from "./types.js";
export interface Problem {
    path: string;
    message: string;
}
/** Levenshtein distance, for "did you mean". */
export declare function distance(a: string, b: string): number;
export declare function suggest(key: string, known: readonly string[]): string | null;
/** Every problem of a raw config value (empty when valid). */
export declare function configProblems(raw: unknown): {
    problems: Problem[];
    value: unknown;
};
/** Validate a parsed config; throws one HarnessError (kind config) listing every problem. */
export declare function validateConfig(raw: unknown, file?: string): HarnessConfig;
/** `line:column` (1-based) of a character offset in `text`. */
export declare function lineColumn(text: string, offset: number): {
    line: number;
    column: number;
};
/** Where JSON.parse fails in `text` (a character offset), found from its message or by bisecting prefixes. */
export declare function jsonErrorOffset(text: string, message: string): number;
/** JSON.parse with a config error that names line:column and shows the source line. */
export declare function parseConfigJson(text: string, file: string): unknown;
