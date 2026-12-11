/** Number helpers and text formatting for the reports. Pure. */
/** A number from Umami's answer (Postgres bigints arrive as strings); anything else is 0. */
export declare const num: (x: unknown) => number;
export declare const round: (x: number, d?: number) => number | null;
export declare const ratio: (a: unknown, b: unknown) => number;
/** A value against the previous period. `pct` is null when the previous value is 0. */
export interface Change {
    current: number;
    previous: number;
    delta: number;
    pct: number | null;
}
export declare function change(current: unknown, previous: unknown): Change;
/** A percentage change; with no previous value: "new" when there is a current one, "-" when both are 0. */
export declare const fmtPct: (p: number | null | undefined, current: unknown) => string;
export declare const fmtDelta: (d: number) => string;
/** A difference of two rates (0..1) in percentage points: "-27.3 pt". */
export declare const fmtPoints: (d: number) => string;
export declare const fmtDuration: (s: number) => string;
/** Left-aligned columns from rows of strings. */
export declare function table(rows: readonly (readonly unknown[])[], { gap }?: {
    gap?: string | undefined;
}): string;
/** How a hostname scope reads: "all hostnames", "www.example.com, example.com", or a description. */
export declare const hostsLabel: (hosts: readonly string[] | string) => string;
