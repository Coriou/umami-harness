/**
 * The reads behind every command: which guarded requests each one makes, and how their answers are combined
 * (report/build.ts). Ported from the original CLI's readers, with the project knobs (time zone, hostnames,
 * funnels, catalogue) passed in instead of constants.
 */

import { HarnessError } from "../errors.js";
import type { UmamiClient } from "../client/http.js";
import type { NameFamilies } from "../privacy/names.js";
import type { SanitizedAttribution, SanitizedJourneys, SanitizedSegment } from "../privacy/guard.js";
import type { Profile } from "../privacy/profiles.js";
import { WITHHELD } from "../privacy/personal.js";
import {
  BREAKDOWNS, SOURCE_DEFAULT, buildAttribution, buildBreakdown, buildEventProperties, buildEventSeries, buildEventValues, buildEvents, buildEventsByPage, buildFunnel, buildGoal,
  buildJourneys, buildOrderedFunnel, buildPages, buildPrivacy, buildRealtime, buildSegments, buildSources, buildStatus, buildTraffic,
  type AggregateFunnel, type Breakdown, type EventRules, type FilterInfo, type HostScope, type PageKind, type PeriodOut,
} from "../report/build.js";
import { num } from "../report/format.js";
import { detectVersion, versionVerdict, type UmamiVersion } from "../client/detect.js";
import { bucketWindows, dayWindows, daysOf, isoRange, localDate, partialDays, startOfDay, type Range, type ResolvedPeriod } from "./period.js";
import { SOURCES_PAGE_NOTE, eqFilter, hostFilter, refusalOf, type Hosts, type Scope } from "./segments.js";

export interface WebsiteContext {
  key: string;
  id: string;
  hostnames: readonly string[];
  timezone: string;
  defaultDays: number;
  staleHours: number;
}

export const periodOut = (p: ResolvedPeriod): PeriodOut => ({
  label: p.label, current: isoRange(p.current), previous: isoRange(p.previous), ...(p.partial ? { partial: true as const } : {}), ...(p.compare ? { compare: p.compare } : {}),
});

/** A request's filter parameters and hostname label: the scope's (segments.ts buildScope) or the hostname filter. */
const filtersOf = (hosts: Hosts, scope: Scope | null): { query: Record<string, string>; hosts: HostScope } =>
  scope ? { query: scope.query, hosts: scope.hostnames } : { query: hostFilter(hosts), hosts: hosts === "all" || !hosts.length ? "all" : hosts };
const label = (hosts: Hosts): HostScope => (hosts === "all" || !hosts.length ? "all" : hosts);
const filterInfo = (scope: Scope): FilterInfo => ({ ...scope.description, query: scope.query, notes: scope.notes });
const withFilter = <T extends object>(result: T, scope: Scope | null): T & { filter?: FilterInfo } => (scope ? { ...result, filter: filterInfo(scope) } : result);

export interface ReadOptions {
  period: ResolvedPeriod;
  hosts: Hosts;
  scope?: Scope | null;
}

export async function readTraffic(client: UmamiClient, o: ReadOptions & { by?: "day" | "week" | "month" | null; tz: string }) {
  const { period, hosts, scope = null, by = null } = o;
  const { query: h, hosts: hl } = filtersOf(hosts, scope);
  const day = by === "day";
  // A week or a month: one /stats per bucket, so its visitors are distinct over the bucket (a sum of days is not).
  const buckets = by === "week" || by === "month" ? bucketWindows(period.current, o.tz, by) : null;
  const [current, previous, pageviews, stats] = await Promise.all([
    client.website("/stats", { ...period.current, ...h }),
    client.website("/stats", { ...period.previous, ...h }),
    day ? dailyPageviews(client, period.current, h, o.tz) : null,
    buckets ? Promise.all(buckets.map(({ startAt, endAt }) => client.website("/stats", { startAt, endAt, ...h }))) : null,
  ]);
  const series = buckets && stats ? { unit: by as "week" | "month", buckets: buckets.map((b, i) => ({ ...b, stats: stats[i] })) } : null;
  return withFilter(buildTraffic({
    period: periodOut(period), hosts: hl, current, previous, pageviews,
    ...(day ? { days: daysOf(period.current, o.tz), partialDays: partialDays(period.current, o.tz) } : {}),
    ...(series ? { buckets: series, partialDays: partialDays(period.current, o.tz) } : {}),
  }), scope);
}

/** The days a bucket key may name: the local days of the window. Anything else means Umami did not answer in days. */
function checkDays(keys: Iterable<unknown>, window: Range, tz: string, what: string): void {
  const days = new Set(daysOf(window, tz));
  for (const k of keys) {
    const d = String(k ?? "").slice(0, 10);
    if (!days.has(d)) throw new HarnessError({ kind: "upstream", code: "UMAMI_CONTRACT", message: `Umami's ${what} answered a bucket "${String(k)}" outside the local days of ${isoRange(window).start} → ${isoRange(window).end}: it did not answer in days` });
  }
}

/** /pageviews per local day, read in windows Umami serves at day granularity, then concatenated. */
async function dailyPageviews(client: UmamiClient, range: Range, h: Record<string, string>, tz: string) {
  const parts = await Promise.all(dayWindows(range, tz).map(async (w) => {
    const r = (await client.website("/pageviews", { ...w, ...h, unit: "day", timezone: tz })) as { pageviews?: { x: unknown }[]; sessions?: { x: unknown }[] } | null;
    checkDays((r?.pageviews ?? []).map((p) => p.x), w, tz, "/pageviews");
    checkDays((r?.sessions ?? []).map((p) => p.x), w, tz, "/pageviews");
    return r;
  }));
  return { pageviews: parts.flatMap((r) => r?.pageviews ?? []), sessions: parts.flatMap((r) => r?.sessions ?? []) };
}

export async function readPages(client: UmamiClient, o: ReadOptions & { kind: PageKind; limit: number }) {
  const { period, hosts, scope = null, kind, limit } = o;
  const { query: h, hosts: hl } = filtersOf(hosts, scope);
  const rows = await client.website("/metrics/expanded", { ...period.current, ...h, type: kind, limit });
  return withFilter(buildPages({ period: periodOut(period), hosts: hl, kind, rows, limit }), scope);
}

export async function readSources(client: UmamiClient, o: ReadOptions & { by?: Breakdown | null; limit: number }) {
  const { period, hosts, scope = null, by = null, limit } = o;
  const { query: h, hosts: hl } = filtersOf(hosts, scope);
  const breakdowns = await Promise.all((by ? [by] : SOURCE_DEFAULT).map(async (key) => {
    const type = BREAKDOWNS[key].type;
    const metrics = (range: Range, limit: number) => client.website("/metrics", { ...range, ...h, type, limit }) as Promise<{ x: unknown }[]>;
    const [current, first] = await Promise.all([metrics(period.current, 500), metrics(period.previous, 500)]);
    // Only a missing comparison needs a larger listing. A full previous page
    // cannot tell us whether a current source is new or was simply ranked lower.
    const missing = (rows: { x: unknown }[]) => {
      const known = new Set(rows.map((r) => r.x));
      return current.slice(0, limit).some((r) => !known.has(r.x));
    };
    const previous = first.length >= 500 && missing(first) ? await metrics(period.previous, 10_000) : first;
    if (previous.length >= 10_000 && missing(previous)) throw partialListing(`previous ${key} rows`, 10_000);
    return buildBreakdown({ by: key, current, previous, limit });
  }));
  const onPage = scope?.query && Object.keys(scope.query).some((k) => /^path\d*$/.test(k));
  return withFilter(buildSources({ period: periodOut(period), hosts: hl, breakdowns }), onPage && scope ? { ...scope, notes: [...scope.notes, SOURCES_PAGE_NOTE] } : scope);
}

/**
 * Every saved segment and cohort of the website (sanitised by the guard). Umami 3.5.1's listing takes no paging
 * (its schema keeps only `type` and `search`, so the first 20 rows always come back): one request per type, and a
 * listing shorter than its `count` fails closed rather than resolving a name against a partial list.
 */
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export async function readSegmentList(client: UmamiClient, o: { search?: string } = {}): Promise<SanitizedSegment[]> {
  const all: SanitizedSegment[] = [];
  for (const type of ["segment", "cohort"]) {
    const r = (await client.website("/segments", { type, ...(o.search ? { search: o.search } : {}) })) as { data?: unknown; count?: unknown } | null;
    if (!Array.isArray(r?.data)) throw new HarnessError({ kind: "upstream", code: "UMAMI_CONTRACT", message: `Umami's ${type} listing is unreadable (no data list)` });
    const unique = [...new Map((r.data as (SanitizedSegment | null)[]).filter((s): s is SanitizedSegment => !!s).map((s) => [s.id, s])).values()];
    if (unique.length < num(r.count)) {
      throw new HarnessError({
        kind: "upstream", code: "UMAMI_PARTIAL_LISTING",
        message: `Umami lists only ${unique.length} of the website's ${num(r.count)} saved ${type}s${o.search ? ` whose name contains "${o.search}"` : ""} (it serves the first 20 and ignores paging): refusing a partial listing`,
        fix: o.search ? `give the segment's full name (--segment "Exact name"), or delete unused ${type}s in the Umami UI` : `select a segment by name (--segment NAME searches by name), or delete unused ${type}s in the Umami UI`,
      });
    }
    // Umami lists them in no defined order: by name, then id, so every answer (and every recording) is stable.
    all.push(...unique.sort((a, b) => cmp(String(a.name), String(b.name)) || cmp(String(a.id), String(b.id))));
  }
  return all;
}

const UUID_REF = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The segments and cohorts a `--segment` reference can name: a name is looked up with Umami's search (name contains,
 * case-insensitive), so a website with more than 20 segments still resolves it; an id needs the whole listing.
 */
export async function readSegmentCandidates(client: UmamiClient, ref: string): Promise<{ segments: SanitizedSegment[]; searched: boolean }> {
  const searched = !UUID_REF.test(ref.trim());
  return { segments: await (searched ? readSegmentList(client, { search: ref.trim() }) : readSegmentList(client)), searched };
}

export async function readSegments(client: UmamiClient, profile: Profile) {
  return buildSegments({ segments: await readSegmentList(client), refusalOf: (s) => refusalOf(s, profile.segmentFields) });
}

/** A larger single query avoids unstable pagination when several names have the same count. */
async function eventCounts(client: UmamiClient, range: Range, hosts: Hosts, page: string | null = null, scope: Scope | null = null) {
  const query = { ...range, ...filtersOf(hosts, scope).query, ...(page ? { path: eqFilter(page) } : {}), type: "event" };
  for (const limit of [500, 10_000]) {
    const rows = await client.website("/metrics", { ...query, limit }) as { x: string; y: number }[];
    if (rows.length < limit) return rows;
  }
  throw partialListing("event names", 10_000);
}

const partialListing = (what: string, limit: number) => new HarnessError({
  kind: "upstream", code: "UMAMI_PARTIAL_LISTING",
  message: `Umami returned the limit of ${limit} ${what}. Missing rows cannot be counted as zero`,
  fix: "narrow the period with --days or --from and --to, or choose a narrower filter where available",
});

export async function readEvents(client: UmamiClient, o: ReadOptions & { catalogue: readonly string[] | null; catalogueKind: string; rules: EventRules; page?: string | null }) {
  const { period, hosts, page = null, scope = null } = o;
  const [current, previous] = await Promise.all([eventCounts(client, period.current, hosts, page, scope), eventCounts(client, period.previous, hosts, page, scope)]);
  const result = buildEvents({ period: periodOut(period), hosts: filtersOf(hosts, scope).hosts, current, previous, catalogue: o.catalogue, catalogueKind: o.catalogueKind, rules: o.rules });
  return withFilter(page ? { ...result, page } : result, scope);
}

/** Occurrences per event per local day (Umami's /events/series, custom events only), optionally on one page. */
export async function readEventSeries(client: UmamiClient, o: ReadOptions & { tz: string; page?: string | null; unit?: "day" | "week" | "month" }) {
  const { period, hosts, tz, page = null, scope = null, unit = "day" } = o;
  const f = filtersOf(hosts, scope);
  const parts = await Promise.all(dayWindows(period.current, tz).map(async (w) => {
    const r = await client.website("/events/series", { ...w, ...f.query, ...(page ? { path: eqFilter(page) } : {}), unit: "day", timezone: tz });
    const list = (Array.isArray(r) ? r : []) as { t?: unknown }[];
    checkDays(list.map((x) => x.t), w, tz, "/events/series");
    return list;
  }));
  const rows = parts.flat();
  const partialBuckets = unit === "day" ? [] : bucketWindows(period.current, tz, unit).filter((b) => b.partial).map((b) => b.date);
  return withFilter(buildEventSeries({ period: periodOut(period), hosts: f.hosts, rows, days: daysOf(period.current, tz), partialDays: partialDays(period.current, tz), partialBuckets, tz, page, unit }), scope);
}

/** The top pages by visitors (/metrics type=path counts distinct visitors), then the custom events recorded on each. */
export async function readEventsByPage(client: UmamiClient, o: ReadOptions & { limit: number }) {
  const { period, hosts, limit } = o;
  const top = (await client.website("/metrics", { ...period.current, ...hostFilter(hosts), type: "path", limit })) as { x?: unknown; y?: unknown }[] | null;
  // In parallel: the client's limiter bounds the requests in flight. A withheld path is never sent back as a filter.
  const pages = await Promise.all((Array.isArray(top) ? top : []).slice(0, limit).map(async (r) => ({
    path: String(r.x), visitors: r.y, events: String(r.x) === WITHHELD ? [] : await eventCounts(client, period.current, hosts, String(r.x)),
  })));
  return buildEventsByPage({ period: periodOut(period), hosts: label(hosts), pages });
}

/** One event's property names: /event-data/events is read WITHOUT `event` (with it, Umami answers values) and narrowed here. */
export async function readEventProperties(client: UmamiClient, o: ReadOptions & { event: string }) {
  const { period, hosts, event } = o;
  // The occurrence counts first, so "no data" can never be read as "did not fire".
  const [properties, current, previous] = await Promise.all([
    readEventPropertyNames(client, period.current, { hosts }),
    eventCounts(client, period.current, hosts),
    eventCounts(client, period.previous, hosts),
  ]);
  if (properties.capped.length) throw partialListing("event properties", EVENT_DATA_ROW_CAP);
  return buildEventProperties({ period: periodOut(period), hosts: label(hosts), event, rows: properties.rows, occurrences: { current: occurrencesOf(current, event), previous: occurrencesOf(previous, event) } });
}

/** One event's count in a /metrics?type=event answer: 0 when absent from a complete list. */
function occurrencesOf(rows: unknown, event: string): number | null {
  const list = (Array.isArray(rows) ? rows : []) as { x?: unknown; y?: unknown }[];
  const hit = list.find((r) => r.x === event);
  if (hit) return Number(hit.y) || 0;
  return 0;
}

/**
 * One event's properties with the aggregated values of the allow-listed ones (/event-data/values, one request per
 * property). A property off the project's list, or whose name reads as an identifier or acquisition, is reported
 * with its count only: its values are never requested.
 */
export async function readEventValues(client: UmamiClient, o: ReadOptions & { event: string; valueProperties: readonly string[]; names: NameFamilies }) {
  const { period, hosts, event } = o;
  const names = await readEventProperties(client, o);
  const properties = await Promise.all(names.properties.map(async (p) => {
    if (o.names.isIdentifierLike(p.name) || o.names.isAcquisitionLike(p.name)) return { ...p, withheld: "the name reads as an identifier or as acquisition" };
    if (!o.valueProperties.includes(p.name)) return { ...p, withheld: "not on the project's list (events.valueProperties in umami-harness.config.json)" };
    return { ...p, values: await client.website("/event-data/values", { ...period.current, ...hostFilter(hosts), eventName: event, propertyName: p.name }) };
  }));
  return buildEventValues({ period: periodOut(period), hosts: label(hosts), event, properties, occurrences: names.occurrences });
}

export async function readFunnel(client: UmamiClient, o: ReadOptions & { funnel: AggregateFunnel }) {
  const { period, hosts, funnel, scope = null } = o;
  const f = filtersOf(hosts, scope);
  const side = async (range: Range) => {
    const [stats, events] = await Promise.all([client.website("/stats", { ...range, ...f.query, path: eqFilter(funnel.pages) }), eventCounts(client, range, hosts, null, scope)]);
    const rows = (Array.isArray(events) ? events : []) as { x?: unknown; y?: unknown }[];
    return { pageVisitors: num((stats as { visitors?: unknown } | null)?.visitors), events: new Map(rows.map((r) => [String(r.x), num(r.y)])) };
  };
  const [current, previous] = await Promise.all([side(period.current), side(period.previous)]);
  return withFilter(buildFunnel({ period: periodOut(period), hosts: f.hosts, current, previous, funnel }), scope);
}

/** "path:/x" | "event:name" → Umami's funnel step. */
export const funnelStep = (s: string): { type: string; value: string } => {
  const [type = "", ...rest] = s.split(":");
  return { type, value: rest.join(":") };
};

export async function readOrderedFunnel(client: UmamiClient, o: ReadOptions & { steps: readonly string[]; windowMinutes: number; name?: string | null }) {
  const { period, hosts, steps, windowMinutes, scope = null } = o;
  const f = filtersOf(hosts, scope);
  const rows = await client.website("/funnels/stats", { ...period.current, ...f.query, steps: JSON.stringify(steps.map(funnelStep)), window: windowMinutes });
  if (!Array.isArray(rows) || rows.length !== steps.length) {
    throw new HarnessError({ kind: "upstream", code: "UMAMI_CONTRACT", message: "Umami did not return one count per funnel step", fix: "check the steps and Umami version with umami-harness doctor" });
  }
  return withFilter(buildOrderedFunnel({ period: periodOut(period), hosts: f.hosts, name: o.name ?? null, steps: [...steps], windowMinutes, rows }), scope);
}

export async function readGoal(client: UmamiClient, o: ReadOptions & { goal: { type: "path" | "event"; value: string } }) {
  const { period, hosts, goal, scope = null } = o;
  const f = filtersOf(hosts, scope);
  const ask = (range: Range) => client.website("/goals/stats", { ...range, ...f.query, type: goal.type, value: goal.value });
  const [current, previous] = await Promise.all([ask(period.current), ask(period.previous)]);
  return withFilter(buildGoal({ period: periodOut(period), hosts: f.hosts, goal, current, previous }), scope);
}

export async function readJourneys(client: UmamiClient, o: ReadOptions & { steps: number; startStep?: string | null; endStep?: string | null }) {
  const { period, hosts, steps, startStep = null, endStep = null, scope = null } = o;
  const f = filtersOf(hosts, scope);
  const answer = (await client.website("/journeys", { ...period.current, ...f.query, steps, ...(startStep ? { startStep } : {}), ...(endStep ? { endStep } : {}) })) as SanitizedJourneys;
  return withFilter(buildJourneys({ period: periodOut(period), hosts: f.hosts, steps, startStep, endStep, answer }), scope);
}

export async function readRealtime(client: UmamiClient, o: { hosts: Hosts; tz: string }) {
  const [active, realtime] = await Promise.all([client.website("/active"), client.get(`/api/realtime/${client.websiteId}`, { timezone: o.tz, ...hostFilter(o.hosts) })]);
  return buildRealtime({ hosts: label(o.hosts), active, realtime });
}

export async function readStatus(client: UmamiClient, o: { now: number; credentialKind: string; website: WebsiteContext; configuredIds: readonly string[]; fixHints?: { tracker?: string } }) {
  const { now, website } = o;
  let heartbeat = false;
  try {
    await client.heartbeat();
    heartbeat = true;
  } catch {
    // reported below; the authenticated calls say why
  }
  const me = await client.get("/api/me"); // a refused credential stops here (an auth error)
  const websites = await client.get("/api/websites", { includeTeams: 1, pageSize: 100 });
  let version: UmamiVersion | null = null;
  try {
    version = await detectVersion(client, { now: () => now });
  } catch {
    version = { value: "unknown", source: "unknown" };
  }
  let daterange: unknown = null;
  let last24h: unknown = null;
  let freshness: unknown = null;
  const productionStats = (hours: number) => website.hostnames.length
    ? client.website("/stats", { startAt: now - hours * 3_600_000, endAt: now, ...hostFilter(website.hostnames) })
    : null;
  let websiteError: { status: number | null; message: string } | null = null;
  try {
    [daterange, last24h, freshness] = await Promise.all([
      client.website("/daterange"),
      productionStats(24),
      website.staleHours === 24 ? null : productionStats(website.staleHours),
    ]);
  } catch (e) {
    // /api/me worked, so a 401/403/404 here means this user may not read the website: a finding, not a crash.
    if (!(e instanceof HarnessError) || e.code !== "WEBSITE_NOT_READABLE") throw e;
    websiteError = { status: e.status ?? null, message: e.message };
  }
  return buildStatus({
    baseUrl: client.baseUrl, flavor: client.flavor, websiteKey: website.key, websiteId: client.websiteId, configuredIds: o.configuredIds, hostnames: website.hostnames,
    staleHours: website.staleHours, heartbeat, me, websites, daterange, last24h, freshness, now, credentialKind: o.credentialKind, websiteError, version, versionVerdict: versionVerdict(version),
    ...(o.fixHints ? { fixHints: o.fixHints } : {}),
  });
}

/**
 * The window the privacy checks read. Default (no explicit period): the website's WHOLE data range, from the local
 * day of its first event (/daterange) to now, because identities stored long ago matter as much as fresh ones. An
 * explicit period narrows it, and the output says so.
 */
export async function privacyWindow(client: UmamiClient, o: { period: ResolvedPeriod | null; now: number; tz: string; defaultDays: number }) {
  const { period, now, tz, defaultDays } = o;
  if (period) return { scope: "explicit" as const, label: `${period.label} (narrowed by the period; the default is the whole data range)`, range: period.current };
  const daterange = (await client.website("/daterange")) as { startDate?: string } | null;
  const first = daterange?.startDate ? Date.parse(daterange.startDate) : NaN;
  const lastDays = { startAt: now - defaultDays * 86_400_000, endAt: now };
  if (!Number.isFinite(first)) return { scope: "whole_range" as const, label: `whole data range: the website has no data (checked the last ${defaultDays} days)`, range: lastDays };
  const from = localDate(first, tz);
  if (startOfDay(from, tz) > now) {
    // A first event after now (a clock gone wrong) would invert the window and read clean on an empty answer.
    return {
      scope: "whole_range" as const, label: `last ${defaultDays} days only: Umami's first event is in the future (${daterange?.startDate})`, range: lastDays,
      incomplete: `the whole data range could not be established (Umami's /daterange puts the first event at ${daterange?.startDate}, after now), so only the last ${defaultDays} days were checked`,
    };
  }
  return { scope: "whole_range" as const, label: `whole data range, from ${from} (the first event, ${tz}) to now`, range: { startAt: startOfDay(from, tz), endAt: now } };
}

/** Umami's /event-data/events answers at most this many (event, property, type) rows (`limit 500`, 3.4.x and 3.5.x). */
export const EVENT_DATA_ROW_CAP = 500;
/** The narrowest time slice the privacy check splits a capped answer into, and the most requests it spends doing so. */
export const EVENT_DATA_MIN_SLICE_MS = 3_600_000;
export const EVENT_DATA_MAX_REQUESTS = 64;

type EventDataRow = { eventName?: unknown; propertyName?: unknown; dataType?: unknown; total?: unknown };

/**
 * Every event property NAME stored in `range`, past Umami's 500-row cap. The cap cuts the answer (ordered by event
 * name, then property name), so an answer AT the cap is split in two halves of time and each half read again, down
 * to one-hour slices, within EVENT_DATA_MAX_REQUESTS. Never by event: with an `event` parameter Umami answers
 * property VALUES (refused by the guard). A slice still at the cap, or left unread when the budget ran out, is
 * returned in `capped`.
 */
export async function readEventPropertyNames(client: UmamiClient, range: Range, { cap = EVENT_DATA_ROW_CAP, minSliceMs = EVENT_DATA_MIN_SLICE_MS, maxRequests = EVENT_DATA_MAX_REQUESTS, hosts = "all" as Hosts } = {}) {
  const merged = new Map<string, EventDataRow>();
  const capped: Range[] = [];
  let requests = 0;
  // A row on the parent already counts the whole interval. Only add newly discovered
  // keys from its children, summing the same key across disjoint sibling intervals.
  const keyOf = (r: EventDataRow) => JSON.stringify([r.eventName, r.propertyName, r.dataType]);
  const keep = (rows: EventDataRow[], covered: Set<string>) => {
    for (const r of rows) {
      const k = keyOf(r);
      if (covered.has(k)) continue;
      const had = merged.get(k);
      merged.set(k, had ? { ...had, total: num(had.total) + num(r.total) } : r);
    }
  };
  const read = async ({ startAt, endAt }: Range, covered = new Set<string>()): Promise<void> => {
    if (requests >= maxRequests) {
      capped.push({ startAt, endAt }); // out of budget: only its parent's cut answer covers it
      return;
    }
    requests++;
    const answer = await client.website("/event-data/events", { startAt, endAt, ...hostFilter(hosts) });
    const rows = (Array.isArray(answer) ? answer : []) as EventDataRow[];
    keep(rows, covered);
    if (rows.length < cap) return;
    if (endAt - startAt <= minSliceMs) {
      capped.push({ startAt, endAt });
      return;
    }
    const mid = Math.floor((startAt + endAt) / 2); // Umami's range is inclusive at both ends: no instant read twice
    const known = new Set([...covered, ...rows.map(keyOf)]);
    await read({ startAt, endAt: mid }, known);
    await read({ startAt: mid + 1, endAt }, known);
  };
  await read(range);
  return { rows: [...merged.values()], capped, requests };
}

export async function readPrivacy(client: UmamiClient, o: { period: ResolvedPeriod | null; now: number; website: WebsiteContext; names: NameFamilies; fixHint?: string; trackerHint?: string }) {
  const window = await privacyWindow(client, { period: o.period, now: o.now, tz: o.website.timezone, defaultDays: o.website.defaultDays });
  const range = window.range;
  const [identified, sessionProperties, eventData, recorder, hostnames] = await Promise.all([
    client.countIdentifiedSessions(range),
    client.website("/session-data/properties", { ...range }),
    readEventPropertyNames(client, range),
    client.website("/recorder"),
    client.website("/metrics", { ...range, type: "hostname", limit: 500 }),
  ]);
  const slices = eventData.capped.slice(0, 5).map((s) => `${new Date(s.startAt).toISOString()} → ${new Date(s.endAt).toISOString()}`).join(", ");
  const incomplete = [
    ...("incomplete" in window && window.incomplete ? [window.incomplete] : []),
    ...(identified.capped ? [`the identified-user count reached the ${identified.count} row limit`] : []),
    ...(Array.isArray(sessionProperties) && sessionProperties.length >= 500 ? ["Umami returned the limit of 500 session properties. Other names may be missing"] : []),
    ...(Array.isArray(hostnames) && hostnames.length >= 500 ? ["Umami returned the limit of 500 hostnames. Other hosts may be missing"] : []),
    ...(eventData.capped.length
      ? [`Umami answers at most ${EVENT_DATA_ROW_CAP} event property rows (ordered by event name, then property name), and ${eventData.capped.length} time slice(s) could not be read under that cap (still cut at one hour, or past ${EVENT_DATA_MAX_REQUESTS} requests: ${slices}${eventData.capped.length > 5 ? ", …" : ""}): event properties past the ${EVENT_DATA_ROW_CAP}th row there, typically of events late in the alphabet, were NOT checked`]
      : []),
  ];
  return buildPrivacy({
    period: { scope: window.scope, label: window.label, current: isoRange(range) },
    identified, sessionProperties, eventProperties: eventData.rows, recorder, hostnames, productionHostnames: o.website.hostnames, incomplete,
    isIdentifierLike: o.names.isIdentifierLike, isAcquisitionLike: o.names.isAcquisitionLike, ...(o.fixHint ? { fixHint: o.fixHint } : {}), ...(o.trackerHint ? { trackerHint: o.trackerHint } : {}),
  });
}

/** Conversions (one path or one event) credited to acquisition channels: Umami's attribution report (attribution profile). */
export async function readAttribution(client: UmamiClient, o: ReadOptions & { conversion: { type: "path" | "event"; value: string }; model: "first-click" | "last-click" }) {
  const { period, hosts, conversion, model } = o;
  const answer = (await client.website("/attribution", { ...period.current, ...hostFilter(hosts), model, type: conversion.type, step: conversion.value })) as SanitizedAttribution;
  return buildAttribution({ period: periodOut(period), hosts: label(hosts), conversion, model, answer });
}
