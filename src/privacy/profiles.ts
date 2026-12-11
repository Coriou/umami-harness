/**
 * The privacy profiles: what the client may ask Umami. These tables live in the package; a project config can
 * select a profile and narrow it, never add an endpoint, a parameter, a metric type or a segment field.
 *
 * `strict` is the default: anonymous aggregates only. No sessions, no visitor or user ids, no raw event rows, no
 * events joined to how visitors arrived (UTM, referrer, channel), no replays, no heatmaps, no writes.
 * Every other profile is built from `strict` plus explicit deltas, so a diff of the two is the whole unlock.
 */

export type ProfileName = "strict" | "attribution";
export const PROFILE_NAMES: readonly ProfileName[] = Object.freeze(["strict", "attribution"]);

export interface Endpoint {
  readonly method: "GET" | "POST";
  /** `:id` is the selected website's id. */
  readonly path: string;
  /** The ONLY query parameters it may carry. */
  readonly params: readonly string[];
  /** Whether the credential is sent (false: public endpoints). */
  readonly auth: boolean;
  /** A traffic endpoint whose answer names no event: acquisition filters are allowed there (never with events). */
  readonly acquisition: boolean;
}

export interface RefusedSurface {
  readonly pattern: RegExp;
  readonly reason: string;
}

export interface Profile {
  readonly name: ProfileName;
  readonly endpoints: readonly Endpoint[];
  readonly metricTypes: readonly string[];
  readonly acquisitionKeys: readonly string[];
  readonly filterNames: readonly string[];
  readonly segmentFields: readonly string[];
  readonly refused: readonly RefusedSurface[];
  /**
   * Endpoints (paths as in `endpoints`) where acquisition filters are allowed even though the request is about
   * events. Empty under strict: an event joined to how visitors arrived is conversion attribution.
   */
  readonly eventAcquisitionEndpoints: readonly string[];
  /** Names of the capabilities this profile adds to strict (empty for strict). */
  readonly unlocked: readonly string[];
}

/** Umami facts and privacy constants (not policy knobs). */
export const MAX_DAYS = 730;
/** A journey followed by fewer visits than this is withheld; a project may only raise it. */
export const JOURNEY_MIN_VISITS = 5;
/** Rows asked for when counting identified sessions; a count equal to it is reported as "at least". */
export const IDENTIFIED_COUNT_LIMIT = 10_000;

/**
 * Metrics dimensions traffic may be broken down by. Aggregates only. NOT offered: `city`, `region` (too fine),
 * `distinctId` (identified users: only the privacy check may COUNT it), `query` and `fullPath` (URL query strings
 * can carry anything), `screen`, `tag`, `title`.
 */
export const METRIC_TYPES = Object.freeze([
  "path", "entry", "exit", "referrer", "domain", "channel", "event", "hostname",
  "utmSource", "utmMedium", "utmCampaign", "country", "device", "browser", "os", "language",
]);

/**
 * Dimensions and filters that describe how a visitor arrived. Allowed ONLY on the traffic endpoints whose answers
 * name no event (`acquisition: true`: stats, pageviews, metrics), and there never with `type=event` or an `event`
 * filter. Everywhere else they are refused: on an event-scoped endpoint (/event-data/events, /api/realtime,
 * /session-data/properties) any of them slices events or what identify() stored by how the visitor arrived, which
 * is conversion attribution (seen on a real 3.5.1: /event-data/events?utmSource=X answered that visitor's events).
 */
export const ACQUISITION_KEYS = Object.freeze(["referrer", "domain", "channel", "utmSource", "utmMedium", "utmCampaign", "utmContent", "utmTerm"]);

/** The acquisition filters an `acquisition: true` endpoint may take (a subset of ACQUISITION_KEYS). */
export const ACQUISITION_FILTERS = Object.freeze(["referrer", "utmSource", "utmMedium", "utmCampaign", "utmContent", "utmTerm"]);
export const RANGE = Object.freeze(["startAt", "endAt"]);

/**
 * The filters a saved Umami segment may use for the harness to APPLY it, each Umami's own filter parameter: where
 * the page is, how the visitor arrived, coarse audience. Anything else is refused: `distinctId` (identified users),
 * `city` / `region` (too fine), `query` (URL query strings carry anything), `event` / `tag` / `eventType` (events
 * joined to acquisition filters would be conversion attribution), session properties (from identify()).
 */
export const SEGMENT_FIELDS = Object.freeze([
  "path", "title", "hostname", "referrer", "utmSource", "utmMedium", "utmCampaign", "utmContent", "utmTerm",
  "country", "device", "browser", "os", "language",
]);

/**
 * Filter parameters the traffic endpoints take beyond the hostname, the path and the acquisition filters: the
 * audience filters a segment may carry, and `match` (all | any). A filter may be REPEATED as `name1`, `name2`…
 * (Umami's own encoding of a segment's filters; its getRequestFilters strips the digits): the guard normalises
 * the suffix before checking the name, exactly as Umami does.
 */
export const AUDIENCE_FILTERS = Object.freeze(["title", "country", "device", "browser", "os", "language"]);
export const FILTER_NAMES = Object.freeze(["hostname", "path", ...ACQUISITION_FILTERS, ...AUDIENCE_FILTERS]);
export const TRAFFIC_FILTERS = Object.freeze([...FILTER_NAMES, "match"]);

const ep = (e: { method?: "GET" | "POST"; path: string; params?: readonly string[]; auth?: boolean; acquisition?: boolean }): Endpoint =>
  Object.freeze({ method: e.method ?? "GET", path: e.path, params: Object.freeze([...(e.params ?? [])]), auth: e.auth ?? true, acquisition: e.acquisition ?? false });

/**
 * The endpoints the client may call under strict (GET unless said otherwise), each with the ONLY query parameters
 * it may carry. Never sent anywhere: `event` (event counts are read as metrics type=event and narrowed locally),
 * distinctId, city, region, segment, cohort, compare, and `search` anywhere but the segments listing. A saved segment is never sent as `segment=<id>`: its
 * filters are translated into the filter parameters below, so this allow-list sees every filter that leaves.
 */
export const STRICT_ENDPOINTS: readonly Endpoint[] = Object.freeze([
  ep({ path: "/api/heartbeat", auth: false }),
  ep({ method: "POST", path: "/api/auth/login", auth: false }),
  // Version detection (unauthenticated; answers reduced to { present: true } / a version string).
  ep({ path: "/api/config", auth: false }),
  ep({ path: "/api/scripts/telemetry", auth: false }),
  ep({ path: "/api/me" }),
  ep({ path: "/api/websites", params: ["includeTeams", "page", "pageSize"] }),
  ep({ path: "/api/websites/:id/stats", params: [...RANGE, ...TRAFFIC_FILTERS], acquisition: true }),
  ep({ path: "/api/websites/:id/pageviews", params: [...RANGE, "unit", "timezone", ...TRAFFIC_FILTERS], acquisition: true }),
  ep({ path: "/api/websites/:id/metrics", params: [...RANGE, "type", "limit", ...TRAFFIC_FILTERS], acquisition: true }),
  ep({ path: "/api/websites/:id/metrics/expanded", params: [...RANGE, "type", "limit", ...TRAFFIC_FILTERS], acquisition: true }),
  // Saved segments and cohorts (definitions only). `type` is segment | cohort; `search` narrows by name (Umami:
  // name contains, case-insensitive). No paging: 3.5.1 serves the first 20.
  ep({ path: "/api/websites/:id/segments", params: ["type", "search"] }),
  // Event-scoped by nature: never an acquisition key.
  ep({ path: "/api/websites/:id/event-data/events", params: [...RANGE, "hostname"] }),
  // Aggregated VALUES of ONE event's ONE property (top 100, with counts): only a property on the project's
  // valueProperties, and never one that reads as an identifier or acquisition.
  ep({ path: "/api/websites/:id/event-data/values", params: [...RANGE, "eventName", "propertyName", "hostname"] }),
  // Custom-event counts per event name per day; a page filter is allowed, never an acquisition key or an event filter.
  ep({ path: "/api/websites/:id/events/series", params: [...RANGE, "unit", "timezone", "hostname", "path"] }),
  ep({ path: "/api/websites/:id/session-data/properties", params: [...RANGE] }),
  // Umami's report engines, AD HOC (nothing is saved in Umami): aggregate answers only.
  ep({ path: "/api/websites/:id/goals/stats", params: [...RANGE, "type", "value", "hostname"] }),
  ep({ path: "/api/websites/:id/funnels/stats", params: [...RANGE, "steps", "window", "hostname"] }),
  ep({ path: "/api/websites/:id/journeys", params: [...RANGE, "steps", "startStep", "endStep", "hostname"] }),
  ep({ path: "/api/websites/:id/active" }),
  ep({ path: "/api/websites/:id/daterange" }),
  ep({ path: "/api/websites/:id/recorder", auth: false }),
  // Its answer mixes event totals with top URLs and referrers: never filtered by acquisition.
  ep({ path: "/api/realtime/:id", params: ["timezone", "hostname"] }),
]);

const NOT_OFFERED = "not offered by this version of the harness";

/** Per-visitor or identifying surfaces, with the reason each is refused (default deny covers them anyway). */
export const STRICT_REFUSED: readonly RefusedSurface[] = Object.freeze([
  { pattern: /\/sessions(\/|$)/, reason: "per-visitor session rows" },
  { pattern: /\/session-data\/(?!properties$)/, reason: "session-data rows or values (per-visitor properties)" },
  { pattern: /\/session-data-pivot/, reason: "session-data rows (per-visitor properties)" },
  { pattern: /\/websites\/[^/]+\/events$/, reason: "raw event rows (one per visitor action)" },
  { pattern: /\/event-data(\/(?!events$|values$)|$|-pivot)/, reason: "event-data rows or values" },
  { pattern: /\/websites\/[^/]+\/values$/, reason: "raw dimension values (e.g. identified-user ids)" },
  { pattern: /\/replays/, reason: "session replays" },
  { pattern: /\/heatmaps/, reason: "heatmaps" },
  { pattern: /\/reports\/attribution|\/attribution$/, reason: "the attribution report (conversions joined to acquisition channels)" },
  { pattern: /\/revenue(\/|$)/, reason: "revenue (per-session conversions)" },
  { pattern: /\/errors(\/|$)/, reason: "error tracking (per-visitor stack traces)" },
  { pattern: /\/export(\/|$)/, reason: "data exports (raw rows)" },
  { pattern: /\/breakdown(\/|$)/, reason: "breakdowns across arbitrary fields" },
  { pattern: /\/retention(\/|$)/, reason: "retention cohorts (visitors followed over time)" },
  { pattern: /\/performance(\/|$)/, reason: `web-vitals performance: ${NOT_OFFERED}` },
  { pattern: /\/utm\/metrics(\/|$)/, reason: `UTM metrics: ${NOT_OFFERED}` },
  { pattern: /\/boards(\/|$)/, reason: "boards (saved dashboards, not an aggregate read)" },
  { pattern: /\/pixels(\/|$)/, reason: "pixels (tracking surfaces, not an aggregate read)" },
  { pattern: /\/links(\/|$)/, reason: "links (tracking surfaces, not an aggregate read)" },
  { pattern: /^\/api\/batch(\/|$)/, reason: "the tracker's batch endpoint (a write)" },
].map((r) => Object.freeze(r)));

const freezeProfile = (p: Profile): Profile => Object.freeze(p);

export const STRICT: Profile = freezeProfile({
  name: "strict",
  endpoints: STRICT_ENDPOINTS,
  metricTypes: METRIC_TYPES,
  acquisitionKeys: ACQUISITION_KEYS,
  filterNames: FILTER_NAMES,
  segmentFields: SEGMENT_FIELDS,
  refused: STRICT_REFUSED,
  eventAcquisitionEndpoints: Object.freeze([]),
  unlocked: Object.freeze([]),
});

/* ------------------------------------------------------------------ attribution: strict plus deltas */

/** The acquisition filters `attribution` allows on event-scoped endpoints (and their repeats, with `match`). */
export const EVENT_ACQUISITION_FILTERS = Object.freeze(["referrer", "utmSource", "utmMedium", "utmCampaign"]);
/** Counts below this are withheld in any answer that used an unlocked capability; a project may only raise it. */
export const MIN_COUNT = 5;

/** The endpoints whose events `attribution` lets the acquisition filters slice. Never event-data, session-data, realtime, active. */
const EVENT_ACQUISITION_ENDPOINTS = Object.freeze([
  "/api/websites/:id/metrics", "/api/websites/:id/metrics/expanded", "/api/websites/:id/events/series",
  "/api/websites/:id/goals/stats", "/api/websites/:id/funnels/stats", "/api/websites/:id/journeys",
]);

/** The attribution report: aggregate conversions per acquisition channel (sessions counted, never listed). */
export const ATTRIBUTION_ENDPOINT = ep({ path: "/api/websites/:id/attribution", params: [...RANGE, "model", "type", "step", "hostname"] });

/** The whole unlock of `attribution` over `strict`, as data (docs/privacy.md renders it). */
export const ATTRIBUTION_DELTAS = Object.freeze({
  addEndpoints: Object.freeze([ATTRIBUTION_ENDPOINT]),
  addParams: Object.freeze(Object.fromEntries(
    EVENT_ACQUISITION_ENDPOINTS.filter((p) => !/\/metrics/.test(p)).map((p) => [p, Object.freeze([...EVENT_ACQUISITION_FILTERS, "match"])]),
  ) as Record<string, readonly string[]>),
  eventAcquisitionEndpoints: EVENT_ACQUISITION_ENDPOINTS,
  unlocked: Object.freeze(["attribution-report", "acquisition-on-events"]),
});

const ATTRIBUTION_REFUSED: readonly RefusedSurface[] = Object.freeze(
  STRICT_REFUSED.map((r) => (String(r.pattern) === String(/\/reports\/attribution|\/attribution$/) ? Object.freeze({ pattern: /\/reports\/attribution/, reason: r.reason }) : r)),
);

export const ATTRIBUTION: Profile = freezeProfile({
  ...STRICT,
  name: "attribution",
  endpoints: Object.freeze([
    ...STRICT_ENDPOINTS.map((e) => {
      const add = ATTRIBUTION_DELTAS.addParams[e.path];
      return add ? ep({ ...e, params: [...e.params, ...add] }) : e;
    }),
    ...ATTRIBUTION_DELTAS.addEndpoints,
  ]),
  refused: ATTRIBUTION_REFUSED,
  eventAcquisitionEndpoints: ATTRIBUTION_DELTAS.eventAcquisitionEndpoints,
  unlocked: ATTRIBUTION_DELTAS.unlocked,
});

/** The profiles. A config selects one (with its acknowledgement); nothing else can. */
export const PROFILES: Readonly<Partial<Record<ProfileName, Profile>>> = Object.freeze({ strict: STRICT, attribution: ATTRIBUTION });
