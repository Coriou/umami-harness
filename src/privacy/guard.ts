/**
 * The structural privacy guard: what the Umami client may ask, and what it may keep of the answer.
 *
 * Umami's API can hand out per-visitor rows (sessions, their activity and properties, raw events, event-data
 * values, identified-user ids, replays, heatmaps) and conversion-to-channel attribution. Reading those from a tool
 * turns anonymous audience measurement into tracking, so the client never asks: every request goes through
 * `checkRequest` (called by the ONE request function, client/http.ts), and every answer through
 * `sanitizeResponse` before anything else sees it. Pure functions, no I/O.
 */

import { nameFamilies, type NameFamilies } from "./names.js";
import { WITHHELD, looksPersonal, nameLooksPersonal } from "./personal.js";
import { JOURNEY_MIN_VISITS, MIN_COUNT, STRICT, type Endpoint, type Profile } from "./profiles.js";
import { RULES, baseOf, isAnsweredStep, type GuardContext, type GuardRequest, type GuardRule } from "./rules.js";

const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const compiled = new WeakMap<Endpoint, RegExp>();
const regexOf = (e: Endpoint): RegExp => {
  let re = compiled.get(e);
  if (!re) {
    re = new RegExp(`^${e.path.replace(":id", `(${UUID})`)}$`);
    compiled.set(e, re);
  }
  return re;
};

/** The allow-list entry for (method, path) and the website id the path names. */
export function matchEndpoint(profile: Profile, method: string, path: string): { endpoint: Endpoint | null; pathWebsiteId: string | null } {
  for (const e of profile.endpoints) {
    if (e.method !== method) continue;
    const m = regexOf(e).exec(path);
    if (m) return { endpoint: e, pathWebsiteId: m[1] ?? null };
  }
  return { endpoint: null, pathWebsiteId: null };
}

export interface CheckContext {
  websiteId: string;
  profile?: Profile;
  valueProperties?: readonly string[];
  names?: NameFamilies;
  countIdentified?: boolean;
}

const DEFAULT_NAMES = nameFamilies();

/** The request as the rules see it. */
export function guardRequest(method: string, path: string, query: Record<string, unknown> = {}, profile: Profile = STRICT): GuardRequest {
  const m = String(method).toUpperCase();
  const p = String(path);
  const q = Object.fromEntries(Object.entries(query ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  return Object.freeze({ method: m, path: p, query: Object.freeze(q), ...matchEndpoint(profile, m, p), bases: new Set(Object.keys(q).map(baseOf)) });
}

/** A checkRequest running `rules` (the mutation test builds one per removed rule). */
export function makeCheckRequest(rules: readonly GuardRule[]) {
  return function check(method: string, path: string, query: Record<string, unknown> = {}, c: CheckContext): { auth: boolean } {
    const profile = c.profile ?? STRICT;
    const ctx: GuardContext = {
      websiteId: c.websiteId,
      profile,
      valueProperties: c.valueProperties ?? [],
      names: c.names ?? DEFAULT_NAMES,
      countIdentified: c.countIdentified ?? false,
    };
    const req = guardRequest(method, path, query, profile);
    for (const rule of rules) if (rule.profiles.includes(profile.name)) rule.check(req, ctx);
    return { auth: req.endpoint?.auth !== false };
  };
}

/**
 * Throws a HarnessError (kind privacy_guard, with the rule id) unless the request is allowed under the active
 * profile. Returns whether the endpoint needs the credential.
 */
export const checkRequest = makeCheckRequest(RULES);

/* ------------------------------------------------------------------ answers */

const scalar = (v: unknown) => v === null || typeof v !== "object";
const pick = (o: unknown, keys: readonly string[]): Record<string, unknown> =>
  o && typeof o === "object" ? Object.fromEntries(keys.filter((k) => Object.hasOwn(o, k) && scalar((o as Record<string, unknown>)[k])).map((k) => [k, (o as Record<string, unknown>)[k]])) : {};
const asList = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object";

export interface Journey {
  items: (string | null)[];
  count: number;
}
export interface SanitizedJourneys {
  journeys: Journey[];
  /** visits: the withheld journeys' visits, null when under the minimum (a sum over one rare journey is its count). */
  withheld: { journeys: number; visits: number | null };
  minVisits: number;
}

/** A journey step: a path is a visitor's value (full rule), an event name is the site's (name rule: an e-mail address or a phone number). */
const stepLooksPersonal = (v: string): boolean => ((v.startsWith("/") || v.startsWith("*/")) ? looksPersonal(v) : nameLooksPersonal(v));

/** The /metrics types whose values the site chose (event names, hostnames): withheld only when they hold an e-mail address or a phone number. */
const NAME_TYPES: ReadonlySet<unknown> = new Set(["event", "hostname"]);

/**
 * The journeys an answer keeps: those followed by at least `min` visits, each step a path or an event name
 * (anything else becomes WITHHELD). The rest is summed, never shown.
 */
export function sanitizeJourneys(body: unknown, min: number = JOURNEY_MIN_VISITS): SanitizedJourneys {
  const rows = asList(body).filter(isObj);
  const steps = (r: Record<string, unknown>) =>
    Object.keys(r).filter((k) => /^e\d+$/.test(k)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).map((k) => r[k]);
  const items = (r: Record<string, unknown>) =>
    (Array.isArray(r.items) ? (r.items as unknown[]) : steps(r)).map((v) => (v === null || v === undefined ? null : isAnsweredStep(String(v)) && !stepLooksPersonal(String(v)) ? String(v) : WITHHELD));
  const kept: Journey[] = [];
  const withheld = { journeys: 0, visits: 0 };
  for (const r of rows) {
    const count = Number(r.count) || 0;
    if (count >= min) kept.push({ items: items(r), count });
    else {
      withheld.journeys += 1;
      withheld.visits += count;
    }
  }
  return { journeys: kept, withheld: { journeys: withheld.journeys, visits: withheld.visits > 0 && withheld.visits < min ? null : withheld.visits }, minVisits: min };
}

export interface SegmentFilter {
  name: string;
  operator: string;
  value: string;
}
export interface SanitizedSegment {
  id?: unknown;
  name?: unknown;
  type?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  parameters: {
    filters: SegmentFilter[];
    sessionPropertyFilters: { propertyName: string; operator: string; value: string }[];
    match?: string;
    dateRange?: string;
    action?: { type: string; value: string };
  };
}

/**
 * One saved segment or cohort, as the client keeps it: id, name, type, dates and DEFINITION. A filter's value is
 * kept only for the fields the harness may apply (segmentFields); any other (a distinctId, a city…) becomes
 * WITHHELD. Session-property filters keep their property name and operator, never the value. The owner's user id
 * and the website id are dropped.
 */
export function sanitizeSegment(s: unknown, segmentFields: readonly string[] = STRICT.segmentFields): SanitizedSegment | null {
  if (!isObj(s)) return null;
  const p = isObj(s.parameters) ? s.parameters : {};
  const list = (x: unknown) => asList(x).filter(isObj);
  const action = isObj(p.action) ? p.action : null;
  return {
    ...withholdNames(pick(s, ["id", "name", "type", "createdAt", "updatedAt"]), ["name"]),
    parameters: {
      filters: list(p.filters).map((f) => ({ name: String(f.name), operator: String(f.operator), value: segmentFields.includes(String(f.name)) && !(NAME_TYPES.has(String(f.name)) ? nameLooksPersonal(f.value) : looksPersonal(f.value, String(f.name))) ? String(f.value) : WITHHELD })),
      sessionPropertyFilters: list(p.sessionPropertyFilters).map((f) => ({ propertyName: nameLooksPersonal(f.propertyName) ? WITHHELD : String(f.propertyName), operator: String(f.operator), value: WITHHELD })),
      ...(p.match ? { match: String(p.match) } : {}),
      ...(p.dateRange ? { dateRange: String(p.dateRange) } : {}),
      ...(action ? { action: { type: String(action.type), value: action.type === "path" && !looksPersonal(action.value) ? String(action.value) : action.type === "event" && !nameLooksPersonal(action.value) ? String(action.value) : WITHHELD } } : {}),
    },
  };
}

export interface SanitizeOptions {
  /** The request's query (for /metrics?type=distinctId, which is reduced to a count). */
  query?: Record<string, unknown>;
  /** The journey minimum in force (max of the package floor and the project's journeyMinVisits). */
  journeyMinVisits?: number;
  segmentFields?: readonly string[];
  /** The attribution profile's small-count floor (max of the package floor and the project's privacy.minCount). */
  minCount?: number;
}

/** The dimensions of Umami's attribution answer the client keeps. */
export const ATTRIBUTION_DIMENSIONS = Object.freeze(["referrer", "paidAds", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]);

export interface AttributionRow {
  name: string;
  /** null: the merged row's sum is itself under the floor (a small count), withheld like the total. */
  value: number | null;
}
export interface SanitizedAttribution {
  dimensions: Record<string, AttributionRow[]>;
  total: { pageviews: number | null; visitors: number | null; visits: number | null };
  minCount: number;
}

/** The label of the row that sums the rows under the floor. */
export const fewerThan = (min: number): string => `(fewer than ${min} each)`;
/** The label of that row when the smallest row at or over the floor was merged into it (complementary suppression). */
export const withNextSmallest = (min: number): string => `(fewer than ${min} each, with the next smallest)`;

/**
 * The attribution answer as the client keeps it: per dimension, rows of { name, value } (value: converting
 * sessions); a personal-looking name is withheld; every row under `min` is merged into one row whose name says so,
 * its sum null when under `min`. A total under `min` is withheld (null) like any small count.
 */
export function sanitizeAttribution(body: unknown, min: number = MIN_COUNT): SanitizedAttribution {
  const b = isObj(body) ? body : {};
  const dimensions: Record<string, AttributionRow[]> = {};
  let hideTotals = false;
  for (const d of ATTRIBUTION_DIMENSIONS) {
    const rows = asList(b[d]).filter(isObj).map((r) => ({ name: looksPersonal(r.name, d) ? WITHHELD : String(r.name ?? ""), value: Number(r.value) || 0 }));
    const kept = rows.filter((r) => r.value >= min);
    const small = rows.filter((r) => r.value < min && r.value > 0);
    const merged = new Map<string, number>();
    for (const r of kept) merged.set(r.name, (merged.get(r.name) ?? 0) + r.value);
    const out: AttributionRow[] = [...merged].map(([name, value]) => ({ name, value })).sort((x, y) => y.value - x.value);
    // The merged row's sum is a count too: under the floor it is withheld. Then the total minus the rows shown would
    // give it back (8 conversions, alpha 6: beta is 2), so the smallest row shown joins it (complementary suppression):
    // what the total leaves over is a sum of two or more rows, one of them at least the floor. With no row to join,
    // the totals are withheld instead.
    const sum = small.reduce((a, r) => a + r.value, 0);
    if (small.length && sum >= min) out.push({ name: fewerThan(min), value: sum });
    else if (small.length && out.length) {
      const next = out.pop() as AttributionRow;
      out.push({ name: withNextSmallest(min), value: sum + (next.value ?? 0) });
    } else if (small.length) {
      out.push({ name: fewerThan(min), value: null });
      hideTotals = true;
    }
    dimensions[d] = out;
  }
  const t = isObj(b.total) ? b.total : {};
  // A total under the floor is a small count too (14 conversions in all says as much as one row of 14).
  const floor = (v: unknown): number | null => {
    const n = Number(v) || 0;
    return (hideTotals && n > 0) || (n > 0 && n < min) ? null : n;
  };
  return { dimensions, total: { pageviews: floor(t.pageviews), visitors: floor(t.visitors), visits: floor(t.visits) }, minCount: min };
}

/** An object of { key: count } with personal-looking keys merged into one WITHHELD key (realtime's urls, referrers and countries). */
function withholdKeys(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (!Number.isSafeInteger(v)) continue;
    if (!looksPersonal(k)) out[k] = v;
    else out[WITHHELD] = (Number(out[WITHHELD]) || 0) + (Number(v) || 0);
  }
  return out;
}

/** A row with the named fields (the site's naming: event, property names) withheld when they hold an e-mail address or a phone number. */
function withholdNames(r: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out = { ...r };
  for (const k of keys) if (Object.hasOwn(out, k) && nameLooksPersonal(out[k])) out[k] = WITHHELD;
  return out;
}

/** The version string the telemetry script embeds (`…?v=3.5.1…`), or null. */
export const telemetryVersion = (text: unknown): string | null => /[?&]v=(\d+\.\d+\.\d+)/.exec(String(text ?? ""))?.[1] ?? null;

/**
 * What the client keeps of an answer. Withholds personal-looking dimension values (metrics rows, realtime URLs and
 * referrers, segment filter values). Drops, before any caller sees them: realtime's per-visitor `events[]`,
 * /api/me's echoed bearer token (and authKey / shareToken), website rows' share ids, segment owner ids, any value
 * in event-data name answers, personal-looking values, rare journeys; reduces identified-user ids to a count.
 */
export function sanitizeResponse(path: string, body: unknown, o: SanitizeOptions = {}): unknown {
  if (path === "/api/scripts/telemetry") return { version: telemetryVersion(body) };
  if (path === "/api/config") return { present: true };
  if (path === "/api/heartbeat") return pick(body, ["ok"]);
  const points = (v: unknown) => asList(v).map((r) => pick(r, ["x", "y"]));
  if (/^\/api\/realtime\//.test(path)) {
    const b = isObj(body) ? body : {};
    const series = isObj(b.series) ? b.series : {};
    return {
      ...pick(b, ["timestamp"]),
      totals: pick(b.totals, ["views", "visitors", "events", "countries"]),
      series: { views: points(series.views), visitors: points(series.visitors) },
      urls: withholdKeys(isObj(b.urls) ? b.urls : {}),
      referrers: withholdKeys(isObj(b.referrers) ? b.referrers : {}),
      countries: withholdKeys(isObj(b.countries) ? b.countries : {}),
    };
  }
  if (path === "/api/me") {
    const b = isObj(body) ? body : {};
    return { user: pick(b.user, ["id", "username", "role", "isAdmin"]), authType: b.authType ?? null };
  }
  if (path === "/api/websites") {
    const b = isObj(body) ? body : {};
    const data = b.data ?? [];
    // A `data` that is not a list stays null (status reports the listing unreadable), never a TypeError here.
    return { data: Array.isArray(data) ? data.map((w) => (isObj(w) ? pick(w, ["id", "name", "domain", "teamId", "createdAt"]) : null)) : null, count: b.count ?? null };
  }
  if (/^\/api\/websites\/[^/]+\/segments$/.test(path)) {
    const b = isObj(body) ? body : {};
    return { data: Array.isArray(b.data) ? b.data.map((s) => sanitizeSegment(s, o.segmentFields)) : null, count: b.count ?? null, page: b.page ?? null, pageSize: b.pageSize ?? null };
  }
  if (/\/metrics$/.test(path) && o.query?.type === "distinctId") return { count: asList(body).length };
  // A dimension value a visitor sent (a path, a title, a referrer) that looks personal (an e-mail, a phone number, a
  // token in a URL) is withheld; its counts stay. Event names and hostnames are the site's own: the name rule (e-mail or phone) only.
  const type = typeof o.query?.type === "string" ? o.query.type : undefined;
  const personal = NAME_TYPES.has(type) ? nameLooksPersonal : (v: unknown) => looksPersonal(v, type);
  if (/\/metrics$/.test(path)) return points(body).map((r) => personal(r.x) ? { ...r, x: WITHHELD } : r);
  if (/\/metrics\/expanded$/.test(path)) return asList(body).map((r) => {
    const row = pick(r, ["name", "visits", "visitors", "pageviews"]);
    return personal(row.name) ? { ...row, name: WITHHELD } : row;
  });
  if (/\/event-data\/values$/.test(path)) {
    return asList(body).map((r) => {
      const row = pick(r, ["value", "total"]);
      const property = typeof o.query?.propertyName === "string" ? o.query.propertyName : undefined;
      return { value: looksPersonal(row.value, property) ? WITHHELD : (row.value ?? null), total: row.total ?? 0 };
    });
  }
  // Event and property names are the site's naming: withheld only when they hold an e-mail address or a phone number.
  if (/\/event-data\/events$/.test(path)) return asList(body).map((r) => withholdNames(pick(r, ["eventName", "propertyName", "dataType", "total"]), ["eventName", "propertyName"]));
  if (/\/events\/series$/.test(path)) return asList(body).map((r) => withholdNames(pick(r, ["x", "y", "t"]), ["x"]));
  if (/\/goals\/stats$/.test(path)) return pick(body, ["num", "total"]);
  if (/^\/api\/websites\/[^/]+\/attribution$/.test(path)) return sanitizeAttribution(body, Math.max(MIN_COUNT, o.minCount ?? MIN_COUNT));
  if (/\/funnels\/stats$/.test(path)) return asList(body).map((r) => pick(r, ["type", "value", "visitors", "previous", "dropped", "dropoff", "remaining"]));
  if (/\/journeys$/.test(path)) return sanitizeJourneys(body, Math.max(JOURNEY_MIN_VISITS, o.journeyMinVisits ?? JOURNEY_MIN_VISITS));
  if (/\/session-data\/properties$/.test(path)) return asList(body).map((r) => withholdNames(pick(r, ["propertyName", "total"]), ["propertyName"]));
  if (path === "/api/auth/login") {
    const b = isObj(body) ? body : {};
    return b.requiresTwoFactor ? { requiresTwoFactor: true } : { token: b.token, user: pick(b.user, ["username", "role"]) };
  }
  if (/^\/api\/websites\/[^/]+\/stats$/.test(path)) return pick(body, ["pageviews", "visitors", "visits", "bounces", "totaltime"]);
  if (/\/pageviews$/.test(path) && isObj(body)) return { pageviews: points(body.pageviews), sessions: points(body.sessions) };
  if (/\/daterange$/.test(path)) return pick(body, ["startDate", "endDate"]);
  if (/\/recorder$/.test(path)) return pick(body, ["enabled", "replayEnabled", "heatmapEnabled"]);
  if (/\/active$/.test(path)) return pick(body, ["visitors"]);
  return null;
}

export { RULES };
