export { HARNESS_VERSION, SUPPORTED_UMAMI, ENVELOPE_SCHEMA } from "./version.js";
export { HarnessError, EXIT_CODES, ERROR_CODES } from "./errors.js";
export type { ErrorKind } from "./errors.js";
export { resolvePeriod, localDate, startOfDay } from "./core/period.js";
export type { PeriodInput, ResolvedPeriod, Range } from "./core/period.js";
export { checkRequest, sanitizeResponse } from "./privacy/guard.js";
export { PROFILES } from "./privacy/profiles.js";
export type { Profile, ProfileName, Endpoint } from "./privacy/profiles.js";
export { isIdentifierLike, isAcquisitionLike } from "./privacy/names.js";
export { looksPersonal, WITHHELD } from "./privacy/personal.js";
export { loadConfig, credentialEnv, selectWebsite } from "./config/load.js";
export { validateConfig } from "./config/validate.js";
export type { HarnessConfig, LoadedConfig, WebsiteConfig, CatalogueSource } from "./config/types.js";
export { readCatalogue, parseTsObjectCatalogue } from "./core/catalogue/index.js";
export { run, main } from "./cli/main.js";
export { connect, caveatsFor } from "./core/harness.js";
export type { Harness, ConnectOptions, Filter, HostChoice, PrivacyFlag } from "./core/harness.js";
export { createUmamiClient, scrub } from "./client/http.js";
export type { UmamiClient, ClientOptions } from "./client/http.js";
export { detectVersion, versionVerdict } from "./client/detect.js";
export type { UmamiVersion } from "./client/detect.js";
export { BREAKDOWNS, TRAFFIC_MEANING } from "./report/build.js";
export type {
  Breakdown, Finding, FilterInfo, PeriodOut, StatusData, SegmentsData, TrafficData, PagesData, SourcesData, EventsData, EventPropertiesData, EventValuesData,
  EventSeriesData, EventsByPageData, FunnelData, OrderedFunnelData, GoalData, JourneysData, RealtimeData, PrivacyData,
} from "./report/build.js";
export type { CliDeps } from "./cli/run.js";
