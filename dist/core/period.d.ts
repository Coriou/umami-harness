/**
 * Report periods, as Umami wants them: epoch milliseconds, both ends inclusive.
 *
 *   { days: N }          [now − N days, now]; the previous period is the N days before it.
 *   { from: D, to: D }   calendar days in the website's timezone, D at 00:00 to D' at 23:59:59.999 local time,
 *                        both validated, D' at most today; the previous period is the same number of calendar
 *                        days immediately before, also between local midnights (a DST change does not shift it).
 *   { week: W }          an ISO week (Monday to Sunday, local days): "last" (the last whole week), "this" or YYYY-Www; the
 *                        previous period is the week before. The current week runs to now (partial).
 *   { month: M }         a calendar month: "last", "this" or YYYY-MM; the previous period is the month before.
 *   compare: "year"      any of the above compared with the same days a year earlier (52 weeks for a week, so the
 *                        weekdays line up) instead of the span just before.
 *
 * A period that runs to now (today is not over) is compared with the same elapsed time of its previous period.
 * The previous period is always fetched with a SECOND explicit call: Umami's own `comparison` window differs
 * between versions. Pure functions; `now` is injected.
 */
export interface Range {
    startAt: number;
    endAt: number;
}
export type Compare = "previous" | "year";
/** The calendar unit a period was asked in (--week, --month). */
export type CalendarUnit = "week" | "month";
export interface ResolvedPeriod {
    current: Range;
    previous: Range;
    label: string;
    days: number;
    /** The period ends now, in the middle of today: both sides cover the same elapsed time. */
    partial?: boolean;
    /** The previous period is the same span a year earlier (52 weeks for a week), not the span just before. */
    compare?: "year";
    /** Asked as a calendar week or month. */
    unit?: CalendarUnit;
}
export type PeriodInput = {
    days: number;
    compare?: Compare;
} | {
    from: string;
    to: string;
    compare?: Compare;
} | {
    week: string;
    compare?: Compare;
} | {
    month: string;
    compare?: Compare;
} | ResolvedPeriod;
export declare function tzOffsetMs(t: number, tz: string): number;
/** The instant of 00:00 local time on calendar day `ymd` (YYYY-MM-DD) in `tz`. */
export declare function startOfDay(ymd: string, tz: string): number;
/** "YYYY-MM-DD" of instant `t` in `tz`. */
export declare function localDate(t: number, tz: string): string;
/** The calendar day `n` days after `ymd` (negative: before); pure date arithmetic, no time zone. */
export declare const addDays: (ymd: string, n: number) => string;
/** The calendar day `n` years after `ymd` (negative: before); 29 February becomes the 28th in a common year. */
export declare function addYears(ymd: string, n: number): string;
/** The Monday of the ISO week of `ymd`. */
export declare const weekStart: (ymd: string) => string;
/** The ISO week of `ymd`: YYYY-Www (the year that owns its Thursday). */
export declare function isoWeek(ymd: string): string;
/** The first local day of the series bucket that holds `ymd`. */
export declare const bucketOf: (ymd: string, unit: "day" | CalendarUnit) => string;
/**
 * @param o.days / o.from / o.to / o.week / o.month  the period (none: the last `defaultDays` days)
 * @param o.compare  "previous" (default) or "year"
 * @param o.tz  the website's IANA timezone
 */
export declare function resolvePeriod(o: {
    days?: number | null;
    from?: string | null;
    to?: string | null;
    week?: string | null;
    month?: string | null;
    compare?: Compare | null;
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
export interface Bucket extends Range {
    /** The bucket's first local day (a Monday for a week, the 1st for a month). */
    date: string;
    /** Its local days inside the range. */
    days: number;
    /** The range covers only part of the bucket. */
    partial: boolean;
}
/** A range split at local week (Monday) or month boundaries, in order. */
export declare function bucketWindows(r: Range, tz: string, unit: CalendarUnit): Bucket[];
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
 * day. The period keeps its local days up to yesterday (today is partial), at least one; the previous period
 * follows the period's own rule (the span just before, or a year earlier), in whole days too.
 */
export declare function wholePastDays(p: ResolvedPeriod, o: {
    now: number;
    tz: string;
}): ResolvedPeriod;
