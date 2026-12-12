import { describe, expect, it } from "vitest";
import { sanitizeAttribution, sanitizeResponse, fewerThan, withNextSmallest } from "../../src/privacy/guard.js";
import { WITHHELD } from "../../src/privacy/personal.js";
import { ATTRIBUTION, ATTRIBUTION_DELTAS, EVENT_ACQUISITION_FILTERS, PROFILES, STRICT } from "../../src/privacy/profiles.js";
import { suppressSmallCounts } from "../../src/privacy/suppress.js";
import { renderEventSeries, renderEvents, renderGoal, renderJourneys, renderOrderedFunnel } from "../../src/report/render.js";
import type { EventSeriesData, EventsData, GoalData, JourneysData, OrderedFunnelData } from "../../src/report/build.js";

describe("the attribution profile is strict plus its deltas, nothing else", () => {
  it("differs from strict only by the attribution endpoint, the event endpoints' acquisition params, and the report's refusal", () => {
    expect(PROFILES.attribution).toBe(ATTRIBUTION);
    expect(Object.isFrozen(ATTRIBUTION) && Object.isFrozen(ATTRIBUTION.endpoints)).toBe(true);
    for (const k of ["metricTypes", "acquisitionKeys", "filterNames", "segmentFields"] as const) expect(ATTRIBUTION[k]).toBe(STRICT[k]);
    const strictPaths = STRICT.endpoints.map((e) => `${e.method} ${e.path}`);
    expect(ATTRIBUTION.endpoints.map((e) => `${e.method} ${e.path}`).filter((p) => !strictPaths.includes(p))).toEqual(["GET /api/websites/:id/attribution"]);
    for (const e of ATTRIBUTION.endpoints) {
      const s = STRICT.endpoints.find((x) => x.method === e.method && x.path === e.path);
      if (!s) continue;
      expect(e.auth).toBe(s.auth);
      expect(e.acquisition).toBe(s.acquisition);
      const added = e.params.filter((p) => !s.params.includes(p));
      expect(added, e.path).toEqual(ATTRIBUTION_DELTAS.addParams[e.path] ? [...EVENT_ACQUISITION_FILTERS, "match"] : []);
    }
    expect(Object.keys(ATTRIBUTION_DELTAS.addParams).sort()).toEqual(["/api/websites/:id/events/series", "/api/websites/:id/funnels/stats", "/api/websites/:id/goals/stats", "/api/websites/:id/journeys"]);
    expect(ATTRIBUTION.refused.length).toBe(STRICT.refused.length);
    expect(ATTRIBUTION.refused.filter((r, i) => r !== STRICT.refused[i]).map((r) => String(r.pattern))).toEqual([String(/\/reports\/attribution/)]);
    expect(ATTRIBUTION.unlocked).toEqual(["attribution-report", "acquisition-on-events"]);
    expect(ATTRIBUTION.eventAcquisitionEndpoints).not.toContain("/api/websites/:id/event-data/events");
  });
});

describe("sanitizeAttribution", () => {
  it("keeps the dimensions and the totals, withholds personal-looking names, merges rows under the floor", () => {
    const s = sanitizeAttribution({
      referrer: [{ name: "search.example", value: 9 }, { name: "a.example", value: 2 }, { name: "b.example", value: 1 }],
      utm_source: [{ name: "someone@example.com", value: 7 }, { name: "news", value: "6" }, { name: "x", value: 0 }],
      paidAds: "nope",
      sessions: [{ id: "leak" }],
      total: { pageviews: "20", visitors: 12, visits: 13 },
    }, 5);
    // the merged row sums 3, under the floor: the smallest row shown joins it, so 12 - 9 cannot be derived
    expect(s.dimensions.referrer).toEqual([{ name: withNextSmallest(5), value: 12 }]);
    expect(sanitizeAttribution({ referrer: [{ name: "a", value: 3 }, { name: "b", value: 4 }] }, 5).dimensions.referrer).toEqual([{ name: fewerThan(5), value: 7 }]);
    expect(s.dimensions.utm_source).toEqual([{ name: WITHHELD, value: 7 }, { name: "news", value: 6 }]);
    expect(s.dimensions.paidAds).toEqual([]);
    expect(Object.keys(s.dimensions)).toEqual(["referrer", "paidAds", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]);
    expect(s.total).toEqual({ pageviews: 20, visitors: 12, visits: 13 });
    expect(JSON.stringify(s)).not.toContain("leak");
    expect(sanitizeAttribution(null).total).toEqual({ pageviews: 0, visitors: 0, visits: 0 });
    // A total under the floor is withheld like any small count.
    expect(sanitizeAttribution({ total: { pageviews: 14, visitors: 3, visits: 15 } }, 15).total).toEqual({ pageviews: null, visitors: null, visits: 15 });
  });

  it("never lets a withheld row be derived from the total and the rows shown (GLOBAL-A S1)", () => {
    // alpha 6, beta 2: total 8 - 6 would give beta. The smallest row shown is merged in, so the remainder is a sum of two.
    const s = sanitizeAttribution({ utm_source: [{ name: "alpha", value: 6 }, { name: "beta", value: 2 }], total: { pageviews: 9, visitors: 8, visits: 8 } }, 5);
    expect(s.dimensions.utm_source).toEqual([{ name: withNextSmallest(5), value: 8 }]);
    const t = sanitizeAttribution({ utm_source: [{ name: "alpha", value: 9 }, { name: "gamma", value: 6 }, { name: "beta", value: 2 }], total: { pageviews: 20, visitors: 17, visits: 17 } }, 5);
    expect(t.dimensions.utm_source).toEqual([{ name: "alpha", value: 9 }, { name: withNextSmallest(5), value: 8 }]);
    // A merged row at or over the floor is shown as is: the remainder is that sum, of two or more rows.
    expect(sanitizeAttribution({ utm_source: [{ name: "alpha", value: 6 }, { name: "a", value: 3 }, { name: "b", value: 4 }] }, 5).dimensions.utm_source).toEqual([{ name: "alpha", value: 6 }, { name: fewerThan(5), value: 7 }]);
    // No row to merge: the totals are withheld instead.
    const u = sanitizeAttribution({ utm_source: [{ name: "beta", value: 2 }], total: { pageviews: 9, visitors: 8, visits: 8 } }, 5);
    expect(u.dimensions.utm_source).toEqual([{ name: fewerThan(5), value: null }]);
    expect(u.total).toEqual({ pageviews: null, visitors: null, visits: null });
  });

  it("through sanitizeResponse, the floor is the package's or the project's, whichever is higher", () => {
    const body = { referrer: [{ name: "a", value: 6 }] };
    const path = "/api/websites/11111111-2222-4333-8444-555555555555/attribution";
    expect((sanitizeResponse(path, body) as { minCount: number }).minCount).toBe(5);
    expect((sanitizeResponse(path, body, { minCount: 2 }) as { minCount: number }).minCount).toBe(5);
    expect((sanitizeResponse(path, body, { minCount: 10 }) as { dimensions: { referrer: unknown[] } }).dimensions.referrer).toEqual([{ name: fewerThan(10), value: null }]);
  });
});

describe("suppressSmallCounts", () => {
  it("nulls counts from 1 to min - 1 and what derives from them; keeps 0, the period and totals that give none back", () => {
    const d = suppressSmallCounts({
      period: { label: "x", current: 3 },
      events: [{ name: "a", current: 3, previous: 9, delta: -6, pct: -66.7 }, { name: "b", current: 0, previous: 12, delta: -12, pct: -100 }],
      series: [{ name: "a", total: 30, counts: [0, 2, 28] }],
    }, 5);
    expect(d.period).toEqual({ label: "x", current: 3 });
    expect(d.events[0]).toEqual({ name: "a", current: null, previous: 9, delta: null, pct: null, withheld: "<5" });
    expect(d.events[1]).toEqual({ name: "b", current: 0, previous: 12, delta: -12, pct: -100 });
    expect(d.series[0]).toEqual({ name: "a", total: null, counts: [0, null, 28], withheld: "<5" });
    expect(d.suppressed).toMatchObject({ minCount: 5, withheld: 3 });
  });

  it("never lets a withheld cell of a series be derived from its total (FINAL-REVIEW SF-1)", () => {
    // One withheld bucket: total 10 minus the 7 shown gives it back, so the total goes.
    const one = suppressSmallCounts({ events: [{ name: "a", total: 10, counts: [7, 3] }] }, 5);
    expect(one.events[0]).toMatchObject({ total: null, counts: [7, null], withheld: "<5" });
    // Two withheld buckets whose sum is under the floor: the total would give that small sum back.
    const small = suppressSmallCounts({ events: [{ name: "a", total: 12, counts: [9, 1, 2, 0] }] }, 5);
    expect(small.events[0]).toMatchObject({ total: null, counts: [9, null, null, 0] });
    // Two or more withheld buckets summing to at least the floor: the total says no more than a merged row would.
    const merged = suppressSmallCounts({ events: [{ name: "a", total: 15, counts: [8, 3, 4] }] }, 5);
    expect(merged.events[0]).toMatchObject({ total: 15, counts: [8, null, null] });
    // Nothing withheld: the total stays.
    expect(suppressSmallCounts({ events: [{ name: "a", total: 13, counts: [8, 0, 5] }] }, 5).events[0]).toEqual({ name: "a", total: 13, counts: [8, 0, 5] });
  });

  it("a goal's rate goes with its reached count; a funnel's shares go with step 1, drop-offs with their neighbours", () => {
    const g = suppressSmallCounts({ reached: { current: 2, previous: 8, delta: -6, pct: -75 }, sessions: { current: 40, previous: 50, delta: -10, pct: -20 }, rate: { current: 5, previous: 16 } }, 5);
    expect(g.rate).toEqual({ current: null, previous: 16 });
    const few = suppressSmallCounts({ reached: { current: 0, previous: 0 }, sessions: { current: 2, previous: 30 }, rate: { current: 0, previous: 0 } }, 5);
    expect(few.rate).toEqual({ current: null, previous: 0 });
    expect(g.sessions.current).toBe(40);
    const f = suppressSmallCounts({ steps: [{ label: "a", sessions: 4, ofFirst: 100, droppedFromPrevious: null }, { label: "b", sessions: 2, ofFirst: 50, droppedFromPrevious: 2 }, { label: "c", sessions: 0, ofFirst: 0, droppedFromPrevious: 2 }] }, 5);
    expect(f.steps.map((s) => [s.sessions, s.ofFirst, s.droppedFromPrevious])).toEqual([[null, null, null], [null, null, null], [0, null, null]]);
    const big = suppressSmallCounts({ steps: [{ label: "a", current: 40, previous: 30, ofFirst: 100 }, { label: "b", current: 3, previous: 20, ofFirst: 7.5 }], side: [{ label: "s", current: 9, previous: 1, ofFirst: 22.5 }] }, 5);
    expect(big.steps[0]?.ofFirst).toBe(100);
    expect(big.steps[1]).toMatchObject({ current: null, ofFirst: null });
    expect(big.side[0]).toMatchObject({ current: 9, previous: null, ofFirst: null });
  });
});

describe("renderers show a withheld count as <N", () => {
  const period = { label: "last 7 day(s)", current: { start: "a", end: "b" }, previous: { start: "c", end: "d" } };
  const suppressed = { minCount: 5, withheld: 1, note: "" };
  it("events, series, goal, ordered funnel, journeys", () => {
    const e = { period, hostnames: "all", meaning: "m", catalogue: "json", events: [{ name: "a", status: "unknown", current: null, previous: 9, delta: null, pct: null }, { name: "z", status: "unknown", current: 0, previous: 0, delta: 0, pct: null }], neverFired: [], uncatalogued: { known: [{ name: "k", count: null, reason: "r" }], legacy: [], unknown: [{ name: "a", count: null, reason: "r" }] }, suppressed } as unknown as EventsData;
    const t = renderEvents(e);
    expect(t).toMatch(/a\s+<5\s+9\s+-/);
    expect(t).not.toMatch(/^z /m);
    expect(t).toContain("k (<5)");
    expect(t).toContain("a (<5)");
    const days = Array.from({ length: 21 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
    const s = { period, hostnames: "all", meaning: "m", days, events: [{ name: "a", total: 40, firstDay: null, lastDay: null, counts: days.map((_, i) => (i === 3 ? null : 2)) }], suppressed } as unknown as EventSeriesData;
    expect(renderEventSeries(s)).toMatch(/a\s+40\s+12\+\s+14\s+14/);
    const short = { ...s, days: days.slice(0, 3), events: [{ name: "a", total: null, firstDay: null, lastDay: null, counts: [null, 0, 6] }] } as unknown as EventSeriesData;
    expect(renderEventSeries(short)).toMatch(/a\s+6\+\s+<5\s+0\s+6/);
    // A total withheld because it would give a withheld cell back reads as at least the cells shown, never "<5".
    const derived = { ...s, days: days.slice(0, 3), events: [{ name: "a", total: null, firstDay: null, lastDay: null, counts: [7, null, 0] }] } as unknown as EventSeriesData;
    expect(renderEventSeries(derived)).toMatch(/a\s+7\+\s+7\s+<5\s+0/);
    const g = { period, hostnames: "all", goal: { type: "event", value: "x" }, meaning: "m", reached: { current: null, previous: 7, delta: null, pct: null }, sessions: { current: 40, previous: 30, delta: 10, pct: 33.3 }, rate: { current: null, previous: 23 }, suppressed } as unknown as GoalData;
    expect(renderGoal(g)).toMatch(/sessions reaching it\s+<5\s+7\s+-/);
    const f = { period, hostnames: "all", name: null, ordered: true, windowMinutes: 60, meaning: "m", steps: [{ label: "a", sessions: 9, ofFirst: 100, droppedFromPrevious: null }, { label: "b", sessions: null, ofFirst: null, droppedFromPrevious: null }], suppressed } as unknown as OrderedFunnelData;
    expect(renderOrderedFunnel(f)).toMatch(/b\s+<5\s+-\s+<5/);
    const j = { period, hostnames: "all", steps: 3, meaning: "m", journeys: [{ items: ["/", "/a"], count: null }], withheld: { journeys: 0, visits: 0 }, suppressed } as unknown as JourneysData;
    expect(renderJourneys(j)).toContain("<5      / → /a");
  });
});
