/**
 * Report periods, as Umami wants them: epoch milliseconds, both ends inclusive.
 *
 *   { days: N }          [now − N days, now]; the previous period is the N days before it.
 *   { from: D, to: D }   calendar days in the website's timezone, D at 00:00 to D' at 23:59:59.999 local time,
 *                        both validated, D' at most today; the previous period is the same number of calendar
 *                        days immediately before, also between local midnights (a DST change does not shift it).
 *
 * The previous period is always fetched with a SECOND explicit call: Umami's own `comparison` window differs
 * between versions. Pure functions; `now` is injected.
 */
export interface Range {
    startAt: number;
    endAt: number;
}
export interface ResolvedPeriod {
    current: Range;
    previous: Range;
    label: string;
    days: number;
    /** The period ends now, in the middle of today: both sides cover the same elapsed time. */
    partial?: boolean;
}
export type PeriodInput = {
    days: number;
} | {
    from: string;
    to: string;
} | ResolvedPeriod;
export declare function tzOffsetMs(t: number, tz: string): number;
/** The instant of 00:00 local time on calendar day `ymd` (YYYY-MM-DD) in `tz`. */
export declare function startOfDay(ymd: string, tz: string): number;
/** "YYYY-MM-DD" of instant `t` in `tz`. */
export declare function localDate(t: number, tz: string): string;
/** The calendar day `n` days after `ymd` (negative: before); pure date arithmetic, no time zone. */
export declare const addDays: (ymd: string, n: number) => string;
/**
 * @param o.days / o.from / o.to  the period (none: the last `defaultDays` days)
 * @param o.tz  the website's IANA timezone
 */
export declare function resolvePeriod(o: {
    days?: number | null;
    from?: string | null;
    to?: string | null;
    now: number;
    tz: string;
    defaultDays?: number;
}): ResolvedPeriod;
/** A PeriodInput (library) resolved; undefined → the default. */
export declare function periodOf(p: PeriodInput | undefined, o: {
    now: number;
    tz: string;
    defaultDays: number;
}): ResolvedPeriod;
/** ISO strings of a range, for JSON output. */
export declare const isoRange: (r: Range) => {
    start: string;
    end: string;
};
/** Every local day of a range, in order. */
export declare function daysOf({ startAt, endAt }: Range, tz: string): string[];
/**
 * The local days of a range that it covers only in part: the first when the range starts after its midnight, the
 * last when it ends before its end (a rolling `--days N` window, or today so far). A series flags them, so an
 * average or a "days with no visits" count can leave them out.
 */
export declare function partialDays(r: Range, tz: string): string[];
/**
 * Umami serves day buckets only for ranges of at most 7 calendar months (getAllowedUnits / getMinimumUnit,
 * src/lib/date.ts at 3.4.0 and 3.5.1); past that it silently substitutes months. A daily series is therefore read
 * in windows of at most this many local days.
 */
export declare const DAY_SERIES_WINDOW_DAYS = 90;
/** A range split at local midnights into windows of at most `maxDays` local days, in order. */
export declare function dayWindows({ startAt, endAt }: Range, tz: string, maxDays?: number): Range[];
/**
 * A period snapped to whole PAST local days, for answers that join events to how visitors arrived (the attribution
 * profile's unlocked capabilities). Small counts are withheld in those answers, but two windows that differ by a
 * few minutes would isolate the conversions in between (differencing); whole days make the finest difference one
 * day. The period keeps its local days up to yesterday (today is partial), at least one; the previous period is
 * the same number of days just before.
 */
export declare function wholePastDays(p: ResolvedPeriod, o: {
    now: number;
    tz: string;
}): ResolvedPeriod;
