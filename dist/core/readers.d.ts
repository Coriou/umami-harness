/**
 * The reads behind every command: which guarded requests each one makes, and how their answers are combined
 * (report/build.ts). Ported from the original CLI's readers, with the project knobs (time zone, hostnames,
 * funnels, catalogue) passed in instead of constants.
 */
import type { UmamiClient } from "../client/http.js";
import type { NameFamilies } from "../privacy/names.js";
import type { SanitizedSegment } from "../privacy/guard.js";
import type { Profile } from "../privacy/profiles.js";
import { type AggregateFunnel, type Breakdown, type EventRules, type FilterInfo, type PageKind, type PeriodOut } from "../report/build.js";
import { type Range, type ResolvedPeriod } from "./period.js";
import { type Hosts, type Scope } from "./segments.js";
export interface WebsiteContext {
    key: string;
    id: string;
    hostnames: readonly string[];
    timezone: string;
    defaultDays: number;
    staleHours: number;
}
export declare const periodOut: (p: ResolvedPeriod) => PeriodOut;
export interface ReadOptions {
    period: ResolvedPeriod;
    hosts: Hosts;
    scope?: Scope | null;
}
export declare function readTraffic(client: UmamiClient, o: ReadOptions & {
    byDay?: boolean;
    tz: string;
}): Promise<import("../report/build.js").TrafficData & {
    filter?: FilterInfo;
}>;
export declare function readPages(client: UmamiClient, o: ReadOptions & {
    kind: PageKind;
    limit: number;
}): Promise<import("../report/build.js").PagesData & {
    filter?: FilterInfo;
}>;
export declare function readSources(client: UmamiClient, o: ReadOptions & {
    by?: Breakdown | null;
    limit: number;
}): Promise<import("../report/build.js").SourcesData & {
    filter?: FilterInfo;
}>;
/**
 * Every saved segment and cohort of the website (sanitised by the guard). Umami 3.5.1's listing takes no paging
 * (its schema keeps only `type` and `search`, so the first 20 rows always come back): one request per type, and a
 * listing shorter than its `count` fails closed rather than resolving a name against a partial list.
 */
export declare function readSegmentList(client: UmamiClient, o?: {
    search?: string;
}): Promise<SanitizedSegment[]>;
/**
 * The segments and cohorts a `--segment` reference can name: a name is looked up with Umami's search (name contains,
 * case-insensitive), so a website with more than 20 segments still resolves it; an id needs the whole listing.
 */
export declare function readSegmentCandidates(client: UmamiClient, ref: string): Promise<{
    segments: SanitizedSegment[];
    searched: boolean;
}>;
export declare function readSegments(client: UmamiClient, profile: Profile): Promise<import("../report/build.js").SegmentsData>;
export declare function readEvents(client: UmamiClient, o: ReadOptions & {
    catalogue: readonly string[] | null;
    catalogueKind: string;
    rules: EventRules;
    page?: string | null;
}): Promise<import("../report/build.js").EventsData & {
    filter?: FilterInfo;
}>;
/** Occurrences per event per local day (Umami's /events/series, custom events only), optionally on one page. */
export declare function readEventSeries(client: UmamiClient, o: ReadOptions & {
    tz: string;
    page?: string | null;
}): Promise<import("../report/build.js").EventSeriesData & {
    filter?: FilterInfo;
}>;
/** The top pages by visitors (/metrics type=path counts distinct visitors), then the custom events recorded on each. */
export declare function readEventsByPage(client: UmamiClient, o: ReadOptions & {
    limit: number;
}): Promise<import("../report/build.js").EventsByPageData>;
/** One event's property names: /event-data/events is read WITHOUT `event` (with it, Umami answers values) and narrowed here. */
export declare function readEventProperties(client: UmamiClient, o: ReadOptions & {
    event: string;
}): Promise<import("../report/build.js").EventPropertiesData>;
/**
 * One event's properties with the aggregated values of the allow-listed ones (/event-data/values, one request per
 * property). A property off the project's list, or whose name reads as an identifier or acquisition, is reported
 * with its count only: its values are never requested.
 */
export declare function readEventValues(client: UmamiClient, o: ReadOptions & {
    event: string;
    valueProperties: readonly string[];
    names: NameFamilies;
}): Promise<import("../report/build.js").EventValuesData>;
export declare function readFunnel(client: UmamiClient, o: ReadOptions & {
    funnel: AggregateFunnel;
}): Promise<import("../report/build.js").FunnelData & {
    filter?: FilterInfo;
}>;
/** "path:/x" | "event:name" → Umami's funnel step. */
export declare const funnelStep: (s: string) => {
    type: string;
    value: string;
};
export declare function readOrderedFunnel(client: UmamiClient, o: ReadOptions & {
    steps: readonly string[];
    windowMinutes: number;
    name?: string | null;
}): Promise<import("../report/build.js").OrderedFunnelData & {
    filter?: FilterInfo;
}>;
export declare function readGoal(client: UmamiClient, o: ReadOptions & {
    goal: {
        type: "path" | "event";
        value: string;
    };
}): Promise<import("../report/build.js").GoalData & {
    filter?: FilterInfo;
}>;
export declare function readJourneys(client: UmamiClient, o: ReadOptions & {
    steps: number;
    startStep?: string | null;
    endStep?: string | null;
}): Promise<import("../report/build.js").JourneysData & {
    filter?: FilterInfo;
}>;
export declare function readRealtime(client: UmamiClient, o: {
    hosts: Hosts;
    tz: string;
}): Promise<import("../report/build.js").RealtimeData>;
export declare function readStatus(client: UmamiClient, o: {
    now: number;
    credentialKind: string;
    website: WebsiteContext;
    configuredIds: readonly string[];
    fixHints?: {
        tracker?: string;
    };
}): Promise<import("../report/build.js").StatusData>;
/**
 * The window the privacy checks read. Default (no explicit period): the website's WHOLE data range, from the local
 * day of its first event (/daterange) to now, because identities stored long ago matter as much as fresh ones. An
 * explicit period narrows it, and the output says so.
 */
export declare function privacyWindow(client: UmamiClient, o: {
    period: ResolvedPeriod | null;
    now: number;
    tz: string;
    defaultDays: number;
}): Promise<{
    scope: "explicit";
    label: string;
    range: Range;
    incomplete?: undefined;
} | {
    scope: "whole_range";
    label: string;
    range: {
        startAt: number;
        endAt: number;
    };
    incomplete?: undefined;
} | {
    scope: "whole_range";
    label: string;
    range: {
        startAt: number;
        endAt: number;
    };
    incomplete: string;
}>;
/** Umami's /event-data/events answers at most this many (event, property, type) rows (`limit 500`, 3.4.x and 3.5.x). */
export declare const EVENT_DATA_ROW_CAP = 500;
/** The narrowest time slice the privacy check splits a capped answer into, and the most requests it spends doing so. */
export declare const EVENT_DATA_MIN_SLICE_MS = 3600000;
export declare const EVENT_DATA_MAX_REQUESTS = 64;
type EventDataRow = {
    eventName?: unknown;
    propertyName?: unknown;
    dataType?: unknown;
    total?: unknown;
};
/**
 * Every event property NAME stored in `range`, past Umami's 500-row cap. The cap cuts the answer (ordered by event
 * name, then property name), so an answer AT the cap is split in two halves of time and each half read again, down
 * to one-hour slices, within EVENT_DATA_MAX_REQUESTS. Never by event: with an `event` parameter Umami answers
 * property VALUES (refused by the guard). A slice still at the cap, or left unread when the budget ran out, is
 * returned in `capped`.
 */
export declare function readEventPropertyNames(client: UmamiClient, range: Range, { cap, minSliceMs, maxRequests, hosts }?: {
    cap?: number | undefined;
    minSliceMs?: number | undefined;
    maxRequests?: number | undefined;
    hosts?: Hosts | undefined;
}): Promise<{
    rows: EventDataRow[];
    capped: Range[];
    requests: number;
}>;
export declare function readPrivacy(client: UmamiClient, o: {
    period: ResolvedPeriod | null;
    now: number;
    website: WebsiteContext;
    names: NameFamilies;
    fixHint?: string;
    trackerHint?: string;
}): Promise<import("../report/build.js").PrivacyData>;
/** Conversions (one path or one event) credited to acquisition channels: Umami's attribution report (attribution profile). */
export declare function readAttribution(client: UmamiClient, o: ReadOptions & {
    conversion: {
        type: "path" | "event";
        value: string;
    };
    model: "first-click" | "last-click";
}): Promise<import("../report/build.js").AttributionData>;
export {};
