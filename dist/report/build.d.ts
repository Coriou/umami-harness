/**
 * Umami answers → report objects (the library's return values and the CLI's `data`). Pure: no I/O, no clock.
 *
 * Numbers: Umami answers JSON numbers, except /metrics/expanded's `pageviews`, which Postgres returns as a STRING
 * (a bigint; seen on 3.4.1 and 3.5.1). Everything goes through `num`.
 */
import { type NameMatcher } from "../privacy/names.js";
import type { SanitizedAttribution, SanitizedSegment, SegmentFilter } from "../privacy/guard.js";
import type { PrivacyFlag } from "../core/harness.js";
import type { Suppressed } from "../privacy/suppress.js";
import type { Refusal } from "../core/segments.js";
import { type Change, type RateChange } from "./format.js";
export type HostScope = readonly string[] | string;
export interface PeriodOut {
    label: string;
    current: {
        start: string;
        end: string;
    };
    previous: {
        start: string;
        end: string;
    };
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
    segment?: {
        id: unknown;
        name: unknown;
        match: string;
        filters: SegmentFilter[];
    };
    direct?: SegmentFilter[];
    applied: string;
    query: Record<string, string>;
    notes: string[];
}
/** A fix line with the project's own hint appended. */
export declare const withHint: (fix: string, hint?: string) => string;
export interface TrafficMetrics {
    visitors: number;
    visits: number;
    views: number;
    /** null when there was no visit: a rate over nothing is undefined, not 0. */
    bounceRate: number | null;
    avgVisitSeconds: number | null;
    viewsPerVisit: number | null;
}
type Stats = {
    visitors?: unknown;
    visits?: unknown;
    pageviews?: unknown;
    bounces?: unknown;
    totaltime?: unknown;
} | null | undefined;
/** Stats (one period) → the six headline metrics. */
export declare function trafficMetrics(stats: Stats): TrafficMetrics;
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
export declare function bucketSeries(buckets: readonly {
    date: string;
    days: number;
    partial: boolean;
    stats: unknown;
}[]): SeriesPoint[];
/** /pageviews (unit=day) → [{ date, views, visitors }], one point per day of `days` (zero when Umami has none). */
export declare function dailySeries(pageviews: unknown, days?: readonly string[]): DayPoint[];
/** Umami 3.5.0 changed the visit span (getWebsiteStats: min/max over every event, not pageviews only). */
export declare const TRAFFIC_MEANING = "Visitors count distinct Umami sessions. Visits require a pageview. A bounce is a one-pageview visit without a qualifying custom event. Average visit duration counts custom events from Umami 3.5.0 (3.4.x: pageviews only), so the same visits last longer on 3.5.x; with filters, 3.4.x and 3.5.x can also count different bounces.";
export interface TrafficData {
    period: PeriodOut;
    hostnames: HostScope;
    meaning: string;
    metrics: {
        visitors: Change;
        visits: Change;
        views: Change;
        bounceRate: RateChange;
        avgVisitSeconds: RateChange;
        viewsPerVisit: RateChange;
    };
    /** With `series`: its unit. */
    unit?: SeriesUnit;
    series?: SeriesPoint[];
    /** With `series`: the days the period covers only in part (a rolling window's first day, today so far). */
    partialDays?: string[];
    /** The page the answer is restricted to (`--page`). */
    page?: string;
    filter?: FilterInfo;
}
export declare function buildTraffic({ period, hosts, current, previous, pageviews, days, partialDays, buckets }: {
    period: PeriodOut;
    hosts: HostScope;
    current: unknown;
    previous: unknown;
    pageviews?: unknown;
    days?: readonly string[];
    partialDays?: readonly string[];
    buckets?: {
        unit: "week" | "month";
        buckets: readonly {
            date: string;
            days: number;
            partial: boolean;
            stats: unknown;
        }[];
    } | null;
}): TrafficData;
export type PageKind = "path" | "entry" | "exit";
export declare const PAGE_KINDS: Readonly<Record<PageKind, string>>;
export interface PagesData {
    period: PeriodOut;
    hostnames: HostScope;
    kind: PageKind;
    meaning: string;
    rows: {
        path: string;
        visitors: number;
        visits: number;
        views: number;
    }[];
    filter?: FilterInfo;
}
/** /metrics/expanded rows → page rows. */
export declare function buildPages({ kind, rows, limit, period, hosts }: {
    kind: PageKind;
    rows: unknown;
    limit: number;
    period: PeriodOut;
    hosts: HostScope;
}): PagesData;
/** --by value → Umami metrics type and a label. */
export declare const BREAKDOWNS: Readonly<{
    channel: {
        type: string;
        label: string;
    };
    referrer: {
        type: string;
        label: string;
    };
    "utm-source": {
        type: string;
        label: string;
    };
    "utm-medium": {
        type: string;
        label: string;
    };
    "utm-campaign": {
        type: string;
        label: string;
    };
    country: {
        type: string;
        label: string;
    };
    device: {
        type: string;
        label: string;
    };
    browser: {
        type: string;
        label: string;
    };
    os: {
        type: string;
        label: string;
    };
    language: {
        type: string;
        label: string;
    };
}>;
export type Breakdown = keyof typeof BREAKDOWNS;
export declare const SOURCE_DEFAULT: readonly Breakdown[];
export declare const isBreakdown: (s: string) => s is Breakdown;
export interface BreakdownData {
    by: Breakdown;
    label: string;
    rows: ({
        value: string;
    } & Change)[];
}
export declare function buildBreakdown({ by, current, previous, limit }: {
    by: Breakdown;
    current: unknown;
    previous: unknown;
    limit: number;
}): BreakdownData;
export interface SourcesData {
    period: PeriodOut;
    hostnames: HostScope;
    meaning: string;
    breakdowns: BreakdownData[];
    /** The page the answer is restricted to (`--page`). */
    page?: string;
    filter?: FilterInfo;
}
export declare function buildSources({ period, hosts, breakdowns }: {
    period: PeriodOut;
    hosts: HostScope;
    breakdowns: BreakdownData[];
}): SourcesData;
export interface EventRules {
    known: readonly {
        name: string;
        reason: string;
    }[];
    legacy: readonly ({
        prefix: string;
        reason: string;
    } | {
        name: string;
        reason: string;
    })[];
}
export type EventStatus = "catalogue" | "known" | "legacy" | "unknown";
/** "known" | "legacy" | "unknown" for a fired name outside the catalogue, with its reason. */
export declare function classifyUncatalogued(name: string, rules: EventRules, catalogued: boolean): {
    kind: "known" | "legacy" | "unknown";
    reason: string;
};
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
    events: ({
        name: string;
        status: EventStatus;
    } & EventChange)[];
    neverFired: {
        name: string;
        previous: number | null;
        withheld?: string;
    }[];
    uncatalogued: Record<"known" | "legacy" | "unknown", {
        name: string;
        count: number | null;
        reason: string;
        withheld?: string;
    }[]>;
}
export declare function buildEvents({ period, hosts, current, previous, catalogue, catalogueKind, rules }: {
    period: PeriodOut;
    hosts: HostScope;
    current: unknown;
    previous: unknown;
    catalogue: readonly string[] | null;
    catalogueKind: string;
    rules: EventRules;
}): EventsData;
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
    properties: {
        name: string;
        type: string;
        count: number;
    }[];
}
type EventDataRow = {
    eventName?: unknown;
    propertyName?: unknown;
    dataType?: unknown;
    total?: unknown;
};
/** /event-data/events rows → one event's property NAMES and counts (never values). */
export declare function buildEventProperties({ period, hosts, event, rows, occurrences }: {
    period: PeriodOut;
    hosts: HostScope;
    event: string;
    rows: unknown;
    occurrences: Occurrences;
}): EventPropertiesData;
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
    events: {
        name: string;
        total: number | null;
        firstDay: string | null;
        lastDay: string | null;
        counts: (number | null)[];
        withheld?: string;
    }[];
}
/** /events/series rows ({ x: event, t: day, y: count }) → one row per event with its daily counts over every day of the period. */
export declare function buildEventSeries({ period, hosts, rows, days, partialDays, partialBuckets, tz, page, unit }: {
    period: PeriodOut;
    hosts: HostScope;
    rows: unknown;
    days: string[];
    partialDays?: readonly string[];
    partialBuckets?: readonly string[];
    tz: string;
    page?: string | null;
    unit?: SeriesUnit;
}): EventSeriesData;
export interface EventsByPageData {
    period: PeriodOut;
    hostnames: HostScope;
    meaning: string;
    /** visitors: distinct visitors who viewed the page (Umami's /metrics type=path counts visitors, not views). */
    pages: {
        path: string;
        visitors: number;
        events: {
            name: string;
            count: number;
        }[];
    }[];
}
export declare function buildEventsByPage({ period, hosts, pages }: {
    period: PeriodOut;
    hosts: HostScope;
    pages: {
        path: string;
        visitors: unknown;
        events: unknown;
    }[];
}): EventsByPageData;
export interface EventValuesData {
    period: PeriodOut;
    hostnames: HostScope;
    event: string;
    occurrences: Occurrences;
    meaning: string;
    properties: {
        name: string;
        count: number;
        values?: {
            value: string;
            count: number;
        }[];
        withheld?: string;
    }[];
}
export declare function buildEventValues({ period, hosts, event, properties, occurrences }: {
    period: PeriodOut;
    hosts: HostScope;
    event: string;
    properties: {
        name: string;
        count: number;
        values?: unknown;
        withheld?: string;
    }[];
    occurrences: Occurrences;
}): EventValuesData;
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
export declare function buildFunnel({ period, hosts, current, previous, funnel }: {
    period: PeriodOut;
    hosts: HostScope;
    current: FunnelSide;
    previous: FunnelSide;
    funnel: AggregateFunnel;
}): FunnelData;
export interface OrderedFunnelData extends EventScope {
    period: PeriodOut;
    hostnames: HostScope;
    name: string | null;
    ordered: true;
    windowMinutes: number;
    meaning: string;
    steps: {
        label: string;
        sessions: number | null;
        withheld?: string;
        ofFirst: number | null;
        droppedFromPrevious: number | null;
    }[];
}
/** Umami's ordered funnel: sessions at each step, having done the previous ones in order within the window. */
export declare function buildOrderedFunnel({ period, hosts, name, steps, windowMinutes, rows }: {
    period: PeriodOut;
    hosts: HostScope;
    name?: string | null;
    steps: readonly string[];
    windowMinutes: number;
    rows: unknown;
}): OrderedFunnelData;
export interface GoalData extends EventScope {
    period: PeriodOut;
    hostnames: HostScope;
    goal: {
        type: "path" | "event";
        value: string;
    };
    meaning: string;
    reached: EventChange;
    sessions: EventChange;
    rate: {
        current: number | null;
        previous: number | null;
    };
}
/** Sessions that reached a path or an event, of all sessions (Umami's goal engine), against the previous period. */
export declare function buildGoal({ period, hosts, goal, current, previous }: {
    period: PeriodOut;
    hosts: HostScope;
    goal: GoalData["goal"];
    current: unknown;
    previous: unknown;
}): GoalData;
export interface JourneysData extends EventScope {
    period: PeriodOut;
    hostnames: HostScope;
    steps: number;
    startStep?: string;
    endStep?: string;
    meaning: string;
    journeys: {
        items: (string | null)[];
        count: number | null;
        withheld?: string;
    }[];
    /** visits: null when under minVisits (a sum over one rare journey would be its count). */
    withheld: {
        journeys: number;
        visits: number | null;
    };
    minVisits: number;
}
export declare function buildJourneys({ period, hosts, steps, startStep, endStep, answer }: {
    period: PeriodOut;
    hosts: HostScope;
    steps: number;
    startStep?: string | null;
    endStep?: string | null;
    answer: {
        journeys: {
            items: (string | null)[];
            count: number;
        }[];
        withheld: {
            journeys: number;
            visits: number | null;
        };
        minVisits: number;
    };
}): JourneysData;
export interface RealtimeData {
    hostnames: HostScope;
    activeVisitors: {
        count: number;
        window: string;
        scope: string;
    };
    last30Minutes: {
        meaning: string;
        totals: {
            views: number;
            visitors: number;
            events: number;
            countries: number;
        };
        topUrls: {
            value: string;
            count: number;
        }[];
        topReferrers: {
            value: string;
            count: number;
        }[];
        topCountries: {
            value: string;
            count: number;
        }[];
    };
}
export declare function buildRealtime({ hosts, active, realtime }: {
    hosts: HostScope;
    active: unknown;
    realtime: unknown;
}): RealtimeData;
/**
 * Why a listed count is only a lower bound (GET /api/websites?includeTeams=1): 3.4.x lists the user's own websites
 * and those of teams where it is team-owner or team-manager, so a team-view-only membership elsewhere is invisible;
 * 3.5.x lists every team the user belongs to.
 */
export declare const VISIBILITY_LOWER_BOUND = "Umami's website listing is a lower bound: 3.4.x lists a team's websites only to its owners and managers, so a view-only membership of another team is invisible (3.5.x lists them all); least privilege is NOT established by this listing: `umami-harness provision check` is the proof (it tries every website)";
/** The listing proves it (the doctor's credential.least_privilege rule): Umami 3.5+, complete, nothing beyond the configured websites, a view-only user. */
export declare const VISIBILITY_COMPLETE = "Umami 3.5+ lists every website a user can read, this listing is complete, and it holds no website beyond the configured ones: least privilege is established for websites (`umami-harness provision check` also proves it)";
export declare const VISIBILITY_UNKNOWN = "this Umami version cannot list a team's websites for a view-only member (3.4.x lists them to team owners and managers only), so how many websites the credential can read is UNKNOWN; `umami-harness provision check` is the proof (it tries every website)";
export declare const VISIBILITY_UNREADABLE = "the configured website is not readable with this credential, so its absence from /api/websites says nothing about the version; how many websites the credential can read is UNKNOWN; `umami-harness provision check` is the proof (it tries every website)";
export interface StatusData {
    instance: {
        baseUrl: string;
        flavor: string;
        heartbeat: boolean;
        version: {
            value: string;
            source: string;
        } | null;
    };
    credential: {
        kind: string;
        username: string | null;
        role: string | null;
        isAdmin: boolean;
        authType: string | null;
    };
    /** leastPrivilege: true only when the listing proves it (see VISIBILITY_COMPLETE); false means "not established". */
    websites: {
        atLeast: number;
        listed: boolean;
        configured: number;
        leastPrivilege: boolean;
        note: string;
    };
    website: {
        key: string;
        id: string;
        readable: boolean;
        firstEvent: string | null;
        lastEvent: string | null;
        hoursSinceLastEvent: number | null;
        productionViewsLast24h: number | null;
    };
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
    websiteError?: {
        status: number | null;
        message: string;
    } | null;
    version?: {
        value: string;
        source: string;
    } | null;
    versionVerdict?: string;
    fixHints?: {
        tracker?: string;
    };
}
export declare function buildStatus(o: StatusInput): StatusData;
export interface PrivacyData {
    period: {
        scope: "whole_range" | "explicit";
        label: string;
        current: {
            start: string;
            end: string;
        };
    };
    hostnames: "all";
    complete: boolean;
    checks: {
        identifiedUsers: {
            count: number;
            capped: boolean;
        };
        sessionProperties: {
            name: string;
            count: number;
        }[];
        identifierEventProperties: {
            event: string;
            name: string;
            count: number;
        }[];
        acquisitionEventProperties: {
            event: string;
            name: string;
            count: number;
        }[];
        recorderEnabled: boolean;
        nonProductionHostnames: {
            hostname: string;
            visitors: number;
        }[];
    };
    findings: Finding[];
}
export declare function buildPrivacy(o: {
    period: PrivacyData["period"];
    identified: {
        count: number;
        capped: boolean;
    };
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
}): PrivacyData;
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
export declare function buildSegments({ segments, refusalOf }: {
    segments: readonly SanitizedSegment[];
    refusalOf: (s: SanitizedSegment) => Refusal | null;
}): SegmentsData;
export declare const ATTRIBUTION_LABELS: Readonly<Record<string, string>>;
export interface AttributionData {
    privacy?: PrivacyFlag;
    period: PeriodOut;
    hostnames: HostScope;
    conversion: {
        type: "path" | "event";
        value: string;
    };
    model: "first-click" | "last-click";
    meaning: string;
    total: {
        occurrences: number | null;
        visitors: number | null;
        visits: number | null;
    };
    dimensions: {
        key: string;
        label: string;
        rows: {
            name: string;
            sessions: number | null;
        }[];
    }[];
    minCount: number;
}
export declare function buildAttribution(o: {
    period: PeriodOut;
    hosts: HostScope;
    conversion: AttributionData["conversion"];
    model: AttributionData["model"];
    answer: SanitizedAttribution;
}): AttributionData;
export {};
