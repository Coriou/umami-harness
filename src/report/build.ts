/**
 * Umami answers → report objects (the library's return values and the CLI's `data`). Pure: no I/O, no clock.
 *
 * Numbers: Umami answers JSON numbers, except /metrics/expanded's `pageviews`, which Postgres returns as a STRING
 * (a bigint; seen on 3.4.1 and 3.5.1). Everything goes through `num`.
 */

import { isAcquisitionLike as defaultAcquisition, isIdentifierLike as defaultIdentifier, type NameMatcher } from "../privacy/names.js";
import type { SanitizedAttribution, SanitizedSegment, SegmentFilter } from "../privacy/guard.js";
import type { PrivacyFlag } from "../core/harness.js";
import type { Suppressed } from "../privacy/suppress.js";
import type { Refusal } from "../core/segments.js";
import { change, num, rateChange, round, type Change, type RateChange } from "./format.js";
import { SUPPORTED_UMAMI, compareVersions, docsUrl } from "../version.js";
import { WITHHELD, nameLooksPersonal } from "../privacy/personal.js";
import { bucketOf } from "../core/period.js";

export type HostScope = readonly string[] | string;
export interface PeriodOut {
  label: string;
  current: { start: string; end: string };
  previous: { start: string; end: string };
  /** true when the period ends now, mid-day: both sides cover the same elapsed time. */
  partial?: true;
  /** "year": `previous` is the same span a year earlier (52 weeks for a week). Absent: the span just before. */
  compare?: "year";
}
export interface Finding {
  code: string;
  severity: "attention" | "info";
  message: string;
  suggestion?: string;
}
export interface FilterInfo {
  privacy?: PrivacyFlag;
  segment?: { id: unknown; name: unknown; match: string; filters: SegmentFilter[] };
  direct?: SegmentFilter[];
  applied: string;
  query: Record<string, string>;
  notes: string[];
}

/** A fix line with the project's own hint appended. */
export const withHint = (fix: string, hint?: string): string => (hint ? `${fix}; ${hint}` : fix);

/* ------------------------------------------------------------------ traffic */

export interface TrafficMetrics {
  visitors: number;
  visits: number;
  views: number;
  /** null when there was no visit: a rate over nothing is undefined, not 0. */
  bounceRate: number | null;
  avgVisitSeconds: number | null;
  viewsPerVisit: number | null;
}
type Stats = { visitors?: unknown; visits?: unknown; pageviews?: unknown; bounces?: unknown; totaltime?: unknown } | null | undefined;

/** Each metric's precision: a delta is rounded to it, never coarser. */
const DIGITS: Readonly<Record<keyof TrafficMetrics, number>> = { visitors: 0, visits: 0, views: 0, bounceRate: 4, avgVisitSeconds: 1, viewsPerVisit: 2 };

/** Stats (one period) → the six headline metrics. */
export function trafficMetrics(stats: Stats): TrafficMetrics {
  const visits = num(stats?.visits);
  const per = (x: unknown, d: number): number | null => (visits ? round(num(x) / visits, d) : null);
  return {
    visitors: num(stats?.visitors),
    visits,
    views: num(stats?.pageviews),
    bounceRate: per(stats?.bounces, DIGITS.bounceRate),
    avgVisitSeconds: per(stats?.totaltime, DIGITS.avgVisitSeconds),
    viewsPerVisit: per(stats?.pageviews, DIGITS.viewsPerVisit),
  };
}

export interface DayPoint {
  date: string;
  views: number;
  visitors: number;
}
/** A point of a series: a day, or (by week or month) a bucket named by its first day. */
export interface SeriesPoint extends DayPoint {
  /** By week or month: the bucket's local days inside the period. */
  days?: number;
  /** By week or month: distinct visits. */
  visits?: number;
  /** By week or month: the period covers only part of the bucket. */
  partial?: true;
}
export type SeriesUnit = "day" | "week" | "month";

/** One /stats per bucket → its point (visitors distinct over the bucket). */
export function bucketSeries(buckets: readonly { date: string; days: number; partial: boolean; stats: unknown }[]): SeriesPoint[] {
  return buckets.map((b) => {
    const s = b.stats as Stats;
    return { date: b.date, days: b.days, views: num(s?.pageviews), visitors: num(s?.visitors), visits: num(s?.visits), ...(b.partial ? { partial: true as const } : {}) };
  });
}

/** /pageviews (unit=day) → [{ date, views, visitors }], one point per day of `days` (zero when Umami has none). */
export function dailySeries(pageviews: unknown, days?: readonly string[]): DayPoint[] {
  const pv = pageviews as { pageviews?: { x: unknown; y: unknown }[]; sessions?: { x: unknown; y: unknown }[] } | null;
  const byDate = new Map<string, DayPoint>();
  for (const d of days ?? []) byDate.set(d, { date: d, views: 0, visitors: 0 });
  for (const p of pv?.pageviews ?? []) {
    const d = String(p.x).slice(0, 10);
    byDate.set(d, { ...(byDate.get(d) ?? { date: d, visitors: 0 }), views: num(p.y) });
  }
  for (const s of pv?.sessions ?? []) {
    const d = String(s.x).slice(0, 10);
    byDate.set(d, { ...(byDate.get(d) ?? { date: d, views: 0 }), visitors: num(s.y) });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Umami 3.5.0 changed the visit span (getWebsiteStats: min/max over every event, not pageviews only). */
export const TRAFFIC_MEANING =
  "Visitors count distinct Umami sessions. Visits require a pageview. A bounce is a one-pageview visit without a qualifying custom event. Average visit duration counts custom events from Umami 3.5.0 (3.4.x: pageviews only), so the same visits last longer on 3.5.x; with filters, 3.4.x and 3.5.x can also count different bounces.";

export interface TrafficData {
  period: PeriodOut;
  hostnames: HostScope;
  meaning: string;
  metrics: { visitors: Change; visits: Change; views: Change; bounceRate: RateChange; avgVisitSeconds: RateChange; viewsPerVisit: RateChange };
  /** With `series`: its unit. */
  unit?: SeriesUnit;
  series?: SeriesPoint[];
  /** With `series`: the days the period covers only in part (a rolling window's first day, today so far). */
  partialDays?: string[];
  /** The page the answer is restricted to (`--page`). */
  page?: string;
  filter?: FilterInfo;
}

export function buildTraffic({ period, hosts, current, previous, pageviews = null, days, partialDays, buckets = null }: {
  period: PeriodOut; hosts: HostScope; current: unknown; previous: unknown; pageviews?: unknown; days?: readonly string[]; partialDays?: readonly string[];
  buckets?: { unit: "week" | "month"; buckets: readonly { date: string; days: number; partial: boolean; stats: unknown }[] } | null;
}): TrafficData {
  const c = trafficMetrics(current as Stats);
  const p = trafficMetrics(previous as Stats);
  return {
    period,
    hostnames: hosts,
    meaning: TRAFFIC_MEANING,
    metrics: {
      visitors: change(c.visitors, p.visitors, 0),
      visits: change(c.visits, p.visits, 0),
      views: change(c.views, p.views, 0),
      bounceRate: rateChange(c.bounceRate, p.bounceRate, DIGITS.bounceRate, false),
      avgVisitSeconds: rateChange(c.avgVisitSeconds, p.avgVisitSeconds, DIGITS.avgVisitSeconds),
      viewsPerVisit: rateChange(c.viewsPerVisit, p.viewsPerVisit, DIGITS.viewsPerVisit),
    },
    ...(pageviews ? { unit: "day" as const, series: dailySeries(pageviews, days), partialDays: [...(partialDays ?? [])] } : {}),
    ...(buckets ? { unit: buckets.unit, series: bucketSeries(buckets.buckets), partialDays: [...(partialDays ?? [])] } : {}),
  };
}

/* ------------------------------------------------------------------ pages */

export type PageKind = "path" | "entry" | "exit";
export const PAGE_KINDS: Readonly<Record<PageKind, string>> = Object.freeze({
  path: "pages viewed",
  entry: "entry pages (where visits started)",
  exit: "exit pages (where visits ended)",
});

export interface PagesData {
  period: PeriodOut;
  hostnames: HostScope;
  kind: PageKind;
  meaning: string;
  rows: { path: string; visitors: number; visits: number; views: number }[];
  filter?: FilterInfo;
}

/** /metrics/expanded rows → page rows. */
export function buildPages({ kind, rows, limit, period, hosts }: { kind: PageKind; rows: unknown; limit: number; period: PeriodOut; hosts: HostScope }): PagesData {
  const list = (Array.isArray(rows) ? rows : []) as { name?: unknown; x?: unknown; visitors?: unknown; visits?: unknown; pageviews?: unknown }[];
  return {
    period,
    hostnames: hosts,
    kind,
    meaning: "visitors = distinct visitors who viewed the page; visits = distinct visits; views = pageviews",
    rows: list.slice(0, limit).map((r) => ({ path: String(r.name ?? r.x), visitors: num(r.visitors), visits: num(r.visits), views: num(r.pageviews) })),
  };
}

/* ------------------------------------------------------------------ sources / audience */

/** --by value → Umami metrics type and a label. */
export const BREAKDOWNS = Object.freeze({
  channel: { type: "channel", label: "channels" },
  referrer: { type: "referrer", label: "referrer domains" },
  "utm-source": { type: "utmSource", label: "UTM sources" },
  "utm-medium": { type: "utmMedium", label: "UTM media" },
  "utm-campaign": { type: "utmCampaign", label: "UTM campaigns" },
  country: { type: "country", label: "countries" },
  device: { type: "device", label: "devices" },
  browser: { type: "browser", label: "browsers" },
  os: { type: "os", label: "operating systems" },
  language: { type: "language", label: "languages" },
});
for (const dimension of Object.values(BREAKDOWNS)) Object.freeze(dimension);
export type Breakdown = keyof typeof BREAKDOWNS;
export const SOURCE_DEFAULT: readonly Breakdown[] = Object.freeze(["channel", "referrer", "utm-source", "utm-medium", "utm-campaign"]);
export const isBreakdown = (s: string): s is Breakdown => Object.hasOwn(BREAKDOWNS, s);

type Row = { x?: unknown; y?: unknown };
const rowsOf = (x: unknown): Row[] => (Array.isArray(x) ? (x as Row[]) : []);

export interface BreakdownData {
  by: Breakdown;
  label: string;
  rows: ({ value: string } & Change)[];
}

export function buildBreakdown({ by, current, previous, limit }: { by: Breakdown; current: unknown; previous: unknown; limit: number }): BreakdownData {
  const key = (r: Row): string => (r.x === null || r.x === undefined ? "(none)" : String(r.x));
  const prev = new Map(rowsOf(previous).map((r) => [key(r), num(r.y)]));
  return { by, label: BREAKDOWNS[by].label, rows: rowsOf(current).slice(0, limit).map((r) => ({ value: key(r), ...change(r.y, prev.get(key(r)) ?? 0) })) };
}

export interface SourcesData {
  period: PeriodOut;
  hostnames: HostScope;
  meaning: string;
  breakdowns: BreakdownData[];
  /** The page the answer is restricted to (`--page`). */
  page?: string;
  filter?: FilterInfo;
}

export function buildSources({ period, hosts, breakdowns }: { period: PeriodOut; hosts: HostScope; breakdowns: BreakdownData[] }): SourcesData {
  return {
    period,
    hostnames: hosts,
    meaning: "counts = distinct visitors in the period (a visitor can appear under several values); aggregate traffic only, never joined to events",
    breakdowns,
  };
}

/* ------------------------------------------------------------------ events */

export interface EventRules {
  known: readonly { name: string; reason: string }[];
  legacy: readonly ({ prefix: string; reason: string } | { name: string; reason: string })[];
}
export type EventStatus = "catalogue" | "known" | "legacy" | "unknown";

/** "known" | "legacy" | "unknown" for a fired name outside the catalogue, with its reason. */
export function classifyUncatalogued(name: string, rules: EventRules, catalogued: boolean): { kind: "known" | "legacy" | "unknown"; reason: string } {
  const k = rules.known.find((x) => x.name === name);
  if (k) return { kind: "known", reason: k.reason };
  const l = rules.legacy.find((x) => ("prefix" in x ? name.startsWith(x.prefix) : name === x.name));
  if (l) return { kind: "legacy", reason: l.reason };
  return {
    kind: "unknown",
    reason: catalogued ? "fires but is declared nowhere (not in the event catalogue, not in events.known or events.legacy)" : "no event catalogue is configured (events.catalogue), so it cannot be checked",
  };
}

/** Event reports may be restricted by acquisition. Their withheld counts and
 * the changes derived from those counts are null, never zero. */
interface EventScope {
  filter?: FilterInfo;
  privacy?: PrivacyFlag;
  suppressed?: Suppressed;
}
interface EventChange {
  current: number | null;
  previous: number | null;
  delta: number | null;
  pct: number | null;
  withheld?: string;
}

export interface EventsData extends EventScope {
  period: PeriodOut;
  hostnames: HostScope;
  page?: string;
  meaning: string;
  /** The catalogue source kind; "none" means no never-fired list and no "unknown" attention. */
  catalogue: string;
  events: ({ name: string; status: EventStatus } & EventChange)[];
  neverFired: { name: string; previous: number | null; withheld?: string }[];
  uncatalogued: Record<"known" | "legacy" | "unknown", { name: string; count: number | null; reason: string; withheld?: string }[]>;
}

export function buildEvents({ period, hosts, current, previous, catalogue, catalogueKind, rules }: { period: PeriodOut; hosts: HostScope; current: unknown; previous: unknown; catalogue: readonly string[] | null; catalogueKind: string; rules: EventRules }): EventsData {
  const sum = (rows: Row[]) => {
    const counts = new Map<unknown, number>();
    for (const r of rows) counts.set(r.x, (counts.get(r.x) ?? 0) + num(r.y));
    return counts;
  };
  const cur = sum(rowsOf(current));
  const prev = sum(rowsOf(previous));
  const names = [...new Set([...cur.keys(), ...prev.keys()])].filter((n): n is string => typeof n === "string");
  const inCatalogue = new Set(catalogue ?? []);
  const catalogued = catalogue !== null;
  const events = names
    .map((name) => ({ name, ...change(cur.get(name) ?? 0, prev.get(name) ?? 0), status: (inCatalogue.has(name) ? "catalogue" : classifyUncatalogued(name, rules, catalogued).kind) as EventStatus }))
    .sort((a, b) => b.current - a.current || b.previous - a.previous || a.name.localeCompare(b.name));
  const uncat = (kind: "known" | "legacy" | "unknown") =>
    events.filter((e) => e.status === kind && e.current > 0).map((e) => ({ name: e.name, count: e.current, reason: classifyUncatalogued(e.name, rules, catalogued).reason }));
  return {
    period,
    hostnames: hosts,
    meaning: "counts = occurrences (not visitors)",
    catalogue: catalogueKind,
    events,
    // A catalogue name the guard would withhold (an e-mail address) is not "never fired": its count may sit in a
    // withheld row. The catalogue loader refuses such names; this keeps the answer right even without it.
    neverFired: (catalogue ?? []).filter((n) => !cur.get(n) && !(nameLooksPersonal(n) && cur.has(WITHHELD))).map((n) => ({ name: n, previous: prev.get(n) ?? 0 })),
    uncatalogued: { known: uncat("known"), legacy: uncat("legacy"), unknown: uncat("unknown") },
  };
}

const DATA_TYPES: Readonly<Record<string, string>> = { 1: "string", 2: "number", 3: "boolean", 4: "date", 5: "array" };

/** How many times one event fired, in the period and the previous one (null: not determinable). */
export interface Occurrences {
  current: number | null;
  previous: number | null;
}

export interface EventPropertiesData {
  period: PeriodOut;
  hostnames: HostScope;
  event: string;
  occurrences: Occurrences;
  meaning: string;
  properties: { name: string; type: string; count: number }[];
}

type EventDataRow = { eventName?: unknown; propertyName?: unknown; dataType?: unknown; total?: unknown };

/** /event-data/events rows → one event's property NAMES and counts (never values). */
export function buildEventProperties({ period, hosts, event, rows, occurrences }: { period: PeriodOut; hosts: HostScope; event: string; rows: unknown; occurrences: Occurrences }): EventPropertiesData {
  const props = (Array.isArray(rows) ? (rows as EventDataRow[]) : [])
    .filter((r) => r.eventName === event)
    .map((r) => ({ name: String(r.propertyName), type: DATA_TYPES[String(r.dataType)] ?? String(r.dataType), count: num(r.total) }));
  return { period, hostnames: hosts, event, occurrences, meaning: "occurrences = times the event fired; property names and how many times each was sent; values are never read", properties: props.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)) };
}

/** "2026-12-08T00:00:00Z" or "2026-12-08 00:00:00" → "2026-12-08" (Umami's day bucket, already in the asked timezone). */
const dayOf = (t: unknown): string => String(t ?? "").slice(0, 10);

export interface EventSeriesData extends EventScope {
  period: PeriodOut;
  hostnames: HostScope;
  page?: string;
  meaning: string;
  unit: SeriesUnit;
  days: string[];
  /** By week or month: each bucket's first day; `counts` follow it. By day, `counts` follow `days`. */
  buckets?: string[];
  /** The days the period covers only in part (a rolling window's first day, today so far). */
  partialDays: string[];
  /** By week or month: the buckets the period covers only in part (their first days, as in `buckets`). */
  partialBuckets?: string[];
  events: { name: string; total: number | null; firstDay: string | null; lastDay: string | null; counts: (number | null)[]; withheld?: string }[];
}

/** /events/series rows ({ x: event, t: day, y: count }) → one row per event with its daily counts over every day of the period. */
export function buildEventSeries({ period, hosts, rows, days, partialDays = [], partialBuckets = [], tz, page = null, unit = "day" }: { period: PeriodOut; hosts: HostScope; rows: unknown; days: string[]; partialDays?: readonly string[]; partialBuckets?: readonly string[]; tz: string; page?: string | null; unit?: SeriesUnit }): EventSeriesData {
  // Occurrences add up: a week or a month is the sum of its days.
  const keyOf = (d: string): string => bucketOf(d, unit);
  const keys = [...new Set(days.map(keyOf))];
  const by = new Map<string, Map<string, number>>();
  for (const r of (Array.isArray(rows) ? rows : []) as { x?: unknown; t?: unknown; y?: unknown }[]) {
    if (!r?.x) continue;
    const name = String(r.x);
    const m = by.get(name) ?? new Map<string, number>();
    const k = keyOf(dayOf(r.t));
    m.set(k, (m.get(k) ?? 0) + num(r.y));
    by.set(name, m);
  }
  const events = [...by.entries()]
    .map(([name, m]) => {
      const counts = keys.map((d) => m.get(d) ?? 0);
      return { name, total: counts.reduce((a, b) => a + b, 0), firstDay: keys.find((d) => m.get(d)) ?? null, lastDay: [...keys].reverse().find((d) => m.get(d)) ?? null, counts };
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const per = unit === "day" ? "day" : unit === "week" ? "week (Monday to Sunday)" : "month";
  return { period, hostnames: hosts, ...(page ? { page } : {}), meaning: `occurrences per ${per} in ${tz} (not visitors)`, unit, days, ...(unit === "day" ? {} : { buckets: keys }), partialDays: [...partialDays], ...(unit === "day" ? {} : { partialBuckets: keys.filter((k) => partialBuckets.includes(k)) }), events };
}

export interface EventsByPageData {
  period: PeriodOut;
  hostnames: HostScope;
  meaning: string;
  /** visitors: distinct visitors who viewed the page (Umami's /metrics type=path counts visitors, not views). */
  pages: { path: string; visitors: number; events: { name: string; count: number }[] }[];
}

export function buildEventsByPage({ period, hosts, pages }: { period: PeriodOut; hosts: HostScope; pages: { path: string; visitors: unknown; events: unknown }[] }): EventsByPageData {
  return {
    period,
    hostnames: hosts,
    meaning: "per page (the top pages by visitors): distinct visitors who viewed it, then custom-event occurrences recorded with that page's URL",
    pages: pages.map((p) => ({
      path: p.path,
      visitors: num(p.visitors),
      events: rowsOf(p.events).map((r) => ({ name: String(r.x), count: num(r.y) })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    })),
  };
}

export interface EventValuesData {
  period: PeriodOut;
  hostnames: HostScope;
  event: string;
  occurrences: Occurrences;
  meaning: string;
  properties: { name: string; count: number; values?: { value: string; count: number }[]; withheld?: string }[];
}

export function buildEventValues({ period, hosts, event, properties, occurrences }: { period: PeriodOut; hosts: HostScope; event: string; properties: { name: string; count: number; values?: unknown; withheld?: string }[]; occurrences: Occurrences }): EventValuesData {
  return {
    period,
    hostnames: hosts,
    event,
    occurrences,
    meaning: "per property: how many times each value was sent (top 100, aggregate); values of properties off the allow-list are withheld",
    properties: properties.map((p) => ({
      name: p.name,
      count: num(p.count),
      ...(p.values !== undefined
        ? { values: (Array.isArray(p.values) ? (p.values as { value?: unknown; total?: unknown }[]) : []).map((v) => ({ value: String(v.value), count: num(v.total) })) }
        : { withheld: p.withheld ?? "withheld" }),
    })),
  };
}

/* ------------------------------------------------------------------ funnel */

export interface AggregateFunnel {
  label: string;
  pages: readonly string[];
  steps: readonly string[];
  side: readonly string[];
}
export interface FunnelSide {
  pageVisitors: number;
  events: Map<string, number>;
}
export interface FunnelStep extends EventChange {
  label: string;
  kind: "page_visitors" | "event_occurrences";
  ofFirst: number | null;
}
export interface FunnelData extends EventScope {
  period: PeriodOut;
  hostnames: HostScope;
  name: string;
  note: string;
  steps: FunnelStep[];
  side: FunnelStep[];
}

export function buildFunnel({ period, hosts, current, previous, funnel }: { period: PeriodOut; hosts: HostScope; current: FunnelSide; previous: FunnelSide; funnel: AggregateFunnel }): FunnelData {
  const first = current.pageVisitors;
  const step = (label: string, kind: FunnelStep["kind"], c: number, p: number): FunnelStep => ({ label, kind, ...change(c, p), ofFirst: first ? round((c / first) * 100, 1) : null });
  const ev = (side: FunnelSide, e: string): number => side.events.get(e) ?? 0;
  return {
    period,
    hostnames: hosts,
    name: funnel.label,
    note: "AGGREGATE counts per step (visitors for the page, occurrences for each event), not a per-visitor funnel; never broken down by source",
    steps: [step(`visitors of ${funnel.pages.join(" + ")}`, "page_visitors", current.pageVisitors, previous.pageVisitors), ...funnel.steps.map((e) => step(e, "event_occurrences", ev(current, e), ev(previous, e)))],
    side: funnel.side.map((e) => step(e, "event_occurrences", ev(current, e), ev(previous, e))),
  };
}

export interface OrderedFunnelData extends EventScope {
  period: PeriodOut;
  hostnames: HostScope;
  name: string | null;
  ordered: true;
  windowMinutes: number;
  meaning: string;
  steps: { label: string; sessions: number | null; withheld?: string; ofFirst: number | null; droppedFromPrevious: number | null }[];
}

/** Umami's ordered funnel: sessions at each step, having done the previous ones in order within the window. */
export function buildOrderedFunnel({ period, hosts, name = null, steps, windowMinutes, rows }: { period: PeriodOut; hosts: HostScope; name?: string | null; steps: readonly string[]; windowMinutes: number; rows: unknown }): OrderedFunnelData {
  const list = (Array.isArray(rows) ? rows : []) as { visitors?: unknown; dropped?: unknown }[];
  const first = num(list[0]?.visitors);
  return {
    period,
    hostnames: hosts,
    name,
    ordered: true,
    windowMinutes,
    meaning: `Sessions completing each step in order within ${windowMinutes} minutes of the previous step (on PostgreSQL; ClickHouse, as on Umami Cloud, measures the window from the first step). On PostgreSQL, hostname and audience filters apply to the first step only. A path can match a custom event in 3.4.x and requires a pageview in 3.5.1.`,
    steps: steps.map((label, i) => {
      const r = list[i] ?? {};
      const visitors = num(r.visitors);
      return { label, sessions: visitors, ofFirst: first ? round((visitors / first) * 100, 1) : null, droppedFromPrevious: i ? num(r.dropped) : null };
    }),
  };
}

/* ------------------------------------------------------------------ goal, journeys */

export interface GoalData extends EventScope {
  period: PeriodOut;
  hostnames: HostScope;
  goal: { type: "path" | "event"; value: string };
  meaning: string;
  reached: EventChange;
  sessions: EventChange;
  rate: { current: number | null; previous: number | null };
}

/** Sessions that reached a path or an event, of all sessions (Umami's goal engine), against the previous period. */
export function buildGoal({ period, hosts, goal, current, previous }: { period: PeriodOut; hosts: HostScope; goal: GoalData["goal"]; current: unknown; previous: unknown }): GoalData {
  type G = { num?: unknown; total?: unknown } | null | undefined;
  const c = current as G;
  const p = previous as G;
  const rate = (g: G): number | null => (num(g?.total) ? round((num(g?.num) / num(g?.total)) * 100, 1) : null);
  return {
    period,
    hostnames: hosts,
    goal,
    meaning: "sessions that reached the goal, of all sessions with any event in the period (a pageview or a custom event), so all sessions can exceed the visitors of traffic, which counts sessions with a pageview (Umami's goal engine; aggregate, never by source)",
    reached: change(num(c?.num), num(p?.num)),
    sessions: change(num(c?.total), num(p?.total)),
    rate: { current: rate(c), previous: rate(p) },
  };
}

export interface JourneysData extends EventScope {
  period: PeriodOut;
  hostnames: HostScope;
  steps: number;
  startStep?: string;
  endStep?: string;
  meaning: string;
  journeys: { items: (string | null)[]; count: number | null; withheld?: string }[];
  /** visits: null when under minVisits (a sum over one rare journey would be its count). */
  withheld: { journeys: number; visits: number | null };
  minVisits: number;
}

export function buildJourneys({ period, hosts, steps, startStep = null, endStep = null, answer }: { period: PeriodOut; hosts: HostScope; steps: number; startStep?: string | null; endStep?: string | null; answer: { journeys: { items: (string | null)[]; count: number }[]; withheld: { journeys: number; visits: number | null }; minVisits: number } }): JourneysData {
  return {
    period,
    hostnames: hosts,
    steps,
    ...(startStep ? { startStep } : {}),
    ...(endStep ? { endStep } : {}),
    meaning: `the most common sequences of a visit's first ${steps} hits (pages and custom events), with how many visits followed each; Umami answers the top 100; a sequence followed by fewer than ${answer.minVisits} visits is withheld (it would describe a person, not a common path); never by source`,
    journeys: answer.journeys,
    withheld: answer.withheld,
    minVisits: answer.minVisits,
  };
}

/* ------------------------------------------------------------------ realtime */

export interface RealtimeData {
  hostnames: HostScope;
  activeVisitors: { count: number; window: string; scope: string };
  last30Minutes: {
    meaning: string;
    totals: { views: number; visitors: number; events: number; countries: number };
    topUrls: { value: string; count: number }[];
    topReferrers: { value: string; count: number }[];
    topCountries: { value: string; count: number }[];
  };
}

const topOf = (obj: unknown, n = 5): { value: string; count: number }[] =>
  Object.entries((obj && typeof obj === "object" ? obj : {}) as Record<string, unknown>)
    .filter(([k]) => k && k !== "null")
    .sort((a, b) => num(b[1]) - num(a[1]))
    .slice(0, n)
    .map(([value, count]) => ({ value, count: num(count) }));

export function buildRealtime({ hosts, active, realtime }: { hosts: HostScope; active: unknown; realtime: unknown }): RealtimeData {
  const rt = realtime as { totals?: Record<string, unknown>; urls?: unknown; referrers?: unknown; countries?: unknown } | null;
  return {
    hostnames: hosts,
    activeVisitors: { count: num((active as { visitors?: unknown } | null)?.visitors), window: "last 5 minutes", scope: "all hostnames: Umami's /active takes no filter" },
    last30Minutes: {
      meaning: "topUrls and topReferrers count every event (pageviews and custom events) on that URL / from that referrer, not views; topCountries count visitors",
      totals: { views: num(rt?.totals?.views), visitors: num(rt?.totals?.visitors), events: num(rt?.totals?.events), countries: num(rt?.totals?.countries) },
      topUrls: topOf(rt?.urls),
      topReferrers: topOf(rt?.referrers),
      topCountries: topOf(rt?.countries),
    },
  };
}

/* ------------------------------------------------------------------ status */

const PROVISION_CHECK = "`umami-harness provision check` is the proof (it tries every website)";
/**
 * Why a listed count is only a lower bound (GET /api/websites?includeTeams=1): 3.4.x lists the user's own websites
 * and those of teams where it is team-owner or team-manager, so a team-view-only membership elsewhere is invisible;
 * 3.5.x lists every team the user belongs to.
 */
export const VISIBILITY_LOWER_BOUND = `Umami's website listing is a lower bound: 3.4.x lists a team's websites only to its owners and managers, so a view-only membership of another team is invisible (3.5.x lists them all); least privilege is NOT established by this listing: ${PROVISION_CHECK}`;
/** The listing proves it (the doctor's credential.least_privilege rule): Umami 3.5+, complete, nothing beyond the configured websites, a view-only user. */
export const VISIBILITY_COMPLETE = "Umami 3.5+ lists every website a user can read, this listing is complete, and it holds no website beyond the configured ones: least privilege is established for websites (`umami-harness provision check` also proves it)";
export const VISIBILITY_UNKNOWN = `this Umami version cannot list a team's websites for a view-only member (3.4.x lists them to team owners and managers only), so how many websites the credential can read is UNKNOWN; ${PROVISION_CHECK}`;
export const VISIBILITY_UNREADABLE = `the configured website is not readable with this credential, so its absence from /api/websites says nothing about the version; how many websites the credential can read is UNKNOWN; ${PROVISION_CHECK}`;

export interface StatusData {
  instance: { baseUrl: string; flavor: string; heartbeat: boolean; version: { value: string; source: string } | null };
  credential: { kind: string; username: string | null; role: string | null; isAdmin: boolean; authType: string | null };
  /** leastPrivilege: true only when the listing proves it (see VISIBILITY_COMPLETE); false means "not established". */
  websites: { atLeast: number; listed: boolean; configured: number; leastPrivilege: boolean; note: string };
  website: { key: string; id: string; readable: boolean; firstEvent: string | null; lastEvent: string | null; hoursSinceLastEvent: number | null; productionViewsLast24h: number | null };
  findings: Finding[];
}

export interface StatusInput {
  baseUrl: string;
  flavor: string;
  websiteKey: string;
  websiteId: string;
  configuredIds: readonly string[];
  hostnames: readonly string[];
  staleHours: number;
  heartbeat: boolean;
  me: unknown;
  websites: unknown;
  daterange: unknown;
  last24h: unknown;
  freshness?: unknown;
  now: number;
  credentialKind: string;
  websiteError?: { status: number | null; message: string } | null;
  version?: { value: string; source: string } | null;
  versionVerdict?: string;
  fixHints?: { tracker?: string };
}

const PROVISION = "umami-harness provision agent makes one (dry run first)";

export function buildStatus(o: StatusInput): StatusData {
  const { baseUrl, websiteId, heartbeat, now, credentialKind, websiteError = null } = o;
  const findings: Finding[] = [];
  const me = o.me as { user?: { username?: string; role?: string; isAdmin?: boolean }; authType?: string } | null;
  const role = me?.user?.role ?? null;
  if (me?.user?.isAdmin || role === "admin") {
    findings.push({ code: "credential_admin", severity: "attention", message: `the credential acts as an ADMIN (user "${me?.user?.username}"): it can read per-visitor data and change the instance`, suggestion: `use a view-only user's API key, a team-view-only member of a team that owns only the configured websites (${PROVISION})` });
  } else if (role !== "view-only") {
    findings.push({ code: "credential_not_view_only", severity: "attention", message: `the credential's global role is "${role}", not view-only`, suggestion: `set the agent user's role to view-only (${PROVISION})` });
  }
  const listing = o.websites as { data?: unknown; count?: unknown } | null;
  const data = listing?.data;
  const rows = Array.isArray(data) ? (data as unknown[]).filter((w): w is { id: string; name?: string } => !!w && typeof w === "object" && typeof (w as { id?: unknown }).id === "string") : [];
  const malformed = !Array.isArray(data) || rows.length !== data.length;
  const listed = rows.some((w) => w.id.toLowerCase() === websiteId.toLowerCase());
  const readable = !websiteError;
  const total = Math.max(num(listing?.count), rows.length);
  const atLeast = listed ? total : total + (readable ? 1 : 0);
  const configured = new Set(o.configuredIds.map((x) => x.toLowerCase()));
  if (malformed) {
    findings.push({ code: "websites_listing_unreadable", severity: "attention", message: `Umami's /api/websites answer is not a list of websites (${Array.isArray(data) ? `${data.length - rows.length} row(s) without an id` : `data is ${data === null ? "null" : typeof data}`}), so how many websites the credential can read is UNKNOWN`, suggestion: "run `umami-harness provision check` (it tries every website); check instance.url points at an Umami instance" });
  }
  if (websiteError) {
    findings.push({
      code: "website_not_readable", severity: "attention",
      message: `website ${websiteId} is NOT readable with this credential (${websiteError.message.split("\n")[0]}); Umami answers 401 both for a refused credential and for a user outside the team that owns the website, and /api/me worked, so it is the latter (or the website id is wrong)`,
      suggestion: `make the credential's user a team-view-only member of the team that owns the website (umami-harness provision agent), or check websites.${o.websiteKey}.id in the config`,
    });
  }
  const others = rows.filter((w) => !configured.has(w.id.toLowerCase()));
  if (others.length || atLeast > configured.size) {
    const names = [...rows.map((w) => w.name ?? w.id), ...(total > rows.length ? [`and ${total - rows.length} more on other pages`] : [])];
    findings.push({ code: "credential_sees_many_websites", severity: "attention", message: `the credential can see at least ${atLeast} website(s) (${names.join(", ")}${listed ? "" : ", and this one"}), beyond the ${configured.size} configured`, suggestion: `give the agent user a team that owns only the configured websites (${PROVISION})` });
  }
  if (!listed && readable && !malformed) {
    findings.push({ code: "website_not_listed", severity: "info", message: `website ${websiteId} is not in /api/websites for this user: ${VISIBILITY_UNKNOWN}` });
  }
  // The doctor's rule: on 3.5+ (an exact version) a complete listing of a view-only user's websites is the truth.
  const v = o.version?.value ?? "";
  const leastPrivilege = role === "view-only" && !me?.user?.isAdmin && listed && readable && !malformed && total === rows.length && !others.length
    && /^\d+\.\d+\.\d+$/.test(v) && compareVersions(v, "3.5.0") >= 0;
  const daterange = o.daterange as { startDate?: string; endDate?: string } | null;
  const last = daterange?.endDate ?? null;
  const lastMs = last ? Date.parse(last) : NaN;
  const hoursSinceLast = Number.isFinite(lastMs) ? round((now - lastMs) / 3_600_000, 1) : null;
  const views24h = readable && o.hostnames.length ? num((o.last24h as { pageviews?: unknown } | null)?.pageviews) : null;
  const freshViews = o.freshness ? num((o.freshness as { pageviews?: unknown }).pageviews) : views24h;
  if (!readable) {
    // no freshness verdict on a website we could not read
  } else if (hoursSinceLast === null || hoursSinceLast > o.staleHours) {
    const what = !last ? "the website has no data" : hoursSinceLast === null ? `the last event's date is unreadable (/daterange endDate "${String(last).slice(0, 40)}")` : `the last event (any hostname) is ${hoursSinceLast} h old`;
    findings.push({ code: "data_stale", severity: "attention", message: what, suggestion: withHint("check that the site loads the Umami tracker script and that the instance accepts /api/send", o.fixHints?.tracker) });
  } else if (freshViews === 0) {
    findings.push({ code: "production_stale", severity: "attention", message: `no pageview from ${o.hostnames.join(", ")} in the last ${o.staleHours} h (other hostnames still send)`, suggestion: withHint("check the tracker script on the production site (its data-website-id and data-domains)", o.fixHints?.tracker) });
  }
  if (o.versionVerdict === "version_untested" && o.version) {
    findings.push({ code: "version_untested", severity: "attention", message: `Umami ${o.version.value} is newer than the versions this harness was tested with`, suggestion: "check for a newer umami-harness; report anything that breaks" });
  } else if (o.versionVerdict === "version_inexact" && o.version) {
    findings.push({ code: "version_inexact", severity: "info", message: `Umami ${o.version.value}: telemetry is off, so the exact version is unknown (tested: ${SUPPORTED_UMAMI.tested.join(", ")})` });
  } else if (o.versionVerdict === "version_unsupported" && o.version) {
    findings.push({ code: "version_unsupported", severity: "attention", message: `Umami ${o.version.value} is older than this harness supports (3.4.0)`, suggestion: "upgrade Umami to 3.4.0 or newer" });
  }
  return {
    instance: { baseUrl, flavor: o.flavor, heartbeat, version: o.version ?? null },
    credential: { kind: credentialKind, username: me?.user?.username ?? null, role, isAdmin: !!me?.user?.isAdmin, authType: me?.authType ?? null },
    websites: { atLeast, listed, configured: configured.size, leastPrivilege, note: malformed ? `the listing could not be read; ${PROVISION_CHECK}` : !readable ? VISIBILITY_UNREADABLE : leastPrivilege ? VISIBILITY_COMPLETE : listed ? VISIBILITY_LOWER_BOUND : VISIBILITY_UNKNOWN },
    website: { key: o.websiteKey, id: websiteId, readable, firstEvent: daterange?.startDate ?? null, lastEvent: last, hoursSinceLastEvent: hoursSinceLast, productionViewsLast24h: views24h },
    findings,
  };
}

/* ------------------------------------------------------------------ privacy */

export interface PrivacyData {
  period: { scope: "whole_range" | "explicit"; label: string; current: { start: string; end: string } };
  hostnames: "all";
  complete: boolean;
  checks: {
    identifiedUsers: { count: number; capped: boolean };
    sessionProperties: { name: string; count: number }[];
    identifierEventProperties: { event: string; name: string; count: number }[];
    acquisitionEventProperties: { event: string; name: string; count: number }[];
    recorderEnabled: boolean;
    nonProductionHostnames: { hostname: string; visitors: number }[];
  };
  findings: Finding[];
}

const PURGE = `stored values stay until the instance owner removes them (${docsUrl("docs/privacy.md", "cleaning-up-stored-data")})`;

export function buildPrivacy(o: {
  period: PrivacyData["period"];
  identified: { count: number; capped: boolean };
  sessionProperties: unknown;
  eventProperties: EventDataRow[];
  recorder: unknown;
  hostnames: unknown;
  productionHostnames: readonly string[];
  incomplete?: string[];
  isIdentifierLike?: NameMatcher;
  isAcquisitionLike?: NameMatcher;
  /** The project's privacy hint (fixHints.privacy), appended to the findings about stored data. */
  fixHint?: string;
  /** The project's tracker hint (fixHints.tracker), appended to the finding about the tracker tag. */
  trackerHint?: string;
}): PrivacyData {
  const { identified, incomplete = [], isIdentifierLike = defaultIdentifier, isAcquisitionLike = defaultAcquisition, fixHint, trackerHint } = o;
  const findings: Finding[] = [];
  const sessionProperties = (Array.isArray(o.sessionProperties) ? o.sessionProperties : []) as { propertyName?: unknown; total?: unknown }[];
  const hint = (s: string): string => withHint(s, fixHint);
  if (incomplete.length) {
    // First: a check that could not read everything must never read as "anonymous".
    findings.push({ code: "privacy_incomplete", severity: "attention", message: `the privacy check is INCOMPLETE, so it cannot say the data is anonymous: ${incomplete.join("; ")}`, suggestion: hint("check the server clock if the first event is in the future. For a row limit, audit shorter date ranges with --from and --to and inspect what sends those fields") });
  }
  if (identified.count > 0) {
    findings.push({ code: "identified_sessions", severity: "attention", message: `${identified.capped ? "at least " : ""}${identified.count} identified user(s) (Umami distinct ids) sent data in the period: something calls umami.identify()`, suggestion: hint(`remove the identify() call; ${PURGE}`) });
  }
  if (sessionProperties.length) {
    findings.push({ code: "session_properties", severity: "attention", message: `session properties are being stored: ${sessionProperties.map((p) => `${String(p.propertyName)} (${num(p.total)})`).join(", ")}`, suggestion: hint(`session data comes from identify(): remove it; ${PURGE}`) });
  }
  // A property NAME withheld as personal (an e-mail address as a name) is worse than one named like an identifier.
  const bad = o.eventProperties.filter((r) => r.propertyName === WITHHELD || isIdentifierLike(r.propertyName));
  if (bad.length) {
    findings.push({ code: "identifier_event_properties", severity: "attention", message: `event properties named like identifiers: ${bad.map((r) => `${String(r.eventName)}.${String(r.propertyName)} (${num(r.total)})`).join(", ")}`, suggestion: hint(`stop sending them; ${PURGE}`) });
  }
  const acq = o.eventProperties.filter((r) => !isIdentifierLike(r.propertyName) && isAcquisitionLike(r.propertyName));
  if (acq.length) {
    findings.push({ code: "acquisition_event_properties", severity: "attention", message: `event properties carrying how the visitor arrived (UTM, ad click id, referrer, channel, campaign): ${acq.map((r) => `${String(r.eventName)}.${String(r.propertyName)} (${num(r.total)})`).join(", ")}; on an event that is conversion attribution`, suggestion: hint(`stop sending them: Umami already records UTM and click ids per pageview from the URL; ${PURGE}`) });
  }
  const recorder = o.recorder as { enabled?: boolean; replayEnabled?: boolean; heatmapEnabled?: boolean } | null;
  if (recorder?.enabled) {
    findings.push({ code: "recorder_enabled", severity: "attention", message: `session replay / heatmaps are ENABLED on the website (replay ${recorder.replayEnabled ? "on" : "off"}, heatmaps ${recorder.heatmapEnabled ? "on" : "off"}): one script tag away from recording visitors`, suggestion: hint("disable recording on the website in Umami (website settings; umami-harness provision agent --recorder-off does it)") });
  }
  const production = new Set(o.productionHostnames);
  const foreign = production.size ? rowsOf(o.hostnames).filter((h) => h.x && !production.has(String(h.x))) : [];
  if (foreign.length) {
    findings.push({ code: "non_production_hostnames", severity: "info", message: `non-production hostnames send to this website: ${foreign.map((h) => `${String(h.x)} (${num(h.y)} visitors)`).join(", ")}`, suggestion: withHint(`set data-domains="${[...production].join(",")}" on the tracker script so only production hostnames send`, trackerHint) });
  }
  return {
    period: o.period,
    hostnames: "all",
    complete: !incomplete.length,
    checks: {
      identifiedUsers: identified,
      sessionProperties: sessionProperties.map((p) => ({ name: String(p.propertyName), count: num(p.total) })),
      identifierEventProperties: bad.map((r) => ({ event: String(r.eventName), name: String(r.propertyName), count: num(r.total) })),
      acquisitionEventProperties: acq.map((r) => ({ event: String(r.eventName), name: String(r.propertyName), count: num(r.total) })),
      recorderEnabled: !!recorder?.enabled,
      nonProductionHostnames: foreign.map((h) => ({ hostname: String(h.x), visitors: num(h.y) })),
    },
    findings,
  };
}

/* ------------------------------------------------------------------ segments */

export interface SegmentsData {
  meaning: string;
  segments: {
    id: string;
    name: string;
    type: string;
    match: string;
    filters: SegmentFilter[];
    sessionPropertyFilters: SanitizedSegment["parameters"]["sessionPropertyFilters"];
    action?: unknown;
    dateRange?: unknown;
    applicable: boolean;
    refused?: string;
    refusedBy?: "privacy_guard" | "unsupported";
    createdAt: string | null;
    updatedAt: string | null;
  }[];
}

export function buildSegments({ segments, refusalOf }: { segments: readonly SanitizedSegment[]; refusalOf: (s: SanitizedSegment) => Refusal | null }): SegmentsData {
  return {
    meaning: "saved segments and cohorts of the website (Umami UI → Segments): definitions only. A segment is applied with --segment NAME|ID on traffic, pages and sources; a filter value is shown only for pages, referrers, UTM values and coarse audience fields",
    segments: segments.map((s) => {
      const why = refusalOf(s);
      return {
        id: String(s.id), name: String(s.name), type: String(s.type), match: s.parameters.match ?? "all",
        filters: s.parameters.filters, sessionPropertyFilters: s.parameters.sessionPropertyFilters,
        ...(s.parameters.action ? { action: s.parameters.action } : {}), ...(s.parameters.dateRange ? { dateRange: s.parameters.dateRange } : {}),
        applicable: !why, ...(why ? { refused: why.reason, refusedBy: why.privacy ? ("privacy_guard" as const) : ("unsupported" as const) } : {}),
        createdAt: (s.createdAt as string | null | undefined) ?? null, updatedAt: (s.updatedAt as string | null | undefined) ?? null,
      };
    }),
  };
}

/* ------------------------------------------------------------------ attribution (attribution profile only) */

export const ATTRIBUTION_LABELS: Readonly<Record<string, string>> = Object.freeze({
  referrer: "Referrer domain", paidAds: "Paid ads (click ids)", utm_source: "UTM source", utm_medium: "UTM medium",
  utm_campaign: "UTM campaign", utm_content: "UTM content", utm_term: "UTM term",
});

export interface AttributionData {
  privacy?: PrivacyFlag;
  period: PeriodOut;
  hostnames: HostScope;
  conversion: { type: "path" | "event"; value: string };
  model: "first-click" | "last-click";
  meaning: string;
  total: { occurrences: number | null; visitors: number | null; visits: number | null };
  dimensions: { key: string; label: string; rows: { name: string; sessions: number | null }[] }[];
  minCount: number;
}

export function buildAttribution(o: { period: PeriodOut; hosts: HostScope; conversion: AttributionData["conversion"]; model: AttributionData["model"]; answer: SanitizedAttribution }): AttributionData {
  const a = o.answer;
  return {
    period: o.period,
    hostnames: o.hosts,
    conversion: o.conversion,
    model: o.model,
    meaning: `sessions that reached the conversion, each credited to the referrer, ad click id and UTM values of its ${o.model === "first-click" ? "first event" : "last event before the conversion"} (Umami's ${o.model} model; a session whose credited event carries none is not listed); values under ${a.minCount} are merged into one row; Umami lists the top 20 per dimension`,
    total: { occurrences: a.total.pageviews, visitors: a.total.visitors, visits: a.total.visits },
    dimensions: Object.entries(a.dimensions).map(([key, rows]) => ({ key, label: ATTRIBUTION_LABELS[key] ?? key, rows: rows.map((r) => ({ name: r.name, sessions: r.value })) })),
    minCount: a.minCount,
  };
}
