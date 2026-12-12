/**
 * `connect()`: one website of one Umami instance, read through the guarded client under the config's privacy
 * profile. The CLI is a thin layer over this. A caller cannot pick a profile except through a validated config:
 * a supplied snapshot must be the frozen result of loadConfig().
 */

import { createAuth } from "../client/auth.js";
import { baseUrlOf } from "../client/flavor.js";
import { createUmamiClient, isCleartextRemote, type ClientAuth, type UmamiClient } from "../client/http.js";
import { checkedSnapshot, credentialEnv, loadConfig, processEnv, selectWebsite, tokenCacheFor, type Env } from "../config/load.js";
import { isCloud, type HarnessConfig, type LoadedConfig, type WebsiteConfig } from "../config/types.js";
import { ACKNOWLEDGEMENTS } from "../config/spec.js";
import { HarnessError, usageError } from "../errors.js";
import { docsUrl } from "../version.js";
import { nameFamilies, type NameFamilies } from "../privacy/names.js";
import { MIN_COUNT, PROFILES, type Profile, type ProfileName } from "../privacy/profiles.js";
import { refusePersonal } from "../privacy/personal.js";
import { suppressSmallCounts } from "../privacy/suppress.js";
import { detectVersion, type UmamiVersion } from "../client/detect.js";
import type {
  AttributionData, Breakdown, EventPropertiesData, EventSeriesData, EventsByPageData, EventsData, EventValuesData, FunnelData, GoalData, JourneysData, OrderedFunnelData,
  PagesData, PrivacyData, RealtimeData, SegmentsData, SourcesData, StatusData, TrafficData,
} from "../report/build.js";
import { BREAKDOWNS, isBreakdown, type SeriesUnit } from "../report/build.js";
import { readCatalogue } from "./catalogue/index.js";
import { periodOf, wholePastDays, type PeriodInput, type ResolvedPeriod } from "./period.js";
import {
  readAttribution, readEventProperties, readEvents, readEventSeries, readEventsByPage, readEventValues, readFunnel, readGoal, readJourneys, readOrderedFunnel, readPages,
  readPrivacy, readRealtime, readSegmentCandidates, readSegmentList, readSegments, readSources, readStatus, readTraffic, type WebsiteContext,
} from "./readers.js";
import { OPERATORS, buildScope, directFilters, pickSegment, type DirectFilter, type Hosts, type Scope } from "./segments.js";
import type { SegmentFilter } from "../privacy/guard.js";
import { PATH_STEP } from "../privacy/rules.js";

/** The unit of a series: `traffic --by`, `events --by`. */
export type { SeriesUnit };
const SERIES_UNITS: readonly string[] = ["day", "week", "month"];

/**
 * A page a read is restricted to (`--page`): one literal site path. Umami's filter matches it exactly, so a `*` would
 * match nothing; it is refused rather than answered with zeroes.
 */
export function pageFilter(page: string | undefined): SegmentFilter[] {
  if (page === undefined) return [];
  refusePersonal("--page", page);
  if (typeof page !== "string" || !PATH_STEP.test(page) || page.includes("*")) {
    throw usageError("BAD_VALUE", `--page takes one site path such as /pricing: no query string, comma or * (got "${String(page)}")`);
  }
  return [{ name: "path", operator: "eq", value: page }];
}
const seriesUnit = (u: unknown): SeriesUnit => {
  if (!SERIES_UNITS.includes(String(u))) throw usageError("BAD_VALUE", `a series is by day, week or month (got "${String(u)}")`);
  return u as SeriesUnit;
};

export type Filter = DirectFilter & { segment?: string };
export type HostChoice = "production" | "all";

/** How an answer relates to the privacy profile (the envelope's `privacy`, and `data.filter.privacy`). */
export interface PrivacyFlag {
  profile: ProfileName;
  widened: boolean;
  affected: boolean;
  unlocked: string[];
  config: string;
}

/** Breakdowns refused for privacy (exit 5), not as typos: too fine, or per visitor. */
const REFUSED_BREAKDOWNS = ["city", "region", "distinctid", "ip", "session", "sessions", "visitor", "visitors", "user", "users", "userid", "visitorid", "sessionid"];

/** A `sources` breakdown, or the refusal: privacy_guard for one that singles visitors out, usage for an unknown one. */
export function checkBreakdown(by: string): asserts by is Breakdown {
  if (isBreakdown(by)) return;
  if (REFUSED_BREAKDOWNS.includes(by.toLowerCase())) {
    throw new HarnessError({ kind: "privacy_guard", code: "BREAKDOWN_REFUSED", message: `sources --by ${by} is never offered: a breakdown that fine singles visitors out`, fix: "this is the answer, not a syntax error; country, device, browser, os and language are offered" });
  }
  throw usageError("BAD_VALUE", `sources --by ${by} is not a breakdown; choose one of ${Object.keys(BREAKDOWNS).join(", ")}`);
}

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
  readonly website: { key: string; id: string; hostnames: readonly string[]; timezone: string };
  readonly profile: ProfileName;
  readonly credentialKind: ClientAuth["kind"];
  readonly instance: { flavor: "self-hosted" | "cloud"; baseUrl: string };
  readonly config: LoadedConfig;
  status(): Promise<StatusData>;
  segments(): Promise<SegmentsData>;
  /** `by` adds a series (day, week or month); `byDay: true` is `by: "day"`. `page`: one site path. */
  traffic(o?: Common & { by?: SeriesUnit; byDay?: boolean; page?: string; filter?: Filter }): Promise<TrafficData>;
  pages(o?: Common & { kind?: "path" | "entry" | "exit"; limit?: number; filter?: Filter }): Promise<PagesData>;
  sources(o?: Common & { by?: Breakdown; limit?: number; page?: string; filter?: Filter }): Promise<SourcesData>;
  events(o?: Common & { page?: string; filter?: Filter }): Promise<EventsData>;
  eventProperties(o: Common & { event: string }): Promise<EventPropertiesData>;
  eventValues(o: Common & { event: string }): Promise<EventValuesData>;
  eventSeries(o?: Common & { unit?: SeriesUnit; page?: string; filter?: Filter }): Promise<EventSeriesData>;
  eventsByPage(o?: Common & { limit?: number }): Promise<EventsByPageData>;
  funnel(o?: Common & { name?: string; filter?: Filter }): Promise<FunnelData>;
  orderedFunnel(o?: Common & { name?: string; steps?: string[]; windowMinutes?: number; filter?: Filter }): Promise<OrderedFunnelData>;
  goal(o: Common & { goal: { type: "path" | "event"; value: string }; filter?: Filter }): Promise<GoalData>;
  journeys(o?: Common & { steps?: number; startStep?: string; endStep?: string; filter?: Filter }): Promise<JourneysData>;
  realtime(o?: { hosts?: HostChoice }): Promise<RealtimeData>;
  privacy(o?: { period?: PeriodInput }): Promise<PrivacyData>;
  /** Conversions credited to acquisition channels (attribution profile only; privacy_guard/PROFILE_REQUIRED otherwise). */
  attribution(o: Common & { conversion: { type: "path" | "event"; value: string }; model?: "first-click" | "last-click" }): Promise<AttributionData>;
  /** The privacy flag of an answer (affected only when it used a capability the profile unlocks). */
  privacyFlag(affected?: boolean): PrivacyFlag;
  /** The credential's user (GET /api/me): throws auth/CREDENTIAL_REFUSED when the credential is refused. */
  whoami(): Promise<{ username: string | null; role: string | null; isAdmin: boolean }>;
  /** The instance's Umami version (detected once per connection: telemetry script, then probes); never throws. */
  umamiVersion(): Promise<UmamiVersion>;
}

/** The options that restrict traffic by how visitors arrived, as the CLI names them. */
const FILTER_OPTIONS: Readonly<Record<keyof Filter, string>> = { segment: "--segment", referrer: "--referrer", utmSource: "--utm-source", utmMedium: "--utm-medium", utmCampaign: "--utm-campaign" };
const given = (f: Filter | undefined): (keyof Filter)[] => (f ? (Object.keys(FILTER_OPTIONS) as (keyof Filter)[]).filter((k) => f[k] !== undefined) : []);

/** The website-level view the readers need. */
const contextOf = (key: string, w: WebsiteConfig): WebsiteContext => ({ key, id: w.id, hostnames: w.hostnames, timezone: w.timezone, defaultDays: w.defaultDays, staleHours: w.staleHours });

export function connect(o: ConnectOptions = {}): Harness {
  const env = o.env ?? processEnv();
  if (o.timeoutMs !== undefined && !(Number.isSafeInteger(o.timeoutMs) && o.timeoutMs >= 1 && o.timeoutMs <= 600_000)) throw usageError("BAD_VALUE", "timeoutMs is a whole number of milliseconds, from 1 to 600000");
  if (o.maxTries !== undefined && !(Number.isSafeInteger(o.maxTries) && o.maxTries >= 1 && o.maxTries <= 10)) throw usageError("BAD_VALUE", "maxTries is a whole number from 1 to 10");
  const loaded: LoadedConfig = o.config
    ? checkedSnapshot(o.config)
    : loadConfig({ ...(o.cwd ? { cwd: o.cwd } : {}), ...(o.configPath ? { configPath: o.configPath } : {}), env });
  const config: HarnessConfig = loaded.config;
  const key = selectWebsite(config, o.website);
  const w = config.websites[key] as WebsiteConfig;
  const site = contextOf(key, w);
  const profileName = config.privacy.profile;
  const profile: Profile | undefined = PROFILES[profileName];
  if (!profile) throw new HarnessError({ kind: "config", code: "CONFIG_INVALID", message: `the privacy profile "${profileName}" is not available in this version of umami-harness`, fix: 'set privacy.profile to "strict"' });
  const minCount = Math.max(MIN_COUNT, config.privacy.minCount ?? MIN_COUNT);
  const names: NameFamilies = nameFamilies({ extraIdentifierNames: config.privacy.extraIdentifierNames, extraAcquisitionNames: config.privacy.extraAcquisitionNames });
  const cloud = isCloud(config.instance);
  const baseUrl = baseUrlOf(config.instance);
  const creds = credentialEnv(loaded, { env, ...(o.dotenvPath ? { dotenvPath: o.dotenvPath } : {}), ...(o.cwd ? { cwd: o.cwd } : {}) });
  const values = Object.fromEntries(Object.entries(creds.values).map(([k, v]) => [k, v.value]));
  const log = o.log ?? (() => {});
  const auth = createAuth({ values, names: config.credentials, baseUrl, cloud, cacheFile: () => tokenCacheFor(loaded, env), warn: log, ...(o.now ? { now: o.now } : {}) });
  let client: UmamiClient | null = null;
  const theClient = (): UmamiClient =>
    (client ??= createUmamiClient({
      baseUrl, flavor: cloud ? "cloud" : "self-hosted", websiteId: w.id, auth, profile, valueProperties: w.events.valueProperties, names,
      journeyMinVisits: config.privacy.journeyMinVisits, minCount, env, log,
      ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.sleep ? { sleep: o.sleep } : {}), ...(o.now ? { now: o.now } : {}),
      ...(o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}), ...(o.maxTries !== undefined ? { maxTries: o.maxTries } : {}), ...(o.signal ? { signal: o.signal } : {}),
    }));
  const now = (): number => (o.now ?? Date.now)();
  let version: Promise<UmamiVersion> | null = null;
  const umamiVersion = (): Promise<UmamiVersion> =>
    (version ??= detectVersion(theClient(), { now }).catch((): UmamiVersion => ({ value: "unknown", source: "unknown" })));

  const flag = (affected = false): PrivacyFlag => ({ profile: profileName, widened: profileName !== "strict", affected, unlocked: [...profile.unlocked], config: loaded.display });
  const enabled = (command: string): void => {
    if (config.privacy.disabledCommands.includes(command)) {
      throw new HarnessError({ kind: "privacy_guard", code: "COMMAND_DISABLED", message: `${command} is disabled by privacy.disabledCommands in ${loaded.display}`, fix: "a refusal is the answer: this project chose not to offer it" });
    }
  };
  const period = (p: PeriodInput | undefined): ResolvedPeriod => periodOf(p, { now: now(), tz: w.timezone, defaultDays: w.defaultDays });
  /** The period of an answer restricted by how visitors arrived: whole past local days (no differencing below a day). */
  const joinedPeriod = (p: PeriodInput | undefined, f: Filter | undefined): ResolvedPeriod => (given(f).length ? wholePastDays(period(p), { now: now(), tz: w.timezone }) : period(p));
  /** A form without a previous period refuses compare, as the CLI does (it would be silently ignored). */
  const noCompare = (p: PeriodInput | undefined, form: string): void => {
    if ((p as { compare?: unknown } | undefined)?.compare !== undefined) throw usageError("OPTION_NOT_APPLICABLE", `compare does not apply to ${form}: it has no previous period`);
  };
  const hostsOf = (h: HostChoice | undefined): Hosts => (h === "all" || !w.hostnames.length ? "all" : w.hostnames);
  /**
   * A filter on an answer about events joins events to how visitors arrived. Under strict: refused before any
   * request. Under attribution: allowed (on the list and --by day forms only), and the answer's small counts are
   * withheld.
   */
  const noAcquisition = (command: string, f: Filter | undefined, refusedForm?: string): void => {
    const keys = given(f);
    if (!keys.length) return;
    const opts = keys.map((k) => FILTER_OPTIONS[k]).join(", ");
    if (profile.name !== "strict" && !refusedForm) return;
    throw new HarnessError({
      kind: "privacy_guard", code: "EVENTS_WITH_ACQUISITION",
      message: `${command}${refusedForm ? ` ${refusedForm}` : ""} restricted by ${opts} would join events to how visitors arrived${refusedForm ? `, which even the "${profile.name}" profile does not offer` : ""}`,
      fix: refusedForm ? `drop ${refusedForm}, or ${opts}` : `read that audience's traffic with traffic, pages or sources (${opts} works there)`,
    });
  };
  /** An answer restricted by acquisition under a wider profile: small counts withheld, flagged as affected. */
  const affected = <T extends object>(data: T): T => {
    // Use the scope actually sent. A caller can mutate its input during an awaited request.
    if (!("filter" in data)) return data;
    const out = suppressSmallCounts(data, minCount) as T & { filter?: object; meaning?: unknown; note?: unknown };
    if (typeof out.note === "string") out.note = out.note.replace(/; never broken down by source$/, "; restricted by the filter above");
    if (typeof out.meaning === "string") out.meaning = out.meaning.replace(/; never by source$/, "; restricted by the filter above").replace(/; aggregate, never by source\)/, "; aggregate, restricted by the filter above)");
    return { ...out, ...(out.filter ? { filter: { ...out.filter, privacy: flag(true) } } : {}), privacy: flag(true) };
  };
  const scopeOf = async (f: Filter | undefined, hosts: Hosts, page?: string): Promise<Scope | null> => {
    const onPage = pageFilter(page);
    if (!given(f).length && !onPage.length) return null;
    const direct = [...onPage, ...(f && given(f).length ? directFilters(f) : [])]; // checked before any request
    let segment: ReturnType<typeof pickSegment> | null = null;
    if (f?.segment !== undefined) {
      const ref = f.segment;
      let { segments, searched } = await readSegmentCandidates(theClient(), ref);
      const want = ref.trim().toLowerCase();
      if (searched && !segments.some((s) => String(s.name ?? "").trim().toLowerCase() === want)) {
        // Not found by name: the whole listing, if Umami serves it whole, names what exists.
        try {
          segments = await readSegmentList(theClient());
          searched = false;
        } catch {
          // keep the search answer
        }
      }
      segment = pickSegment(segments, ref, profile.segmentFields, { searched });
    }
    return buildScope({ segment, direct, hosts });
  };
  /**
   * The scope of an answer joined to acquisition (attribution profile). One value per filter, equals only: a list
   * (`--utm-source alpha,beta`) or a negation (a segment's "is not" / "does not contain") would let a suppressed
   * count be derived by subtracting two answers that are each over the floor.
   */
  const joinedScopeOf = async (f: Filter | undefined, hosts: Hosts): Promise<Scope | null> => {
    const listRefused = (what: string): HarnessError => new HarnessError({
      kind: "privacy_guard", code: "FILTER_LIST_REFUSED",
      message: `${what} on an answer joined to how visitors arrived: subtracting such answers would reveal the small counts they withhold`,
      fix: "a refusal is the answer: filter on one value at a time",
    });
    const values = (v: string | readonly string[] | undefined): string[] => (v === undefined ? [] : (Array.isArray(v) ? v : String(v).split(",")).map((x) => String(x).trim()).filter(Boolean));
    for (const k of ["referrer", "utmSource", "utmMedium", "utmCampaign"] as const) {
      if (values(f?.[k]).length > 1) throw listRefused(`${FILTER_OPTIONS[k]} with more than one value`);
    }
    const scope = await scopeOf(f, hosts);
    const seg = scope?.description.segment;
    if (seg) {
      if (seg.match === "any" && seg.filters.length > 1) throw listRefused(`the segment "${String(seg.name)}", which matches any of several filters,`);
      const bad = seg.filters.find((x) => x.operator !== "eq" || x.value.includes(","));
      if (bad) throw listRefused(`the segment "${String(seg.name)}" (its ${bad.name} filter is "${OPERATORS[bad.operator] ?? bad.operator}" or a list)`);
    }
    return scope;
  };
  const withFlag = <T extends { filter?: object }>(data: T): T => (data.filter ? { ...data, filter: { ...data.filter, privacy: flag(false) } } : data);
  const funnelOf = (name: string | undefined) => {
    const keys = Object.keys(w.funnels);
    const k = name ?? w.defaultFunnel ?? (keys.length === 1 ? keys[0] : undefined);
    if (k === undefined) {
      throw usageError(keys.length ? "MISSING_OPTION" : "UNKNOWN_FUNNEL", keys.length ? `several funnels are configured (${keys.join(", ")}): pass --name` : `no funnel is configured for website "${key}"`, keys.length ? undefined : `add one under websites.${key}.funnels in ${loaded.display}, or run an ad-hoc one: funnel --ordered --steps path:/a,event:b`);
    }
    const f = w.funnels[k];
    if (!f) throw usageError("UNKNOWN_FUNNEL", `no funnel "${k}" for website "${key}" (funnels: ${keys.join(", ") || "none"})`, `add it under websites.${key}.funnels in ${loaded.display}`);
    return { key: k, funnel: f };
  };

  const harness: Harness = Object.freeze({
    website: Object.freeze({ key, id: w.id, hostnames: Object.freeze([...w.hostnames]), timezone: w.timezone }),
    profile: profileName,
    credentialKind: auth.kind,
    instance: Object.freeze({ flavor: cloud ? ("cloud" as const) : ("self-hosted" as const), baseUrl }),
    config: loaded,
    privacyFlag: flag,
    umamiVersion,
    async whoami() {
      const me = (await theClient().get("/api/me")) as { user?: { username?: string; role?: string; isAdmin?: boolean } } | null;
      return { username: me?.user?.username ?? null, role: me?.user?.role ?? null, isAdmin: Boolean(me?.user?.isAdmin) };
    },

    async status() {
      enabled("status");
      const data = await readStatus(theClient(), { now: now(), credentialKind: auth.kind, website: site, configuredIds: Object.values(config.websites).map((x) => x.id), fixHints: w.fixHints });
      const extra: typeof data.findings = [];
      if (isCleartextRemote(baseUrl)) extra.push({
        code: "instance_cleartext", severity: "attention",
        message: `instance.url is plain http:// to another host (${baseUrl}): the ${auth.kind === "password" ? "password and token" : "API key"} cross the network unencrypted`,
        suggestion: "serve Umami over https:// and change instance.url",
      });
      if (profile.name !== "strict") extra.push({
        code: "privacy_profile_widened", severity: "attention",
        message: `the "${profile.name}" privacy profile is active (${loaded.display}): it unlocks ${profile.unlocked.join(", ")}; answers that use it are flagged and their small counts withheld`,
        suggestion: 'keep it only if the site\'s consent covers it; "privacy": { "profile": "strict" } turns it off',
      });
      return extra.length ? { ...data, findings: [...data.findings, ...extra] } : data;
    },
    async segments() {
      enabled("segments");
      return readSegments(theClient(), profile);
    },
    async traffic(x = {}) {
      enabled("traffic");
      const by = x.by !== undefined ? seriesUnit(x.by) : x.byDay ? "day" : null;
      const p = period(x.period);
      const hosts = hostsOf(x.hosts);
      const data = withFlag(await readTraffic(theClient(), { period: p, hosts, scope: await scopeOf(x.filter, hosts, x.page), by, tz: w.timezone }));
      return x.page !== undefined ? { ...data, page: x.page } : data;
    },
    async pages(x = {}) {
      enabled("pages");
      const kind = x.kind ?? "path";
      if (!["path", "entry", "exit"].includes(kind)) throw usageError("BAD_VALUE", "pages kind must be path, entry or exit");
      const p = period(x.period);
      const hosts = hostsOf(x.hosts);
      return withFlag(await readPages(theClient(), { period: p, hosts, scope: await scopeOf(x.filter, hosts), kind, limit: x.limit ?? 20 }));
    },
    async sources(x = {}) {
      enabled("sources");
      if (x.by != null) checkBreakdown(x.by as string); // the library's callers are not type-checked at run time
      const p = period(x.period);
      const hosts = hostsOf(x.hosts);
      const data = withFlag(await readSources(theClient(), { period: p, hosts, scope: await scopeOf(x.filter, hosts, x.page), by: x.by ?? null, limit: x.limit ?? 10 }));
      return x.page !== undefined ? { ...data, page: x.page } : data;
    },
    async events(x = {}) {
      enabled("events");
      const filter = x.filter && { ...x.filter };
      noAcquisition("events", filter, x.page !== undefined ? "--page" : undefined);
      pageFilter(x.page);
      const p = joinedPeriod(x.period, filter);
      const hosts = hostsOf(x.hosts);
      const cat = await readCatalogue(w.events.catalogue, loaded.root);
      return affected(await readEvents(theClient(), { period: p, hosts, scope: await joinedScopeOf(filter, hosts), catalogue: cat.names, catalogueKind: cat.kind, rules: w.events, page: x.page ?? null }));
    },
    async eventProperties(x) {
      enabled("events");
      refusePersonal("--event", x.event, "name");
      return readEventProperties(theClient(), { period: period(x.period), hosts: hostsOf(x.hosts), event: x.event });
    },
    async eventValues(x) {
      enabled("events");
      refusePersonal("--event", x.event, "name");
      return readEventValues(theClient(), { period: period(x.period), hosts: hostsOf(x.hosts), event: x.event, valueProperties: w.events.valueProperties, names });
    },
    async eventSeries(x = {}) {
      enabled("events");
      noCompare(x.period, "eventSeries()");
      const filter = x.filter && { ...x.filter };
      const unit = x.unit !== undefined ? seriesUnit(x.unit) : "day";
      noAcquisition(`events --by ${unit}`, filter, x.page !== undefined ? "--page" : undefined);
      pageFilter(x.page);
      const hosts = hostsOf(x.hosts);
      return affected(await readEventSeries(theClient(), { period: joinedPeriod(x.period, filter), hosts, scope: await joinedScopeOf(filter, hosts), tz: w.timezone, page: x.page ?? null, unit }));
    },
    async eventsByPage(x = {}) {
      enabled("events");
      noCompare(x.period, "eventsByPage()");
      return readEventsByPage(theClient(), { period: period(x.period), hosts: hostsOf(x.hosts), limit: x.limit ?? 10 });
    },
    async funnel(x = {}) {
      enabled("funnel");
      const filter = x.filter && { ...x.filter };
      noAcquisition("funnel", filter);
      const { key: k, funnel } = funnelOf(x.name);
      if (!funnel.aggregate) throw usageError("MISSING_OPTION", `the funnel "${k}" has no aggregate form (only ordered): pass --ordered`);
      const p = joinedPeriod(x.period, filter);
      const hosts = hostsOf(x.hosts);
      return affected(await readFunnel(theClient(), { period: p, hosts, scope: await joinedScopeOf(filter, hosts), funnel: { label: funnel.label, ...funnel.aggregate } }));
    },
    async orderedFunnel(x = {}) {
      enabled("funnel");
      noCompare(x.period, "orderedFunnel()");
      const filter = x.filter && { ...x.filter };
      noAcquisition("funnel", filter);
      let steps = x.steps;
      let windowMinutes = x.windowMinutes;
      let name: string | null = null;
      if (!steps) {
        const { key: k, funnel } = funnelOf(x.name);
        if (!funnel.ordered) throw usageError("MISSING_OPTION", `the funnel "${k}" has no ordered form: add websites.${key}.funnels.${k}.ordered, or pass --steps`);
        steps = funnel.ordered.steps;
        windowMinutes ??= funnel.ordered.windowMinutes;
        name = funnel.label;
      }
      const hosts = hostsOf(x.hosts);
      return affected(await readOrderedFunnel(theClient(), { period: joinedPeriod(x.period, filter), hosts, scope: await joinedScopeOf(filter, hosts), steps, windowMinutes: windowMinutes ?? 60, name }));
    },
    async goal(x) {
      enabled("goal");
      const filter = x.filter && { ...x.filter };
      noAcquisition("goal", filter);
      const hosts = hostsOf(x.hosts);
      return affected(await readGoal(theClient(), { period: joinedPeriod(x.period, filter), hosts, scope: await joinedScopeOf(filter, hosts), goal: x.goal }));
    },
    async journeys(x = {}) {
      enabled("journeys");
      const filter = x.filter && { ...x.filter };
      noAcquisition("journeys", filter);
      const hosts = hostsOf(x.hosts);
      return affected(await readJourneys(theClient(), { period: joinedPeriod(x.period, filter), hosts, scope: await joinedScopeOf(filter, hosts), steps: x.steps ?? 4, startStep: x.startStep ?? null, endStep: x.endStep ?? null }));
    },
    async realtime(x = {}) {
      enabled("realtime");
      return readRealtime(theClient(), { hosts: hostsOf(x.hosts), tz: w.timezone });
    },
    async privacy(x = {}) {
      enabled("privacy");
      const p = x.period === undefined ? null : period(x.period);
      return readPrivacy(theClient(), { period: p, now: now(), website: site, names, ...(w.fixHints.privacy ? { fixHint: w.fixHints.privacy } : {}), ...(w.fixHints.tracker ? { trackerHint: w.fixHints.tracker } : {}) });
    },
    async attribution(x) {
      enabled("attribution");
      if (profile.name !== "attribution") {
        throw new HarnessError({
          kind: "privacy_guard", code: "PROFILE_REQUIRED",
          message: "attribution joins conversions to how visitors arrived: it needs the \"attribution\" privacy profile",
          fix: `only the project owner can enable it, in ${loaded.display}: "privacy": { "profile": "attribution", "acknowledge": "${ACKNOWLEDGEMENTS.attribution}" } (${docsUrl("docs/privacy.md", "the-attribution-profile-opt-in")} says what it unlocks; it may need consent)`,
        });
      }
      const hosts = hostsOf(x.hosts);
      const data = await readAttribution(theClient(), { period: wholePastDays(period(x.period), { now: now(), tz: w.timezone }), hosts, conversion: x.conversion, model: x.model ?? "last-click" });
      return { ...data, privacy: flag(true) };
    },
  } satisfies Harness);
  SECRETS.set(harness, () => auth.secrets());
  return harness;
}

/** The secrets a harness uses, for the CLI's output scrubbing only. Not exported by the package. */
const SECRETS = new WeakMap<Harness, () => string[]>();
export const secretsOf = (h: Harness): string[] => SECRETS.get(h)?.() ?? [];

/** The privacy flag of a loaded config (the envelope's `privacy`): affected only when the answer used an unlocked capability. */
export function privacyFlagOf(loaded: LoadedConfig, affected = false): PrivacyFlag {
  const name = loaded.config.privacy.profile;
  return { profile: name, widened: name !== "strict", affected, unlocked: [...(PROFILES[name]?.unlocked ?? [])], config: loaded.display };
}

/** The dated caveats of a website that fall inside a period, for one command. */
export function caveatsFor(w: Pick<WebsiteConfig, "caveats">, command: string, period: { current: { startAt: number; endAt: number }; previous: { startAt: number } } | null): { code: "caveat"; message: string }[] {
  if (!period) return [];
  return w.caveats
    .filter((c) => c.commands.includes(command))
    .filter((c) => {
      const t = Date.parse(c.at);
      return t >= period.previous.startAt && t <= period.current.endAt;
    })
    .map((c) => ({ code: "caveat" as const, message: `${c.at.slice(0, 10)}: ${c.text}` }));
}
