/**
 * `connect()`: one website of one Umami instance, read through the guarded client under the config's privacy
 * profile. The CLI is a thin layer over this. A caller cannot pick a profile except through a validated config:
 * a supplied snapshot must be the frozen result of loadConfig().
 */
import { type ClientAuth } from "../client/http.js";
import { type Env } from "../config/load.js";
import { type LoadedConfig, type WebsiteConfig } from "../config/types.js";
import { type ProfileName } from "../privacy/profiles.js";
import { type UmamiVersion } from "../client/detect.js";
import type { AttributionData, Breakdown, EventPropertiesData, EventSeriesData, EventsByPageData, EventsData, EventValuesData, FunnelData, GoalData, JourneysData, OrderedFunnelData, PagesData, PrivacyData, RealtimeData, SegmentsData, SourcesData, StatusData, TrafficData } from "../report/build.js";
import { type SeriesUnit } from "../report/build.js";
import { type PeriodInput } from "./period.js";
import { type DirectFilter } from "./segments.js";
import type { SegmentFilter } from "../privacy/guard.js";
/** The unit of a series: `traffic --by`, `events --by`. */
export type { SeriesUnit };
/**
 * A page a read is restricted to (`--page`): one literal site path. Umami's filter matches it exactly, so a `*` would
 * match nothing; it is refused rather than answered with zeroes.
 */
export declare function pageFilter(page: string | undefined): SegmentFilter[];
export type Filter = DirectFilter & {
    segment?: string;
};
export type HostChoice = "production" | "all";
/** How an answer relates to the privacy profile (the envelope's `privacy`, and `data.filter.privacy`). */
export interface PrivacyFlag {
    profile: ProfileName;
    widened: boolean;
    affected: boolean;
    unlocked: string[];
    config: string;
}
/** A `sources` breakdown, or the refusal: privacy_guard for one that singles visitors out, usage for an unknown one. */
export declare function checkBreakdown(by: string): asserts by is Breakdown;
export interface ConnectOptions {
    cwd?: string;
    configPath?: string;
    /** The original, immutable result of loadConfig(). */
    config?: LoadedConfig;
    website?: string;
    env?: Env;
    /** Overrides the config's `dotenv` for this connection (the CLI's --dotenv). */
    dotenvPath?: string;
    fetch?: typeof fetch;
    now?: () => number;
    log?: (line: string) => void;
    sleep?: (ms: number) => Promise<void>;
    /** The total time one request may take, retries included (default 30000); past it: network/TIMEOUT, exit 7. */
    timeoutMs?: number;
    /** Tries per request on a network error or an overloaded instance (default 4; 1 = never retry). */
    maxTries?: number;
    /** Cancels every request in flight and to come: network/ABORTED. */
    signal?: AbortSignal;
}
interface Common {
    period?: PeriodInput;
    hosts?: HostChoice;
}
export interface Harness {
    readonly website: {
        key: string;
        id: string;
        hostnames: readonly string[];
        timezone: string;
    };
    readonly profile: ProfileName;
    readonly credentialKind: ClientAuth["kind"];
    readonly instance: {
        flavor: "self-hosted" | "cloud";
        baseUrl: string;
    };
    readonly config: LoadedConfig;
    status(): Promise<StatusData>;
    segments(): Promise<SegmentsData>;
    /** `by` adds a series (day, week or month); `byDay: true` is `by: "day"`. `page`: one site path. */
    traffic(o?: Common & {
        by?: SeriesUnit;
        byDay?: boolean;
        page?: string;
        filter?: Filter;
    }): Promise<TrafficData>;
    pages(o?: Common & {
        kind?: "path" | "entry" | "exit";
        limit?: number;
        filter?: Filter;
    }): Promise<PagesData>;
    sources(o?: Common & {
        by?: Breakdown;
        limit?: number;
        page?: string;
        filter?: Filter;
    }): Promise<SourcesData>;
    events(o?: Common & {
        page?: string;
        filter?: Filter;
    }): Promise<EventsData>;
    eventProperties(o: Common & {
        event: string;
    }): Promise<EventPropertiesData>;
    eventValues(o: Common & {
        event: string;
    }): Promise<EventValuesData>;
    eventSeries(o?: Common & {
        unit?: SeriesUnit;
        page?: string;
        filter?: Filter;
    }): Promise<EventSeriesData>;
    eventsByPage(o?: Common & {
        limit?: number;
    }): Promise<EventsByPageData>;
    funnel(o?: Common & {
        name?: string;
        filter?: Filter;
    }): Promise<FunnelData>;
    orderedFunnel(o?: Common & {
        name?: string;
        steps?: string[];
        windowMinutes?: number;
        filter?: Filter;
    }): Promise<OrderedFunnelData>;
    goal(o: Common & {
        goal: {
            type: "path" | "event";
            value: string;
        };
        filter?: Filter;
    }): Promise<GoalData>;
    journeys(o?: Common & {
        steps?: number;
        startStep?: string;
        endStep?: string;
        filter?: Filter;
    }): Promise<JourneysData>;
    realtime(o?: {
        hosts?: HostChoice;
    }): Promise<RealtimeData>;
    privacy(o?: {
        period?: PeriodInput;
    }): Promise<PrivacyData>;
    /** Conversions credited to acquisition channels (attribution profile only; privacy_guard/PROFILE_REQUIRED otherwise). */
    attribution(o: Common & {
        conversion: {
            type: "path" | "event";
            value: string;
        };
        model?: "first-click" | "last-click";
    }): Promise<AttributionData>;
    /** The privacy flag of an answer (affected only when it used a capability the profile unlocks). */
    privacyFlag(affected?: boolean): PrivacyFlag;
    /** The credential's user (GET /api/me): throws auth/CREDENTIAL_REFUSED when the credential is refused. */
    whoami(): Promise<{
        username: string | null;
        role: string | null;
        isAdmin: boolean;
    }>;
    /** The instance's Umami version (detected once per connection: telemetry script, then probes); never throws. */
    umamiVersion(): Promise<UmamiVersion>;
}
export declare function connect(o?: ConnectOptions): Harness;
export declare const secretsOf: (h: Harness) => string[];
/** The privacy flag of a loaded config (the envelope's `privacy`): affected only when the answer used an unlocked capability. */
export declare function privacyFlagOf(loaded: LoadedConfig, affected?: boolean): PrivacyFlag;
/** The dated caveats of a website that fall inside a period, for one command. */
export declare function caveatsFor(w: Pick<WebsiteConfig, "caveats">, command: string, period: {
    current: {
        startAt: number;
        endAt: number;
    };
    previous: {
        startAt: number;
    };
} | null): {
    code: "caveat";
    message: string;
}[];
