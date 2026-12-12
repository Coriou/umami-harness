import { describe, expect, it } from "vitest";
import { HarnessError } from "../../src/errors.js";
import { DAY_SERIES_WINDOW_DAYS, addYears, bucketOf, bucketWindows, dayWindows, daysOf, isoRange, isoWeek, localDate, periodOf, resolvePeriod, startOfDay, tzOffsetMs, weekStart, wholePastDays } from "../../src/core/period.js";

const NOW = Date.parse("2026-12-08T11:00:00Z");
const DAY = 86_400_000;
const P = "Europe/Paris";

describe("periods", () => {
  it("days N is [now − N days, now]; the previous period is the N days just before, without overlap", () => {
    const p = resolvePeriod({ days: 28, now: NOW, tz: P });
    expect(p.current).toEqual({ startAt: NOW - 28 * DAY, endAt: NOW });
    expect(p.previous).toEqual({ startAt: NOW - 56 * DAY - 1, endAt: NOW - 28 * DAY - 1 });
    expect(p.days).toBe(28);
    expect(resolvePeriod({ now: NOW, tz: P }).current.startAt).toBe(NOW - 28 * DAY);
    expect(resolvePeriod({ now: NOW, tz: P, defaultDays: 7 }).days).toBe(7);
    // The website timezone, as in --from/--to labels (GLOBAL-C N4).
    expect(p.label).toBe("last 28 day(s), to 2026-12-08 12:00 (Europe/Paris)");
  });

  it("from/to are calendar days in the website's timezone (winter +1 h, summer +2 h, DST days 23 h / 25 h)", () => {
    expect(startOfDay("2026-12-01", P)).toBe(Date.parse("2026-11-30T23:00:00Z"));
    expect(startOfDay("2026-07-14", P)).toBe(Date.parse("2026-07-13T22:00:00Z"));
    expect(startOfDay("2026-07-14", "UTC")).toBe(Date.parse("2026-07-14T00:00:00Z"));
    expect(startOfDay("2026-07-14", "America/New_York")).toBe(Date.parse("2026-07-14T04:00:00Z"));
    // Where local midnight does not exist (the clocks jump 00:00 → 01:00), the day starts at the jump, not the day before.
    expect(startOfDay("2026-09-06", "America/Santiago")).toBe(Date.parse("2026-09-06T04:00:00Z"));
    expect(startOfDay("2026-03-08", "America/Havana")).toBe(Date.parse("2026-03-08T05:00:00Z"));
    for (const [d, tz] of [["2026-09-06", "America/Santiago"], ["2026-03-08", "America/Havana"], ["2026-03-29", P], ["2026-10-25", P]] as const) {
      expect(localDate(startOfDay(d, tz), tz)).toBe(d);
      expect(localDate(startOfDay(d, tz) - 60_000, tz)).not.toBe(d);
    }
    const spring = resolvePeriod({ from: "2026-03-29", to: "2026-03-29", now: NOW, tz: P });
    expect(spring.current).toEqual({ startAt: Date.parse("2026-03-28T23:00:00Z"), endAt: Date.parse("2026-03-29T22:00:00Z") - 1 });
    const autumn = resolvePeriod({ from: "2026-10-25", to: "2026-10-25", now: NOW, tz: P });
    expect(autumn.current.endAt - autumn.current.startAt + 1).toBe(25 * 3_600_000);
    const nov = resolvePeriod({ from: "2026-11-01", to: "2026-11-30", now: NOW, tz: P });
    expect(nov.current).toEqual({ startAt: Date.parse("2026-10-31T23:00:00Z"), endAt: Date.parse("2026-11-30T23:00:00Z") - 1 });
    expect(nov.previous.endAt).toBe(nov.current.startAt - 1);
    expect(nov.days).toBe(30);
    expect(nov.label).toBe("2026-11-01 → 2026-11-30 (Europe/Paris)");
  });

  it("refuses bad input as usage errors", () => {
    const bad = (f: () => unknown, msg: string) => {
      expect(f).toThrow(HarnessError);
      expect(f).toThrow(msg);
    };
    bad(() => resolvePeriod({ from: "2026-12-02", to: "2026-12-01", now: NOW, tz: P }), "is after --to");
    bad(() => resolvePeriod({ from: "2026-12-01", now: NOW, tz: P }), "--from and --to go together");
    bad(() => resolvePeriod({ days: 7, from: "2026-12-01", to: "2026-12-02", now: NOW, tz: P }), "give one of --days, --from/--to, --week or --month");
    bad(() => startOfDay("2026-02-30", P), "not a calendar date");
    bad(() => startOfDay("1/12/2026", P), "not a date");
    bad(() => resolvePeriod({ days: 0, now: NOW, tz: P }), "--days must be an integer from 1 to 730");
    bad(() => resolvePeriod({ days: 731, now: NOW, tz: P }), "--days must be an integer from 1 to 730");
    bad(() => resolvePeriod({ from: "2024-01-01", to: "2026-12-01", now: NOW, tz: P }), "longer than 730 days");
  });

  it("to is validated like from (never a silent roll-over)", () => {
    expect(() => resolvePeriod({ from: "2026-02-01", to: "2026-02-30", now: NOW, tz: P })).toThrow('not a calendar date: "2026-02-30"');
    expect(() => resolvePeriod({ from: "2026-02-01", to: "garbage", now: NOW, tz: P })).toThrow('not a date (YYYY-MM-DD): "garbage"');
    expect(resolvePeriod({ from: "2024-02-29", to: "2024-02-29", now: NOW, tz: P }).days).toBe(1);
  });

  it("refuses a to after today (in the website's timezone); today itself is fine", () => {
    expect(() => resolvePeriod({ from: "2026-12-08", to: "2026-12-09", now: NOW, tz: P })).toThrow("--to 2026-12-09 is after today (2026-12-08, Europe/Paris)");
    expect(resolvePeriod({ from: "2026-12-01", to: "2026-12-08", now: NOW, tz: P }).days).toBe(8);
    expect(resolvePeriod({ from: "2026-12-09", to: "2026-12-09", now: Date.parse("2026-12-08T23:30:00Z"), tz: P }).days).toBe(1);
    expect(() => resolvePeriod({ from: "2026-12-09", to: "2026-12-09", now: Date.parse("2026-12-08T23:30:00Z"), tz: "UTC" })).toThrow("after today");
  });

  it("the previous period of from/to is the same number of CALENDAR days, local midnights, across a DST change", () => {
    const p = resolvePeriod({ from: "2026-03-30", to: "2026-04-05", now: NOW, tz: P });
    expect(p.previous).toEqual({ startAt: startOfDay("2026-03-23", P), endAt: startOfDay("2026-03-30", P) - 1 });
    expect(new Date(p.previous.startAt).toISOString()).toBe("2026-03-22T23:00:00.000Z");
    const autumn = resolvePeriod({ from: "2026-10-26", to: "2026-11-01", now: NOW, tz: P });
    expect(autumn.previous).toEqual({ startAt: startOfDay("2026-10-19", P), endAt: startOfDay("2026-10-26", P) - 1 });
    expect(autumn.days).toBe(7);
  });

  it("helpers", () => {
    expect(tzOffsetMs(Date.parse("2026-01-15T12:00:00Z"), P)).toBe(3_600_000);
    expect(tzOffsetMs(Date.parse("2026-07-15T12:00:00Z"), P)).toBe(7_200_000);
    expect(localDate(Date.parse("2026-11-30T23:30:00Z"), P)).toBe("2026-12-01");
    expect(isoRange({ startAt: 0, endAt: 1000 })).toEqual({ start: "1970-01-01T00:00:00.000Z", end: "1970-01-01T00:00:01.000Z" });
    const r = resolvePeriod({ from: "2026-12-01", to: "2026-12-03", now: NOW, tz: P });
    expect(daysOf(r.current, P)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
  });

  it("periodOf takes the library's inputs", () => {
    const o = { now: NOW, tz: P, defaultDays: 14 };
    expect(periodOf(undefined, o).days).toBe(14);
    expect(periodOf({ days: 3 }, o).days).toBe(3);
    expect(periodOf({ from: "2026-12-01", to: "2026-12-02" }, o).days).toBe(2);
    const resolved = resolvePeriod({ days: 5, now: NOW, tz: P });
    expect(periodOf(resolved, o)).toEqual(resolved);
  });
});

describe("dayWindows: a long daily series is read in windows Umami serves in days", () => {
  it("splits at local midnights into windows of at most 90 local days, covering the range exactly", () => {
    const tz = "Europe/Paris";
    const range = { startAt: startOfDay("2025-01-01", tz), endAt: startOfDay("2026-12-31", tz) - 1 };
    const w = dayWindows(range, tz);
    expect(w[0]?.startAt).toBe(range.startAt);
    expect(w.at(-1)?.endAt).toBe(range.endAt);
    for (let i = 1; i < w.length; i++) expect(w[i]?.startAt).toBe((w[i - 1]?.endAt ?? 0) + 1);
    for (const x of w) {
      expect(localDate(x.startAt, tz) === localDate(x.startAt - 1, tz) && x !== w[0]).toBe(false); // starts at a local midnight
      expect(daysOf(x, tz).length).toBeLessThanOrEqual(DAY_SERIES_WINDOW_DAYS);
    }
    expect(w.length).toBe(Math.ceil(730 / DAY_SERIES_WINDOW_DAYS));
  });

  it("a short range is one window, unchanged; a --days range keeps its partial first and last days", () => {
    const r = { startAt: Date.parse("2026-12-04T19:30:00Z"), endAt: Date.parse("2026-12-11T19:30:00Z") };
    expect(dayWindows(r, "Europe/Paris")).toEqual([r]);
  });
});

describe("wholePastDays: answers joined to acquisition cover whole past local days", () => {
  const now = Date.parse("2026-12-11T19:30:00Z");
  it("--days 7 becomes the 7 whole local days to yesterday; the previous period the 7 before", () => {
    const p = wholePastDays(resolvePeriod({ days: 7, now, tz: P }), { now, tz: P });
    expect(isoRange(p.current)).toEqual({ start: "2026-12-03T23:00:00.000Z", end: "2026-12-10T22:59:59.999Z" });
    expect(isoRange(p.previous)).toEqual({ start: "2026-11-26T23:00:00.000Z", end: "2026-12-03T22:59:59.999Z" });
    expect(p.days).toBe(7);
  });

  it("two windows a minute apart (a conversion in between) give the SAME period: no differencing below a day", () => {
    const a = wholePastDays(resolvePeriod({ days: 7, now, tz: P }), { now, tz: P });
    const b = wholePastDays(resolvePeriod({ days: 7, now: now + 60_000, tz: P }), { now: now + 60_000, tz: P });
    expect(b).toEqual(a);
    const lib = (endAt: number) => wholePastDays({ current: { startAt: endAt - 3 * DAY, endAt }, previous: { startAt: endAt - 6 * DAY, endAt: endAt - 3 * DAY - 1 }, label: "x", days: 3 }, { now, tz: P });
    expect(lib(Date.parse("2026-12-08T10:00:00Z"))).toEqual(lib(Date.parse("2026-12-08T10:01:00Z")));
  });

  it("calendar days already whole are kept; today is dropped; a period of today only is refused", () => {
    const whole = resolvePeriod({ from: "2026-11-01", to: "2026-11-30", now, tz: P });
    expect(wholePastDays(whole, { now, tz: P })).toBe(whole);
    expect(wholePastDays(resolvePeriod({ from: "2026-12-09", to: "2026-12-11", now, tz: P }), { now, tz: P }).days).toBe(2);
    expect(() => wholePastDays(resolvePeriod({ from: "2026-12-11", to: "2026-12-11", now, tz: P }), { now, tz: P })).toThrow(/whole past days only/);
  });
});

describe("a period that ends today compares the same elapsed time", () => {
  it("--to today: current ends now, previous ends at the same elapsed time; flagged partial", () => {
    const now = Date.parse("2026-12-11T20:30:00Z"); // 21:30 in Paris
    const p = resolvePeriod({ from: "2026-12-11", to: "2026-12-11", now, tz: P });
    expect(isoRange(p.current)).toEqual({ start: "2026-12-10T23:00:00.000Z", end: "2026-12-11T20:30:00.000Z" });
    expect(isoRange(p.previous)).toEqual({ start: "2026-12-09T23:00:00.000Z", end: "2026-12-10T20:30:00.000Z" });
    expect(p.partial).toBe(true);
    expect(p.label).toBe("2026-12-11 → 2026-12-11 (Europe/Paris), today to 21:30, compared with the same elapsed time");
    const week = resolvePeriod({ from: "2026-12-05", to: "2026-12-11", now, tz: P });
    expect(week.current.endAt - week.current.startAt).toBe(week.previous.endAt - week.previous.startAt);
    expect(resolvePeriod({ from: "2026-12-05", to: "2026-12-10", now, tz: P }).partial).toBeUndefined();
  });
});

describe("resolved library periods", () => {
  const options = { now: NOW, tz: P, defaultDays: 28 };
  const clean = resolvePeriod({ ...options, days: 7 });

  it("only copies time bounds into request ranges", () => {
    const current = { ...clean.current, utmSource: "eq.newsletter" };
    const previous = { ...clean.previous, referrer: "eq.example.org" };
    expect(periodOf({ ...clean, current, previous }, options)).toEqual(clean);
  });

  it("rejects non-finite, inverted and unbounded ranges", () => {
    for (const startAt of [NaN, Infinity, NOW + 100, NOW - DAY * 800]) {
      expect(() => periodOf({ ...clean, current: { startAt, endAt: NOW } }, options)).toThrow(HarnessError);
    }
  });

  it("includes the last partial day even when a window ends just after midnight", () => {
    const startAt = Date.parse("2026-02-01T23:45Z");
    expect(daysOf({ startAt, endAt: startAt + 20 * 60_000 }, "UTC")).toEqual(["2026-02-01", "2026-02-02"]);
  });

  it.each(["2026-03-29T22:30Z", "2026-10-25T22:30Z"])("snaps a rolling day across DST at %s to yesterday", (iso) => {
    const now = Date.parse(iso);
    const p = wholePastDays(resolvePeriod({ days: 1, now, tz: P }), { now: now + 100, tz: P });
    expect(p.days).toBe(1);
    expect(p.current.endAt).toBe(startOfDay(localDate(now, P), P) - 1);
  });
});

describe("partialDays (GLOBAL-B S2)", () => {
  it("flags a first day started after midnight and a last day ended before its end", async () => {
    const { partialDays, startOfDay } = await import("../../src/core/period.js");
    const tz = "Europe/Paris";
    const whole = { startAt: startOfDay("2026-12-01", tz), endAt: startOfDay("2026-12-08", tz) - 1 };
    expect(partialDays(whole, tz)).toEqual([]);
    expect(partialDays({ startAt: whole.startAt + 3_600_000, endAt: whole.endAt }, tz)).toEqual(["2026-12-01"]);
    expect(partialDays({ startAt: whole.startAt + 3_600_000, endAt: whole.endAt - 3_600_000 }, tz)).toEqual(["2026-12-01", "2026-12-07"]);
    expect(partialDays({ startAt: whole.startAt + 1, endAt: whole.startAt + 2 }, tz)).toEqual(["2026-12-01"]);
  });
});

describe("calendar periods: --week, --month, --compare year", () => {
  // NOW is Tuesday 2026-12-08 12:00 in Paris: ISO week 2026-W50.
  it("ISO weeks: Monday to Sunday, the year that owns the Thursday", () => {
    expect(isoWeek("2026-12-07")).toBe("2026-W50");
    expect(isoWeek("2026-12-13")).toBe("2026-W50");
    expect(isoWeek("2027-01-01")).toBe("2026-W53");
    expect(isoWeek("2021-01-03")).toBe("2020-W53");
    expect(isoWeek("2024-12-30")).toBe("2025-W01");
    expect(weekStart("2026-12-13")).toBe("2026-12-07");
    expect(addYears("2024-02-29", -1)).toBe("2023-02-28");
    expect(addYears("2026-12-08", -1)).toBe("2025-12-08");
  });

  it("--week last is the last whole week; its previous period is the week before", () => {
    const p = resolvePeriod({ week: "last", now: NOW, tz: P });
    expect(p.current).toEqual({ startAt: startOfDay("2026-11-30", P), endAt: startOfDay("2026-12-07", P) - 1 });
    expect(p.previous).toEqual({ startAt: startOfDay("2026-11-23", P), endAt: startOfDay("2026-11-30", P) - 1 });
    expect(p).toMatchObject({ days: 7, unit: "week", label: "week 2026-W49, 2026-11-30 → 2026-12-06 (Europe/Paris)" });
    expect(p.partial).toBeUndefined();
    expect(resolvePeriod({ week: "2026-W49", now: NOW, tz: P })).toEqual(p);
    expect(resolvePeriod({ week: "2026-W01", now: NOW, tz: P }).current.startAt).toBe(startOfDay("2025-12-29", P));
  });

  it("the current week or month runs to now and compares the same elapsed time", () => {
    const w = resolvePeriod({ week: "2026-W50", now: NOW, tz: P });
    expect(w.current).toEqual({ startAt: startOfDay("2026-12-07", P), endAt: NOW });
    expect(w.previous).toEqual({ startAt: startOfDay("2026-11-30", P), endAt: startOfDay("2026-11-30", P) + (NOW - startOfDay("2026-12-07", P)) });
    expect(w).toMatchObject({ partial: true, days: 2, label: "week 2026-W50, 2026-12-07 → 2026-12-13 (Europe/Paris), to 2026-12-08 12:00, compared with the same elapsed time" });
    const m = resolvePeriod({ month: "2026-12", now: NOW, tz: P });
    expect(m.previous.startAt).toBe(startOfDay("2026-11-01", P));
    expect(m.previous.endAt - m.previous.startAt).toBe(NOW - startOfDay("2026-12-01", P));
    expect(m.days).toBe(8);
    // A year earlier, the label names the window actually read, not the whole previous month (FINAL-REVIEW N2).
    expect(resolvePeriod({ month: "2026-12", compare: "year", now: NOW, tz: P }).label).toBe("month 2026-12, 2026-12-01 → 2026-12-31 (Europe/Paris), to 2026-12-08 12:00, compared with 2025-12-01 → 2025-12-08 12:00 (a year earlier)");
  });

  it("--week this and --month this name the current week and month (no ISO week number to work out)", () => {
    expect(resolvePeriod({ week: "this", now: NOW, tz: P })).toEqual(resolvePeriod({ week: "2026-W50", now: NOW, tz: P }));
    expect(resolvePeriod({ month: "this", now: NOW, tz: P })).toEqual(resolvePeriod({ month: "2026-12", now: NOW, tz: P }));
    expect(resolvePeriod({ week: "this", compare: "year", now: NOW, tz: P })).toEqual(resolvePeriod({ week: "2026-W50", compare: "year", now: NOW, tz: P }));
    // Monday 00:30 in Paris is still Sunday in UTC: "this" follows the website's timezone.
    const monday = Date.parse("2026-12-06T23:30:00Z");
    expect(resolvePeriod({ week: "this", now: monday, tz: P }).label).toContain("week 2026-W50, 2026-12-07");
    expect(() => resolvePeriod({ week: "current", now: NOW, tz: P })).toThrow("--week takes last, this or an ISO week");
    expect(() => resolvePeriod({ month: "now", now: NOW, tz: P })).toThrow("--month takes last, this or a month");
  });

  it("--month last and YYYY-MM: whole calendar months, compared with the whole month before", () => {
    const p = resolvePeriod({ month: "last", now: NOW, tz: P });
    expect(p.current).toEqual({ startAt: startOfDay("2026-11-01", P), endAt: startOfDay("2026-12-01", P) - 1 });
    expect(p.previous).toEqual({ startAt: startOfDay("2026-10-01", P), endAt: startOfDay("2026-11-01", P) - 1 });
    expect(p).toMatchObject({ days: 30, unit: "month", label: "month 2026-11, 2026-11-01 → 2026-11-30 (Europe/Paris)" });
    const march = resolvePeriod({ month: "2026-03", now: NOW, tz: P });
    expect(march.previous).toEqual({ startAt: startOfDay("2026-02-01", P), endAt: startOfDay("2026-03-01", P) - 1 });
    expect(resolvePeriod({ month: "last", now: Date.parse("2026-01-15T12:00:00Z"), tz: P }).label).toContain("month 2025-12");
  });

  it("--compare year: the same days a year earlier (52 weeks for a week, so weekdays line up)", () => {
    const m = resolvePeriod({ month: "2026-11", compare: "year", now: NOW, tz: P });
    expect(m.previous).toEqual({ startAt: startOfDay("2025-11-01", P), endAt: startOfDay("2025-12-01", P) - 1 });
    expect(m).toMatchObject({ compare: "year", label: "month 2026-11, 2026-11-01 → 2026-11-30 (Europe/Paris); compared with 2025-11-01 → 2025-11-30 (a year earlier)" });
    const w = resolvePeriod({ week: "2026-W49", compare: "year", now: NOW, tz: P });
    expect(w.previous).toEqual({ startAt: startOfDay("2025-12-01", P), endAt: startOfDay("2025-12-08", P) - 1 });
    expect(w.label).toContain("(52 weeks earlier)");
    const leap = resolvePeriod({ from: "2024-02-29", to: "2024-02-29", compare: "year", now: NOW, tz: P });
    expect(leap.previous).toEqual({ startAt: startOfDay("2023-02-28", P), endAt: startOfDay("2023-03-01", P) - 1 });
    const rolling = resolvePeriod({ days: 7, compare: "year", now: NOW, tz: P });
    expect(rolling.previous).toEqual({ startAt: Date.parse("2025-12-01T11:00:00Z"), endAt: Date.parse("2025-12-08T11:00:00Z") });
    expect(rolling.label).toBe("last 7 day(s), to 2026-12-08 12:00 (Europe/Paris); compared with the same days a year earlier");
    // --compare previous is the default, spelled out.
    expect(resolvePeriod({ month: "2026-11", compare: "previous", now: NOW, tz: P })).toEqual(resolvePeriod({ month: "2026-11", now: NOW, tz: P }));
  });

  it("refuses conflicting, malformed and future calendar periods", () => {
    const bad = (f: () => unknown, msg: string) => {
      expect(f).toThrow(HarnessError);
      expect(f).toThrow(msg);
    };
    bad(() => resolvePeriod({ week: "last", days: 7, now: NOW, tz: P }), "give one of --days, --from/--to, --week or --month");
    bad(() => resolvePeriod({ week: "last", month: "last", now: NOW, tz: P }), "give one of");
    bad(() => resolvePeriod({ month: "2026-11", from: "2026-11-01", to: "2026-11-02", now: NOW, tz: P }), "give one of");
    bad(() => resolvePeriod({ week: "2025-W53", now: NOW, tz: P }), "--week 2025-W53: 2025 has 52 ISO weeks");
    bad(() => resolvePeriod({ week: "2026-W00", now: NOW, tz: P }), "--week takes");
    bad(() => resolvePeriod({ week: "2026-49", now: NOW, tz: P }), "--week takes");
    bad(() => resolvePeriod({ week: "2026-W51", now: NOW, tz: P }), "--week 2026-W51 starts after today (2026-12-08, Europe/Paris)");
    bad(() => resolvePeriod({ month: "2026-13", now: NOW, tz: P }), "--month takes last, this or a month such as 2026-11");
    bad(() => resolvePeriod({ month: "2027-01", now: NOW, tz: P }), "--month 2027-01 starts after today");
    bad(() => resolvePeriod({ month: "2026-11", compare: "week" as never, now: NOW, tz: P }), "--compare takes previous or year");
    expect(() => periodOf({ week: "2026-W53" }, { now: NOW, tz: P, defaultDays: 28 })).toThrow("starts after today");
  });

  it("periodOf takes week, month and compare; a resolved period keeps compare and unit, nothing else", () => {
    const o = { now: NOW, tz: P, defaultDays: 28 };
    expect(periodOf({ month: "last", compare: "year" }, o)).toEqual(resolvePeriod({ month: "last", compare: "year", ...o }));
    expect(periodOf({ days: 7, compare: "year" }, o).compare).toBe("year");
    const r = resolvePeriod({ week: "last", compare: "year", ...o });
    expect(periodOf({ ...r, extra: 1 } as never, o)).toEqual(r);
    expect(periodOf({ ...r, compare: "sideways", unit: "fortnight" } as never, o)).not.toHaveProperty("compare");
  });

  it("wholePastDays keeps the period's comparison rule", () => {
    const o = { now: NOW, tz: P };
    const lastMonth = resolvePeriod({ month: "last", ...o });
    expect(wholePastDays(lastMonth, o)).toBe(lastMonth);
    const yoy = resolvePeriod({ month: "last", compare: "year", ...o });
    expect(wholePastDays(yoy, o)).toBe(yoy);
    // This month so far: the whole days to yesterday, compared with the same days of the month before.
    const thisMonth = wholePastDays(resolvePeriod({ month: "2026-12", ...o }), o);
    expect(thisMonth.current).toEqual({ startAt: startOfDay("2026-12-01", P), endAt: startOfDay("2026-12-08", P) - 1 });
    expect(thisMonth.previous).toEqual({ startAt: startOfDay("2026-11-01", P), endAt: startOfDay("2026-11-08", P) - 1 });
    const rollingYear = wholePastDays(resolvePeriod({ days: 7, compare: "year", ...o }), o);
    expect(rollingYear.previous).toEqual({ startAt: startOfDay("2025-12-01", P), endAt: startOfDay("2025-12-08", P) - 1 });
    expect(rollingYear.label).toContain("compared with 2025-12-01 → 2025-12-07 (a year earlier)");
  });
});

describe("bucketWindows: --by week and --by month", () => {
  it("splits at local Mondays or 1sts, flags the buckets the range covers in part", () => {
    const r = { startAt: startOfDay("2026-11-04", P) + 3_600_000, endAt: startOfDay("2026-11-30", P) - 1 };
    const weeks = bucketWindows(r, P, "week");
    expect(weeks.map((b) => [b.date, b.days, b.partial])).toEqual([["2026-11-02", 5, true], ["2026-11-09", 7, false], ["2026-11-16", 7, false], ["2026-11-23", 7, false]]);
    expect(weeks[0]?.startAt).toBe(r.startAt);
    expect(weeks[1]).toMatchObject({ startAt: startOfDay("2026-11-09", P), endAt: startOfDay("2026-11-16", P) - 1 });
    const months = bucketWindows({ startAt: startOfDay("2026-10-01", P), endAt: NOW }, P, "month");
    expect(months.map((b) => [b.date, b.days, b.partial])).toEqual([["2026-10-01", 31, false], ["2026-11-01", 30, false], ["2026-12-01", 8, true]]);
    expect(months[2]?.endAt).toBe(NOW);
    // Across the October clock change, a week bucket is 7 local days (169 hours).
    const dst = bucketWindows({ startAt: startOfDay("2026-10-19", P), endAt: startOfDay("2026-11-02", P) - 1 }, P, "week");
    expect((dst[0]?.endAt ?? 0) - (dst[0]?.startAt ?? 0) + 1).toBe(169 * 3_600_000);
    expect(bucketOf("2026-12-13", "week")).toBe("2026-12-07");
    expect(bucketOf("2026-12-13", "month")).toBe("2026-12-01");
  });
});
