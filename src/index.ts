/**
 * The library surface. Pinned by test/exports.test.ts: a new export is a conscious change. There is no way to
 * hand the guard a profile, rules or name families: the only way in is `connect()`, which reads a validated
 * config (accepting only loadConfig snapshots).
 */
export { HARNESS_VERSION, SUPPORTED_UMAMI, ENVELOPE_SCHEMA } from "./version.js";
export { HarnessError, EXIT_CODES, ERROR_CODES } from "./errors.js";
export type { ErrorKind } from "./errors.js";
export { resolvePeriod, localDate, startOfDay } from "./core/period.js";
export type { PeriodInput, ResolvedPeriod, Range, Compare, CalendarUnit } from "./core/period.js";
export { checkRequest, sanitizeResponse } from "./privacy/guard.js";
export { PROFILES } from "./privacy/profiles.js";
export type { Profile, ProfileName, Endpoint } from "./privacy/profiles.js";
export { isIdentifierLike, isAcquisitionLike } from "./privacy/names.js";
export { looksPersonal, WITHHELD } from "./privacy/personal.js";
export { loadConfig } from "./config/load.js";
export { validateConfig } from "./config/validate.js";
export type { HarnessConfig, LoadedConfig, WebsiteConfig, CatalogueSource } from "./config/types.js";
export { readCatalogue, parseTsObjectCatalogue } from "./core/catalogue/index.js";
export { run, main } from "./cli/main.js";
export { connect } from "./core/harness.js";
export type { Harness, ConnectOptions, Filter, HostChoice, PrivacyFlag, SeriesUnit } from "./core/harness.js";
export { BREAKDOWNS, TRAFFIC_MEANING } from "./report/build.js";
export type {
  AttributionData, Breakdown, Finding, FilterInfo, PeriodOut, SeriesPoint, StatusData, SegmentsData, TrafficData, PagesData, SourcesData, EventsData, EventPropertiesData, EventValuesData,
  EventSeriesData, EventsByPageData, FunnelData, OrderedFunnelData, GoalData, JourneysData, RealtimeData, PrivacyData,
} from "./report/build.js";
