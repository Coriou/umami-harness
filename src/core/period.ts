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

import { usageError } from "../errors.js";
import { MAX_DAYS } from "../privacy/profiles.js";

const DAY = 86_400_000;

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
export type PeriodInput =
  | { days: number; compare?: Compare }
  | { from: string; to: string; compare?: Compare }
  | { week: string; compare?: Compare }
  | { month: string; compare?: Compare }
  | ResolvedPeriod;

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

/** The calendar day `n` years after `ymd` (negative: before); 29 February becomes the 28th in a common year. */
export function addYears(ymd: string, n: number): string {
  const y = +ymd.slice(0, 4) + n;
  const md = ymd.slice(5);
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return `${String(y).padStart(4, "0")}-${md === "02-29" && !leap ? "02-28" : md}`;
}

/** The number of calendar days from `a` to `b`, both included. */
const dayCount = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY) + 1;

/** The last calendar day of the month of `ymd`. */
const monthEnd = (ymd: string): string => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7), 0)).toISOString().slice(0, 10);

/** The first day of the month before the month of `ymd`. */
const previousMonth = (ymd: string): string => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 2, 1)).toISOString().slice(0, 10);

/** The Monday of the ISO week of `ymd`. */
export const weekStart = (ymd: string): string => addDays(ymd, -((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7));

/** The ISO week of `ymd`: YYYY-Www (the year that owns its Thursday). */
export function isoWeek(ymd: string): string {
  const thursday = addDays(weekStart(ymd), 3);
  const year = thursday.slice(0, 4);
  const week = Math.floor((Date.parse(`${thursday}T00:00:00Z`) - Date.parse(`${year}-01-01T00:00:00Z`)) / DAY / 7) + 1;
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** The first local day of the series bucket that holds `ymd`. */
export const bucketOf = (ymd: string, unit: "day" | CalendarUnit): string => (unit === "week" ? weekStart(ymd) : unit === "month" ? `${ymd.slice(0, 7)}-01` : ymd);

/** The first and last day of a --week value ("last", "this" or YYYY-Www). */
function weekDays(value: string, today: string): [string, string, string] {
  let first: string;
  if (value === "last") first = addDays(weekStart(today), -7);
  else if (value === "this") first = weekStart(today);
  else {
    const m = /^(\d{4})-W(\d{2})$/.exec(value);
    const year = m ? +(m[1] as string) : NaN;
    const week = m ? +(m[2] as string) : NaN;
    // ISO week 1 holds 4 January; a year has 53 weeks when 28 December falls in week 53.
    const weeks = m ? +isoWeek(`${m[1]}-12-28`).slice(6) : 0;
    if (m && week === 53 && weeks === 52) throw usageError("BAD_VALUE", `--week ${value}: ${m[1]} has 52 ISO weeks (use ${m[1]}-W52, or the next year's W01)`);
    if (!m || week < 1 || week > weeks) throw usageError("BAD_VALUE", `--week takes last, this or an ISO week such as 2026-W49 (got "${value}")`);
    first = addDays(weekStart(`${String(year).padStart(4, "0")}-01-04`), (week - 1) * 7);
  }
  return [first, addDays(first, 6), isoWeek(first)];
}

/** The first and last day of a --month value ("last", "this" or YYYY-MM). */
function monthDays(value: string, today: string): [string, string, string] {
  let first: string;
  if (value === "last") first = previousMonth(today);
  else if (value === "this") first = `${today.slice(0, 7)}-01`;
  else {
    const m = /^(\d{4})-(\d{2})$/.exec(value);
    if (!m || +(m[2] as string) < 1 || +(m[2] as string) > 12) throw usageError("BAD_VALUE", `--month takes last, this or a month such as 2026-11 (got "${value}")`);
    first = `${value}-01`;
  }
  return [first, monthEnd(first), first.slice(0, 7)];
}

/**
 * The days of the period a period of local days [first, last] is compared with: the same span a year earlier
 * (52 weeks for a week), or the span just before (the week before, the month before, or the same number of days).
 */
function previousDays(first: string, last: string, o: { unit?: CalendarUnit | undefined; compare?: Compare | undefined }): [string, string] {
  if (o.compare === "year") return o.unit === "week" ? [addDays(first, -364), addDays(last, -364)] : [addYears(first, -1), addYears(last, -1)];
  if (o.unit === "week") return [addDays(first, -7), addDays(last, -7)];
  if (o.unit === "month") {
    const pf = previousMonth(first);
    if (last === monthEnd(first)) return [pf, monthEnd(pf)];
    const pl = addDays(pf, dayCount(first, last) - 1);
    return [pf, pl < monthEnd(pf) ? pl : monthEnd(pf)];
  }
  const n = dayCount(first, last);
  return [addDays(first, -n), addDays(first, -1)];
}

const COMPARED_WITH: Readonly<Record<string, string>> = { week: "52 weeks earlier", month: "a year earlier", days: "a year earlier" };

/**
 * Local days [first, last] (last may be after today: the period then runs to now), compared with `prev`. A period
 * that runs to now is compared with the same elapsed time of the previous one.
 */
function between(o: { first: string; last: string; name: string | null; now: number; tz: string; unit?: CalendarUnit | undefined; compare?: Compare | undefined }): ResolvedPeriod {
  const { first, last, now, tz } = o;
  const today = localDate(now, tz);
  const [prevFirst, prevLast] = previousDays(first, last, o);
  const startAt = startOfDay(first, tz);
  const prevStart = startOfDay(prevFirst, tz);
  const prevEnd = startOfDay(addDays(prevLast, 1), tz) - 1;
  const year = o.compare === "year" ? `; compared with ${prevFirst} → ${prevLast} (${COMPARED_WITH[o.unit ?? "days"]})` : "";
  const extra = { ...(o.compare === "year" ? { compare: "year" as const } : {}), ...(o.unit ? { unit: o.unit } : {}) };
  const base = `${o.name ? `${o.name}, ` : ""}${first} → ${last} (${tz})`;
  if (last >= today) {
    // Today is not over: compare the same elapsed time, not a partial day with full ones.
    const elapsed = now - startAt;
    const prevTo = Math.min(prevStart + elapsed, prevEnd, startAt - 1);
    const against = o.compare === "year" ? `${prevFirst} → ${localDate(prevTo, tz)} ${hhmm(prevTo, tz)} (${COMPARED_WITH[o.unit ?? "days"]})` : "the same elapsed time";
    return {
      current: { startAt, endAt: now },
      previous: { startAt: prevStart, endAt: prevTo },
      label: `${base}, ${last === today ? "today to" : `to ${today}`} ${hhmm(now, tz)}, compared with ${against}`,
      days: dayCount(first, today),
      partial: true,
      ...extra,
    };
  }
  return { current: { startAt, endAt: startOfDay(addDays(last, 1), tz) - 1 }, previous: { startAt: prevStart, endAt: prevEnd }, label: `${base}${year}`, days: dayCount(first, last), ...extra };
}

/** The same instant of local time a year earlier (29 February: the 28th). */
const yearEarlier = (t: number, tz: string): number => {
  const d = localDate(t, tz);
  return startOfDay(addYears(d, -1), tz) + (t - startOfDay(d, tz));
};

/**
 * @param o.days / o.from / o.to / o.week / o.month  the period (none: the last `defaultDays` days)
 * @param o.compare  "previous" (default) or "year"
 * @param o.tz  the website's IANA timezone
 */
export function resolvePeriod(o: { days?: number | null; from?: string | null; to?: string | null; week?: string | null; month?: string | null; compare?: Compare | null; now: number; tz: string; defaultDays?: number }): ResolvedPeriod {
  const { days = null, from = null, to = null, week = null, month = null, compare = null, now, tz, defaultDays = 28 } = o;
  const forms = [days !== null, !!(from || to), week !== null, month !== null].filter(Boolean).length;
  if (forms > 1) throw usageError("CONFLICTING_OPTIONS", "give one of --days, --from/--to, --week or --month");
  if (compare !== null && compare !== "previous" && compare !== "year") throw usageError("BAD_VALUE", `--compare takes previous or year (got "${String(compare)}")`);
  const cmp = compare ?? undefined;
  const today = localDate(now, tz);
  if (week !== null || month !== null) {
    const unit: CalendarUnit = week !== null ? "week" : "month";
    const [first, last, name] = unit === "week" ? weekDays(String(week), today) : monthDays(String(month), today);
    if (first > today) throw usageError("BAD_VALUE", `--${unit} ${name} starts after today (${today}, ${tz})`);
    return between({ first, last, name: `${unit} ${name}`, now, tz, unit, compare: cmp });
  }
  if (!from !== !to) throw usageError("MISSING_OPTION", "--from and --to go together");
  if (from && to) {
    startOfDay(from, tz);
    startOfDay(to, tz);
    if (to < from) throw usageError("BAD_VALUE", `--from ${from} is after --to ${to}`);
    if (to > today) throw usageError("BAD_VALUE", `--to ${to} is after today (${today}, ${tz}): a period with future days would compare a part-empty period with a full one`);
    if (dayCount(from, to) > MAX_DAYS) throw usageError("BAD_VALUE", `the period is longer than ${MAX_DAYS} days`);
    return between({ first: from, last: to, name: null, now, tz, compare: cmp });
  }
  const n = days ?? defaultDays;
  if (!Number.isInteger(n) || n < 1 || n > MAX_DAYS) throw usageError("BAD_VALUE", `--days must be an integer from 1 to ${MAX_DAYS}`);
  const current = { startAt: now - n * DAY, endAt: now };
  const label = `last ${n} day(s), to ${localDate(now, tz)} ${hhmm(now, tz)} (${tz})`;
  if (cmp === "year") {
    const previous = { startAt: yearEarlier(current.startAt, tz), endAt: yearEarlier(current.endAt, tz) };
    return { current, previous, label: `${label}; compared with the same days a year earlier`, days: n, compare: "year" };
  }
  return { current, previous: { startAt: current.startAt - n * DAY - 1, endAt: current.startAt - 1 }, label, days: n };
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
    return {
      current: range(p.current), previous: range(p.previous), label: String(p.label), days: p.days,
      ...(p.partial ? { partial: true } : {}), ...(p.compare === "year" ? { compare: "year" as const } : {}),
      ...(p.unit === "week" || p.unit === "month" ? { unit: p.unit } : {}),
    };
  }
  const compare = p && "compare" in p && p.compare !== undefined ? p.compare : null;
  if (p && "week" in p) return resolvePeriod({ week: p.week, compare, ...o });
  if (p && "month" in p) return resolvePeriod({ month: p.month, compare, ...o });
  if (p && "from" in p) return resolvePeriod({ from: p.from, to: p.to, compare, ...o });
  return resolvePeriod({ days: p && "days" in p ? p.days : null, compare, ...o });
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

export interface Bucket extends Range {
  /** The bucket's first local day (a Monday for a week, the 1st for a month). */
  date: string;
  /** Its local days inside the range. */
  days: number;
  /** The range covers only part of the bucket. */
  partial: boolean;
}

/** A range split at local week (Monday) or month boundaries, in order. */
export function bucketWindows(r: Range, tz: string, unit: CalendarUnit): Bucket[] {
  const groups = new Map<string, number>();
  for (const d of daysOf(r, tz)) groups.set(bucketOf(d, unit), (groups.get(bucketOf(d, unit)) ?? 0) + 1);
  return [...groups].map(([date, days]) => {
    const next = unit === "week" ? addDays(date, 7) : addDays(monthEnd(date), 1);
    const from = startOfDay(date, tz);
    const to = startOfDay(next, tz) - 1;
    const startAt = Math.max(r.startAt, from);
    const endAt = Math.min(r.endAt, to);
    return { date, startAt, endAt, days, partial: startAt !== from || endAt !== to };
  });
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
 * day. The period keeps its local days up to yesterday (today is partial), at least one; the previous period
 * follows the period's own rule (the span just before, or a year earlier), in whole days too.
 */
export function wholePastDays(p: ResolvedPeriod, o: { now: number; tz: string }): ResolvedPeriod {
  const { now, tz } = o;
  const today = localDate(now, tz);
  // A rolling N × 24 hours can touch N or N+2 local days around a clock change.
  const rolling = !p.partial && !p.unit && localDate(p.current.endAt, tz) === today && p.current.endAt - p.current.startAt === p.days * DAY;
  const first = rolling ? addDays(today, -p.days) : localDate(p.current.startAt, tz);
  let last = localDate(p.current.endAt, tz);
  if (last >= today) last = addDays(today, -1);
  if (last < first) {
    throw usageError("BAD_VALUE", `an answer joined to how visitors arrived covers whole past days only, and this period has none before today (${today}, ${tz})`, "end the period yesterday or earlier (--days N counts the N whole days to yesterday here)");
  }
  const n = dayCount(first, last);
  const [prevFirst, prevLast] = previousDays(first, last, { unit: p.unit, compare: p.compare });
  const startAt = startOfDay(first, tz);
  const snapped = { startAt, endAt: startOfDay(addDays(last, 1), tz) - 1 };
  const previous = { startAt: startOfDay(prevFirst, tz), endAt: startOfDay(addDays(prevLast, 1), tz) - 1 };
  if (snapped.startAt === p.current.startAt && snapped.endAt === p.current.endAt && previous.startAt === p.previous.startAt && previous.endAt === p.previous.endAt) return p;
  const year = p.compare === "year" ? `; compared with ${prevFirst} → ${prevLast} (${COMPARED_WITH[p.unit ?? "days"]})` : "";
  return {
    current: snapped,
    previous,
    label: `${first} → ${last} (${tz}; whole past days, as every answer joined to how visitors arrived)${year}`,
    days: n,
    ...(p.compare === "year" ? { compare: "year" as const } : {}),
    ...(p.unit ? { unit: p.unit } : {}),
  };
}
