/**
 * The structural privacy guard: what the Umami client may ask, and what it may keep of the answer.
 *
 * Umami's API can hand out per-visitor rows (sessions, their activity and properties, raw events, event-data
 * values, identified-user ids, replays, heatmaps) and conversion-to-channel attribution. Reading those from a tool
 * turns anonymous audience measurement into tracking, so the client never asks: every request goes through
 * `checkRequest` (called by the ONE request function, client/http.ts), and every answer through
 * `sanitizeResponse` before anything else sees it. Pure functions, no I/O.
 */
import { type NameFamilies } from "./names.js";
import { type Endpoint, type Profile } from "./profiles.js";
import { RULES, type GuardRequest, type GuardRule } from "./rules.js";
/** The allow-list entry for (method, path) and the website id the path names. */
export declare function matchEndpoint(profile: Profile, method: string, path: string): {
    endpoint: Endpoint | null;
    pathWebsiteId: string | null;
};
export interface CheckContext {
    websiteId: string;
    profile?: Profile;
    valueProperties?: readonly string[];
    names?: NameFamilies;
    countIdentified?: boolean;
}
/** The request as the rules see it. */
export declare function guardRequest(method: string, path: string, query?: Record<string, unknown>, profile?: Profile): GuardRequest;
/** A checkRequest running `rules` (the mutation test builds one per removed rule). */
export declare function makeCheckRequest(rules: readonly GuardRule[]): (method: string, path: string, query: Record<string, unknown> | undefined, c: CheckContext) => {
    auth: boolean;
};
/**
 * Throws a HarnessError (kind privacy_guard, with the rule id) unless the request is allowed under the active
 * profile. Returns whether the endpoint needs the credential.
 */
export declare const checkRequest: (method: string, path: string, query: Record<string, unknown> | undefined, c: CheckContext) => {
    auth: boolean;
};
export interface Journey {
    items: (string | null)[];
    count: number;
}
export interface SanitizedJourneys {
    journeys: Journey[];
    /** visits: the withheld journeys' visits, null when under the minimum (a sum over one rare journey is its count). */
    withheld: {
        journeys: number;
        visits: number | null;
    };
    minVisits: number;
}
/**
 * The journeys an answer keeps: those followed by at least `min` visits, each step a path or an event name
 * (anything else becomes WITHHELD). The rest is summed, never shown.
 */
export declare function sanitizeJourneys(body: unknown, min?: number): SanitizedJourneys;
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
        sessionPropertyFilters: {
            propertyName: string;
            operator: string;
            value: string;
        }[];
        match?: string;
        dateRange?: string;
        action?: {
            type: string;
            value: string;
        };
    };
}
/**
 * One saved segment or cohort, as the client keeps it: id, name, type, dates and DEFINITION. A filter's value is
 * kept only for the fields the harness may apply (segmentFields); any other (a distinctId, a city…) becomes
 * WITHHELD. Session-property filters keep their property name and operator, never the value. The owner's user id
 * and the website id are dropped.
 */
export declare function sanitizeSegment(s: unknown, segmentFields?: readonly string[]): SanitizedSegment | null;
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
export declare const ATTRIBUTION_DIMENSIONS: readonly string[];
export interface AttributionRow {
    name: string;
    /** null: the merged row's sum is itself under the floor (a small count), withheld like the total. */
    value: number | null;
}
export interface SanitizedAttribution {
    dimensions: Record<string, AttributionRow[]>;
    total: {
        pageviews: number | null;
        visitors: number | null;
        visits: number | null;
    };
    minCount: number;
}
/** The label of the row that sums the rows under the floor. */
export declare const fewerThan: (min: number) => string;
/** The label of that row when the smallest row at or over the floor was merged into it (complementary suppression). */
export declare const withNextSmallest: (min: number) => string;
/**
 * The attribution answer as the client keeps it: per dimension, rows of { name, value } (value: converting
 * sessions); a personal-looking name is withheld; every row under `min` is merged into one row whose name says so,
 * its sum null when under `min`. A total under `min` is withheld (null) like any small count.
 */
export declare function sanitizeAttribution(body: unknown, min?: number): SanitizedAttribution;
/** The version string the telemetry script embeds (`…?v=3.5.1…`), or null. */
export declare const telemetryVersion: (text: unknown) => string | null;
/**
 * What the client keeps of an answer. Withholds personal-looking dimension values (metrics rows, realtime URLs and
 * referrers, segment filter values). Drops, before any caller sees them: realtime's per-visitor `events[]`,
 * /api/me's echoed bearer token (and authKey / shareToken), website rows' share ids, segment owner ids, any value
 * in event-data name answers, personal-looking values, rare journeys; reduces identified-user ids to a count.
 */
export declare function sanitizeResponse(path: string, body: unknown, o?: SanitizeOptions): unknown;
export { RULES };
