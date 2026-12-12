/** Report objects → text. Pure. The JSON shapes are the report objects themselves (docs/json-output.md). */
import type { AttributionData, EventPropertiesData, EventSeriesData, EventsByPageData, EventsData, EventValuesData, FilterInfo, Finding, FunnelData, GoalData, JourneysData, OrderedFunnelData, PagesData, PrivacyData, RealtimeData, SegmentsData, SourcesData, StatusData, TrafficData } from "./build.js";
export declare function renderTraffic(t: TrafficData, o?: {
    tz?: string;
}): string;
export declare function renderPages(p: PagesData): string;
export declare function renderSources(s: SourcesData): string;
export declare function renderEvents(e: EventsData, o?: {
    fixHint?: string;
}): string;
export declare function renderEventProperties(p: EventPropertiesData): string;
/** Text: one column per day up to 14 days, else per 7-day block from the period's first day (the last may be shorter). */
export declare function renderEventSeries(s: EventSeriesData): string;
export declare function renderEventsByPage(r: EventsByPageData): string;
export declare function renderEventValues(r: EventValuesData): string;
export declare function renderFunnel(f: FunnelData): string;
export declare function renderOrderedFunnel(f: OrderedFunnelData): string;
export declare function renderGoal(g: GoalData): string;
export declare function renderJourneys(j: JourneysData): string;
export declare function renderRealtime(r: RealtimeData): string;
export declare const renderFindings: (findings: readonly Finding[], { infoFixes }?: {
    infoFixes?: boolean | undefined;
}) => string[];
/** "sees at least N website(s)" or "sees UNKNOWN website(s) (…)"; least privilege only when the listing proves it (doctor's rule). */
export declare function visibilityText(websites: StatusData["websites"]): string;
export declare function renderStatus(s: StatusData): string;
export declare function renderPrivacy(p: PrivacyData): string;
export declare function renderSegments(r: SegmentsData): string;
/** The lines that head a filtered traffic answer (null when unfiltered). */
export declare function renderFilter(filter: FilterInfo | undefined): string | null;
export declare function renderAttribution(a: AttributionData): string;
