/**
 * The privacy profiles: what the client may ask Umami. These tables live in the package; a project config can
 * select a profile and narrow it, never add an endpoint, a parameter, a metric type or a segment field.
 *
 * `strict` is the default: anonymous aggregates only. No sessions, no visitor or user ids, no raw event rows, no
 * events joined to how visitors arrived (UTM, referrer, channel), no replays, no heatmaps, no writes.
 * Every other profile is built from `strict` plus explicit deltas, so a diff of the two is the whole unlock.
 */
export type ProfileName = "strict" | "attribution";
export declare const PROFILE_NAMES: readonly ProfileName[];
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
export declare const MAX_DAYS = 730;
/** A journey followed by fewer visits than this is withheld; a project may only raise it. */
export declare const JOURNEY_MIN_VISITS = 5;
/** Rows asked for when counting identified sessions; a count equal to it is reported as "at least". */
export declare const IDENTIFIED_COUNT_LIMIT = 10000;
/**
 * Metrics dimensions traffic may be broken down by. Aggregates only. NOT offered: `city`, `region` (too fine),
 * `distinctId` (identified users: only the privacy check may COUNT it), `query` and `fullPath` (URL query strings
 * can carry anything), `screen`, `tag`, `title`.
 */
export declare const METRIC_TYPES: readonly string[];
/**
 * Dimensions and filters that describe how a visitor arrived. Allowed ONLY on the traffic endpoints whose answers
 * name no event (`acquisition: true`: stats, pageviews, metrics), and there never with `type=event` or an `event`
 * filter. Everywhere else they are refused: on an event-scoped endpoint (/event-data/events, /api/realtime,
 * /session-data/properties) any of them slices events or what identify() stored by how the visitor arrived, which
 * is conversion attribution (seen on a real 3.5.1: /event-data/events?utmSource=X answered that visitor's events).
 */
export declare const ACQUISITION_KEYS: readonly string[];
/** The acquisition filters an `acquisition: true` endpoint may take (a subset of ACQUISITION_KEYS). */
export declare const ACQUISITION_FILTERS: readonly string[];
export declare const RANGE: readonly string[];
/**
 * The filters a saved Umami segment may use for the harness to APPLY it, each Umami's own filter parameter: where
 * the page is, how the visitor arrived, coarse audience. Anything else is refused: `distinctId` (identified users),
 * `city` / `region` (too fine), `query` (URL query strings carry anything), `event` / `tag` / `eventType` (events
 * joined to acquisition filters would be conversion attribution), session properties (from identify()).
 */
export declare const SEGMENT_FIELDS: readonly string[];
/**
 * Filter parameters the traffic endpoints take beyond the hostname, the path and the acquisition filters: the
 * audience filters a segment may carry, and `match` (all | any). A filter may be REPEATED as `name1`, `name2`…
 * (Umami's own encoding of a segment's filters; its getRequestFilters strips the digits): the guard normalises
 * the suffix before checking the name, exactly as Umami does.
 */
export declare const AUDIENCE_FILTERS: readonly string[];
export declare const FILTER_NAMES: readonly string[];
export declare const TRAFFIC_FILTERS: readonly string[];
/**
 * The endpoints the client may call under strict (GET unless said otherwise), each with the ONLY query parameters
 * it may carry. Never sent anywhere: `event` (event counts are read as metrics type=event and narrowed locally),
 * distinctId, city, region, segment, cohort, compare, and `search` anywhere but the segments listing. A saved segment is never sent as `segment=<id>`: its
 * filters are translated into the filter parameters below, so this allow-list sees every filter that leaves.
 */
export declare const STRICT_ENDPOINTS: readonly Endpoint[];
/** Per-visitor or identifying surfaces, with the reason each is refused (default deny covers them anyway). */
export declare const STRICT_REFUSED: readonly RefusedSurface[];
export declare const STRICT: Profile;
/** The acquisition filters `attribution` allows on event-scoped endpoints (and their repeats, with `match`). */
export declare const EVENT_ACQUISITION_FILTERS: readonly string[];
/** Counts below this are withheld in any answer that used an unlocked capability; a project may only raise it. */
export declare const MIN_COUNT = 5;
/** The attribution report: aggregate conversions per acquisition channel (sessions counted, never listed). */
export declare const ATTRIBUTION_ENDPOINT: Endpoint;
/** The whole unlock of `attribution` over `strict`, as data (docs/privacy.md renders it). */
export declare const ATTRIBUTION_DELTAS: Readonly<{
    addEndpoints: readonly Endpoint[];
    addParams: Readonly<Record<string, readonly string[]>>;
    eventAcquisitionEndpoints: readonly string[];
    unlocked: readonly string[];
}>;
export declare const ATTRIBUTION: Profile;
/** The profiles. A config selects one (with its acknowledgement); nothing else can. */
export declare const PROFILES: Readonly<Partial<Record<ProfileName, Profile>>>;
