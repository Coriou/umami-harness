/**
 * Saved Umami segments (and cohorts), and the direct acquisition filters, turned into the filter parameters the
 * traffic endpoints take. Pure functions, no I/O.
 *
 * HOW A SEGMENT IS APPLIED. Umami 3.5 can apply a saved segment itself (`segment=<id>`: it reads the stored
 * filters and merges them in). The harness does NOT send `segment=<id>`: it translates the segment's filters into
 * the very parameters Umami derives from them (filtersArrayToObject: `referrer=eq.a`, a repeat as `referrer1=eq.b`,
 * plus `match`), so
 *   - the privacy guard sees every filter that leaves the process, never an opaque id whose definition could
 *     change between reading and applying it;
 *   - the hostname filter stays ANDed: with `segment=<id>` and a segment matching ANY of its filters, Umami would
 *     OR the hostname filter in with the segment's (every filter of a request is under the same `match`).
 * The SQL is the one the Umami UI runs for the segment, so the numbers are the UI's once the UI is filtered to
 * the same hostnames.
 *
 * PRIVACY. Aggregate traffic filtered by acquisition is fine (stats / pageviews / metrics only, never events). A
 * segment is refused when its definition uses an identity-like or event field (anything outside the profile's
 * segment fields: distinctId, city, region, query, event, tag…) or session properties; a cohort is never applied
 * (it selects visitors by an action they took).
 */
import type { SanitizedSegment, SegmentFilter } from "../privacy/guard.js";
/** Umami's filter operators a segment filter may use here, with a label. */
export declare const OPERATORS: Readonly<Record<string, string>>;
/** What a referrer / UTM filter counts (Umami filters per hit, not per visit). */
export declare const PER_HIT_NOTE = "Umami matches referrer and UTM filters per hit, not per visit: only the hits that carry the referrer or UTM (normally a visit's landing hits) are selected, so visitors and visits stay right, views are the landing views, and bounce and duration under the filter come from those hits only (a tracker that copies the landing URL onto every hit selects whole visits instead)";
/** What a page filter counts (Umami filters per hit). */
export declare const PAGE_NOTE = "Umami matches a page filter per hit: visitors and visits are those with a hit on the page, views are its views, and bounce rate and visit duration come from those hits only";
/** What a page filter does to sources: each hit is credited to the source it carries. */
export declare const SOURCES_PAGE_NOTE = "each hit on the page is credited to the source it carries: a visit that reached the page from another page of the site counts as direct and has no referrer domain";
export declare const CLIENT_SIDE_NOTE = "the segment's filters are sent as Umami's own filter parameters (what Umami derives from the segment; the same SQL as the UI, which matches these numbers once filtered to the same hostnames), not as segment=<id>, so the privacy guard sees every filter and the hostname filter stays ANDed";
/** A one-line description of a filter: `referrer is example.org`. */
export declare const describeFilter: (f: SegmentFilter) => string;
export interface Refusal {
    privacy: boolean;
    reason: string;
}
/**
 * Why a segment or cohort cannot be applied, or null when it can. `privacy: true` when the reason is privacy
 * (a privacy_guard refusal), false when it is merely unsupported (a usage error).
 */
export declare function refusalOf(s: SanitizedSegment | null | undefined, segmentFields?: readonly string[]): Refusal | null;
/**
 * The segment `ref` (an id, or a name, case-insensitive) among the sanitised segments and cohorts, vetted.
 * Throws a usage error when it is missing or ambiguous, a privacy_guard error when its definition is refused.
 */
export declare function pickSegment(all: readonly SanitizedSegment[], ref: string, segmentFields?: readonly string[], o?: {
    searched?: boolean;
}): SanitizedSegment;
export type DirectFilter = Partial<Record<"referrer" | "utmSource" | "utmMedium" | "utmCampaign", string[] | string>>;
/**
 * The direct filters (`--referrer a.com,b.com`, `--utm-source x,y`) as segment-shaped filters: each one an equals
 * filter on a list (Umami reads `eq.a,b` as "is a or b").
 */
export declare function directFilters({ referrer, utmSource, utmMedium, utmCampaign }?: DirectFilter): SegmentFilter[];
/** Umami's encoding of a filter list (filtersArrayToObject): `name=op.value`, a repeat as name1, name2… */
export declare function encodeFilters(filters: readonly SegmentFilter[]): Record<string, string>;
export type Hosts = readonly string[] | "all";
export interface Scope {
    query: Record<string, string>;
    hostnames: Hosts | string;
    notes: string[];
    description: {
        segment?: {
            id: unknown;
            name: unknown;
            match: string;
            filters: SegmentFilter[];
        };
        direct?: SegmentFilter[];
        applied: string;
    };
}
/**
 * A filter value as Umami reads it: always with an operator prefix. Umami parses every filter value with
 * `^(eq|neq|s|ns|c|dnc|re|nre|t|f|gt|lt|gte|lte|bf|af)\.(.*)$`, so a bare value that happens to start with one of
 * those labels (`c.example.com`, `s.example.com`, `re.example.org`) would be read as an operator and its rest as
 * the value: silently wrong numbers, or an HTTP 500. `eq.a,b` reads as "is a or b".
 */
export declare const eqFilter: (values: readonly string[] | string) => string;
/** The hostname filter parameter for a list of hostnames (none for "all" or an empty list). */
export declare const hostFilter: (hosts: Hosts) => Record<string, string>;
/** The filter parameters for a traffic request (dates excluded), and how to label it. */
export declare function buildScope({ segment, direct, hosts }: {
    segment?: SanitizedSegment | null;
    direct?: SegmentFilter[];
    hosts: Hosts;
}): Scope;
