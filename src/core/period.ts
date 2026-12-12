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

import { usageError } from "../errors.js";
import { MAX_DAYS } from "../privacy/profiles.js";

const DAY = 86_400_000;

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
export type PeriodInput = { days: number } | { from: string; to: string } | ResolvedPeriod;

/** The offset of `tz` from UTC at instant `t`, in ms. */
const FORMATTERS = new Map<string, Intl.DateTimeFormat>();
const formatterOf = (tz: string): Intl.DateTimeFormat => {
  let f = FORMATTERS.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    FORMATTERS.set(tz, f);
  }
  return f;
};

export function tzOffsetMs(t: number, tz: string): number {
  const parts = Object.fromEntries(
    formatterOf(tz)
      .formatToParts(new Date(t))
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  const wall = Date.UTC(+(parts.year ?? 0), +(parts.month ?? 1) - 1, +(parts.day ?? 1), +(parts.hour ?? 0), +(parts.minute ?? 0), +(parts.second ?? 0));
  return wall - Math.floor(t / 1000) * 1000;
}

/** The instant of 00:00 local time on calendar day `ymd` (YYYY-MM-DD) in `tz`. */
export function startOfDay(ymd: string, tz: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd ?? "");
  if (!m) throw usageError("BAD_VALUE", `not a date (YYYY-MM-DD): "${ymd}"`);
  const utc = Date.UTC(+(m[1] as string), +(m[2] as string) - 1, +(m[3] as string));
  if (new Date(utc).toISOString().slice(0, 10) !== ymd) throw usageError("BAD_VALUE", `not a calendar date: "${ymd}"`);
  let t = utc - tzOffsetMs(utc, tz);
  t = utc - tzOffsetMs(t, tz); // the offset at the local midnight itself (DST days)
  if (localDate(t, tz) !== ymd) {
    // Local midnight does not exist (clocks jump forward at 00:00, west of UTC): the day starts at the jump. Search
    // the first minute that is already on `ymd`.
    let lo = t;
    let hi = t + 3 * 3_600_000;
    while (hi - lo > 60_000) {
      const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000;
      if (localDate(mid, tz) === ymd) hi = mid;
      else lo = mid;
    }
    t = hi;
  }
  return t;
}

/** "HH:MM" of instant `t` in `tz`. */
const hhmm = (t: number, tz: string): string => new Date(t + tzOffsetMs(t, tz)).toISOString().slice(11, 16);

/** "YYYY-MM-DD" of instant `t` in `tz`. */
export function localDate(t: number, tz: string): string {
  return new Date(t + tzOffsetMs(t, tz)).toISOString().slice(0, 10);
}

/** The calendar day `n` days after `ymd` (negative: before); pure date arithmetic, no time zone. */
export const addDays = (ymd: string, n: number): string => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

const isResolved = (p: unknown): p is ResolvedPeriod => !!p && typeof p === "object" && "current" in p && "previous" in p;

/**
 * @param o.days / o.from / o.to  the period (none: the last `defaultDays` days)
 * @param o.tz  the website's IANA timezone
 */
export function resolvePeriod(o: { days?: number | null; from?: string | null; to?: string | null; now: number; tz: string; defaultDays?: number }): ResolvedPeriod {
  const { days = null, from = null, to = null, now, tz, defaultDays = 28 } = o;
  if ((from || to) && days !== null) throw usageError("CONFLICTING_OPTIONS", "give --days or --from/--to, not both");
  if (!from !== !to) throw usageError("MISSING_OPTION", "--from and --to go together");
  if (from && to) {
    const startAt = startOfDay(from, tz);
    startOfDay(to, tz);
    if (to < from) throw usageError("BAD_VALUE", `--from ${from} is after --to ${to}`);
    const today = localDate(now, tz);
    if (to > today) throw usageError("BAD_VALUE", `--to ${to} is after today (${today}, ${tz}): a period with future days would compare a part-empty period with a full one`);
    const n = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;
    if (n > MAX_DAYS) throw usageError("BAD_VALUE", `the period is longer than ${MAX_DAYS} days`);
    const prevStart = startOfDay(addDays(from, -n), tz);
    if (to === today) {
      // Today is not over: compare the same elapsed time, not a partial day with full ones.
      const elapsed = now - startAt;
      return {
        current: { startAt, endAt: now },
        previous: { startAt: prevStart, endAt: Math.min(prevStart + elapsed, startAt - 1) },
        label: `${from} → ${to} (${tz}), today to ${hhmm(now, tz)}, compared with the same elapsed time`,
        days: n,
        partial: true,
      };
    }
    return {
      current: { startAt, endAt: startOfDay(addDays(to, 1), tz) - 1 },
      previous: { startAt: prevStart, endAt: startAt - 1 },
      label: `${from} → ${to} (${tz})`,
      days: n,
    };
  }
  const n = days ?? defaultDays;
  if (!Number.isInteger(n) || n < 1 || n > MAX_DAYS) throw usageError("BAD_VALUE", `--days must be an integer from 1 to ${MAX_DAYS}`);
  const current = { startAt: now - n * DAY, endAt: now };
  return {
    current,
    previous: { startAt: current.startAt - n * DAY - 1, endAt: current.startAt - 1 },
    label: `last ${n} day(s), to ${localDate(now, tz)} ${hhmm(now, tz)} (${tz})`,
    days: n,
  };
}

/** A PeriodInput (library) resolved; undefined → the default. */
export function periodOf(p: PeriodInput | undefined, o: { now: number; tz: string; defaultDays: number }): ResolvedPeriod {
  if (isResolved(p)) {
    // Readers spread ranges into query parameters. Never pass through caller-supplied fields.
    const range = ({ startAt, endAt }: Range): Range => {
      if (!Number.isSafeInteger(startAt) || !Number.isSafeInteger(endAt) || startAt < 0 ||
          endAt < startAt || endAt > o.now || endAt - startAt > (MAX_DAYS + 1) * DAY) {
        throw usageError("BAD_VALUE", "invalid period bounds", `use epoch milliseconds in ascending order through now, or { days: 1 } to { days: ${MAX_DAYS} }`);
      }
      return { startAt, endAt };
    };
    return { current: range(p.current), previous: range(p.previous), label: p.label, days: p.days, ...(p.partial ? { partial: true } : {}) };
  }
  if (p && "from" in p) return resolvePeriod({ from: p.from, to: p.to, ...o });
  return resolvePeriod({ days: p && "days" in p ? p.days : null, ...o });
}

/** ISO strings of a range, for JSON output. */
export const isoRange = (r: Range): { start: string; end: string } => ({ start: new Date(r.startAt).toISOString(), end: new Date(r.endAt).toISOString() });

/** Every local day of a range, in order. */
export function daysOf({ startAt, endAt }: Range, tz: string): string[] {
  const days: string[] = [];
  for (let t = startAt; t <= endAt; t = Math.min(t + 3_600_000, endAt)) {
    const d = localDate(t, tz);
    if (days[days.length - 1] !== d) days.push(d);
    if (t === endAt) break;
  }
  return days;
}

/**
 * The local days of a range that it covers only in part: the first when the range starts after its midnight, the
 * last when it ends before its end (a rolling `--days N` window, or today so far). A series flags them, so an
 * average or a "days with no visits" count can leave them out.
 */
export function partialDays(r: Range, tz: string): string[] {
  const days = daysOf(r, tz);
  const first = days[0];
  const last = days[days.length - 1];
  if (!first || !last) return [];
  const out: string[] = [];
  if (r.startAt !== startOfDay(first, tz)) out.push(first);
  if (r.endAt < startOfDay(addDays(last, 1), tz) - 1 && !out.includes(last)) out.push(last);
  return out;
}

/**
 * Umami serves day buckets only for ranges of at most 7 calendar months (getAllowedUnits / getMinimumUnit,
 * src/lib/date.ts at 3.4.0 and 3.5.1); past that it silently substitutes months. A daily series is therefore read
 * in windows of at most this many local days.
 */
export const DAY_SERIES_WINDOW_DAYS = 90;

/** A range split at local midnights into windows of at most `maxDays` local days, in order. */
export function dayWindows({ startAt, endAt }: Range, tz: string, maxDays: number = DAY_SERIES_WINDOW_DAYS): Range[] {
  const out: Range[] = [];
  let from = startAt;
  while (from <= endAt) {
    const next = startOfDay(addDays(localDate(from, tz), maxDays), tz);
    const to = Math.min(endAt, next - 1);
    out.push({ startAt: from, endAt: to });
    from = to + 1;
  }
  return out;
}

/**
 * A period snapped to whole PAST local days, for answers that join events to how visitors arrived (the attribution
 * profile's unlocked capabilities). Small counts are withheld in those answers, but two windows that differ by a
 * few minutes would isolate the conversions in between (differencing); whole days make the finest difference one
 * day. The period keeps its local days up to yesterday (today is partial), at least one; the previous period is
 * the same number of days just before.
 */
export function wholePastDays(p: ResolvedPeriod, o: { now: number; tz: string }): ResolvedPeriod {
  const { now, tz } = o;
  const today = localDate(now, tz);
  // A rolling N × 24 hours can touch N or N+2 local days around a clock change.
  const rolling = !p.partial && localDate(p.current.endAt, tz) === today && p.current.endAt - p.current.startAt === p.days * DAY;
  const first = rolling ? addDays(today, -p.days) : localDate(p.current.startAt, tz);
  let last = localDate(p.current.endAt, tz);
  if (last >= today) last = addDays(today, -1);
  if (last < first) {
    throw usageError("BAD_VALUE", `an answer joined to how visitors arrived covers whole past days only, and this period has none before today (${today}, ${tz})`, "end the period yesterday or earlier (--days N counts the N whole days to yesterday here)");
  }
  const n = Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / DAY) + 1;
  const startAt = startOfDay(first, tz);
  const snapped = { startAt, endAt: startOfDay(addDays(last, 1), tz) - 1 };
  if (snapped.startAt === p.current.startAt && snapped.endAt === p.current.endAt && p.previous.endAt === startAt - 1 && p.previous.startAt === startOfDay(addDays(first, -n), tz)) return p;
  return {
    current: snapped,
    previous: { startAt: startOfDay(addDays(first, -n), tz), endAt: startAt - 1 },
    label: `${first} → ${last} (${tz}; whole past days, as every answer joined to how visitors arrived)`,
    days: n,
  };
}
