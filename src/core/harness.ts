/**
 * `connect()`: one website of one Umami instance, read through the guarded client under the config's privacy
 * profile. The CLI is a thin layer over this. A caller cannot pick a profile except through a validated config:
 * a config passed in is validated again.
 */

import { createAuth } from "../client/auth.js";
import { baseUrlOf } from "../client/flavor.js";
import { createUmamiClient, type ClientAuth, type UmamiClient } from "../client/http.js";
import { credentialEnv, loadConfig, processEnv, selectWebsite, tokenCacheFor, type Env } from "../config/load.js";
import { isCloud, type HarnessConfig, type LoadedConfig, type WebsiteConfig } from "../config/types.js";
import { validateConfig } from "../config/validate.js";
import { HarnessError, usageError } from "../errors.js";
import { nameFamilies, type NameFamilies } from "../privacy/names.js";
import { PROFILES, type Profile, type ProfileName } from "../privacy/profiles.js";
import type {
  Breakdown, EventPropertiesData, EventSeriesData, EventsByPageData, EventsData, EventValuesData, FunnelData, GoalData, JourneysData, OrderedFunnelData,
  PagesData, PrivacyData, RealtimeData, SegmentsData, SourcesData, StatusData, TrafficData,
} from "../report/build.js";
import { readCatalogue } from "./catalogue/index.js";
import { periodOf, type PeriodInput, type ResolvedPeriod } from "./period.js";
import {
  readEventProperties, readEvents, readEventSeries, readEventsByPage, readEventValues, readFunnel, readGoal, readJourneys, readOrderedFunnel, readPages,
  readPrivacy, readRealtime, readSegmentList, readSegments, readSources, readStatus, readTraffic, type WebsiteContext,
} from "./readers.js";
import { buildScope, directFilters, pickSegment, type Hosts, type Scope } from "./segments.js";

export type Filter = { segment?: string; referrer?: string[] | string; utmSource?: string[] | string };
export type HostChoice = "production" | "all";

/** How an answer relates to the privacy profile (the envelope's `privacy`, and `data.filter.privacy`). */
export interface PrivacyFlag {
  profile: ProfileName;
  widened: boolean;
  affected: boolean;
  unlocked: string[];
  config: string;
}

export interface ConnectOptions {
  cwd?: string;
  configPath?: string;
  config?: LoadedConfig;
  website?: string;
  env?: Env;
  /** Overrides the config's `dotenv` for this connection (the CLI's --dotenv). */
  dotenvPath?: string;
  fetch?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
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
  traffic(o?: Common & { byDay?: boolean; filter?: Filter }): Promise<TrafficData>;
  pages(o?: Common & { kind?: "path" | "entry" | "exit"; limit?: number; filter?: Filter }): Promise<PagesData>;
  sources(o?: Common & { by?: Breakdown; limit?: number; filter?: Filter }): Promise<SourcesData>;
  events(o?: Common & { page?: string; filter?: Filter }): Promise<EventsData>;
  eventProperties(o: Common & { event: string }): Promise<EventPropertiesData>;
  eventValues(o: Common & { event: string }): Promise<EventValuesData>;
  eventSeries(o?: Common & { page?: string; filter?: Filter }): Promise<EventSeriesData>;
  eventsByPage(o?: Common & { limit?: number }): Promise<EventsByPageData>;
  funnel(o?: Common & { name?: string; filter?: Filter }): Promise<FunnelData>;
  orderedFunnel(o?: Common & { name?: string; steps?: string[]; windowMinutes?: number; filter?: Filter }): Promise<OrderedFunnelData>;
  goal(o: Common & { goal: { type: "path" | "event"; value: string }; filter?: Filter }): Promise<GoalData>;
  journeys(o?: Common & { steps?: number; startStep?: string; endStep?: string; filter?: Filter }): Promise<JourneysData>;
  realtime(o?: { hosts?: HostChoice }): Promise<RealtimeData>;
  privacy(o?: { period?: PeriodInput }): Promise<PrivacyData>;
  /** The privacy flag of an answer (affected only when it used a capability the profile unlocks). */
  privacyFlag(affected?: boolean): PrivacyFlag;
  /** The secrets in use (for scrubbing output); never print them. */
  secrets(): string[];
  /** The credential's user (GET /api/me): throws auth/CREDENTIAL_REFUSED when the credential is refused. */
  whoami(): Promise<{ username: string | null; role: string | null; isAdmin: boolean }>;
}

/** The options that restrict traffic by how visitors arrived, as the CLI names them. */
const FILTER_OPTIONS: Readonly<Record<keyof Filter, string>> = { segment: "--segment", referrer: "--referrer", utmSource: "--utm-source" };
const given = (f: Filter | undefined): (keyof Filter)[] => (f ? (Object.keys(FILTER_OPTIONS) as (keyof Filter)[]).filter((k) => f[k] !== undefined) : []);

/** The website-level view the readers need. */
const contextOf = (key: string, w: WebsiteConfig): WebsiteContext => ({ key, id: w.id, hostnames: w.hostnames, timezone: w.timezone, defaultDays: w.defaultDays, staleHours: w.staleHours });

export function connect(o: ConnectOptions = {}): Harness {
  const env = o.env ?? processEnv();
  const loaded: LoadedConfig = o.config
    ? Object.freeze({ ...o.config, config: validateConfig(o.config.config, o.config.display) })
    : loadConfig({ ...(o.cwd ? { cwd: o.cwd } : {}), ...(o.configPath ? { configPath: o.configPath } : {}), env });
  const config: HarnessConfig = loaded.config;
  const key = selectWebsite(config, o.website);
  const w = config.websites[key] as WebsiteConfig;
  const site = contextOf(key, w);
  const profileName = config.privacy.profile;
  const profile: Profile | undefined = PROFILES[profileName];
  if (!profile) throw new HarnessError({ kind: "config", code: "CONFIG_INVALID", message: `the privacy profile "${profileName}" is not available in this version of umami-harness`, fix: 'set privacy.profile to "strict"' });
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
      journeyMinVisits: config.privacy.journeyMinVisits, env, log,
      ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.sleep ? { sleep: o.sleep } : {}), ...(o.now ? { now: o.now } : {}),
    }));
  const now = (): number => (o.now ?? Date.now)();

  const flag = (affected = false): PrivacyFlag => privacyFlagOf(loaded, affected);
  const enabled = (command: string): void => {
    if (config.privacy.disabledCommands.includes(command)) {
      throw new HarnessError({ kind: "privacy_guard", code: "COMMAND_DISABLED", message: `${command} is disabled by privacy.disabledCommands in ${loaded.display}`, fix: "a refusal is the answer: this project chose not to offer it" });
    }
  };
  const period = (p: PeriodInput | undefined): ResolvedPeriod => periodOf(p, { now: now(), tz: w.timezone, defaultDays: w.defaultDays });
  const hostsOf = (h: HostChoice | undefined): Hosts => (h === "all" || !w.hostnames.length ? "all" : w.hostnames);
  /** A filter on an answer about events joins events to how visitors arrived: refused before any request. */
  const noAcquisition = (command: string, f: Filter | undefined): void => {
    const keys = given(f);
    if (!keys.length) return;
    const opts = keys.map((k) => FILTER_OPTIONS[k]).join(", ");
    throw new HarnessError({
      kind: "privacy_guard", code: "EVENTS_WITH_ACQUISITION",
      message: `${command} restricted by ${opts} would join events to how visitors arrived`,
      fix: `read that audience's traffic with traffic, pages or sources (${opts} works there)`,
    });
  };
  const scopeOf = async (f: Filter | undefined, hosts: Hosts): Promise<Scope | null> => {
    if (!given(f).length || !f) return null;
    const direct = directFilters({ referrer: f.referrer, utmSource: f.utmSource }); // checked before any request
    const segment = f.segment !== undefined ? pickSegment(await readSegmentList(theClient()), f.segment, profile.segmentFields) : null;
    return buildScope({ segment, direct, hosts });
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

  return Object.freeze({
    website: Object.freeze({ key, id: w.id, hostnames: Object.freeze([...w.hostnames]), timezone: w.timezone }),
    profile: profileName,
    credentialKind: auth.kind,
    instance: Object.freeze({ flavor: cloud ? ("cloud" as const) : ("self-hosted" as const), baseUrl }),
    config: loaded,
    privacyFlag: flag,
    secrets: () => auth.secrets(),
    async whoami() {
      const me = (await theClient().get("/api/me")) as { user?: { username?: string; role?: string; isAdmin?: boolean } } | null;
      return { username: me?.user?.username ?? null, role: me?.user?.role ?? null, isAdmin: Boolean(me?.user?.isAdmin) };
    },

    async status() {
      enabled("status");
      return readStatus(theClient(), { now: now(), credentialKind: auth.kind, website: site, configuredIds: Object.values(config.websites).map((x) => x.id), fixHints: w.fixHints });
    },
    async segments() {
      enabled("segments");
      return readSegments(theClient(), profile);
    },
    async traffic(x = {}) {
      enabled("traffic");
      const p = period(x.period);
      const hosts = hostsOf(x.hosts);
      return withFlag(await readTraffic(theClient(), { period: p, hosts, scope: await scopeOf(x.filter, hosts), byDay: x.byDay ?? false, tz: w.timezone }));
    },
    async pages(x = {}) {
      enabled("pages");
      const p = period(x.period);
      const hosts = hostsOf(x.hosts);
      return withFlag(await readPages(theClient(), { period: p, hosts, scope: await scopeOf(x.filter, hosts), kind: x.kind ?? "path", limit: x.limit ?? 20 }));
    },
    async sources(x = {}) {
      enabled("sources");
      const p = period(x.period);
      const hosts = hostsOf(x.hosts);
      return withFlag(await readSources(theClient(), { period: p, hosts, scope: await scopeOf(x.filter, hosts), by: x.by ?? null, limit: x.limit ?? 10 }));
    },
    async events(x = {}) {
      enabled("events");
      noAcquisition("events", x.filter);
      const p = period(x.period);
      const cat = await readCatalogue(w.events.catalogue, loaded.root);
      return readEvents(theClient(), { period: p, hosts: hostsOf(x.hosts), catalogue: cat.names, catalogueKind: cat.kind, rules: w.events, page: x.page ?? null });
    },
    async eventProperties(x) {
      enabled("events");
      return readEventProperties(theClient(), { period: period(x.period), hosts: hostsOf(x.hosts), event: x.event });
    },
    async eventValues(x) {
      enabled("events");
      return readEventValues(theClient(), { period: period(x.period), hosts: hostsOf(x.hosts), event: x.event, valueProperties: w.events.valueProperties, names });
    },
    async eventSeries(x = {}) {
      enabled("events");
      noAcquisition("events", x.filter);
      return readEventSeries(theClient(), { period: period(x.period), hosts: hostsOf(x.hosts), tz: w.timezone, page: x.page ?? null });
    },
    async eventsByPage(x = {}) {
      enabled("events");
      return readEventsByPage(theClient(), { period: period(x.period), hosts: hostsOf(x.hosts), limit: x.limit ?? 10 });
    },
    async funnel(x = {}) {
      enabled("funnel");
      noAcquisition("funnel", x.filter);
      const { key: k, funnel } = funnelOf(x.name);
      if (!funnel.aggregate) throw usageError("MISSING_OPTION", `the funnel "${k}" has no aggregate form (only ordered): pass --ordered`);
      const p = period(x.period);
      return readFunnel(theClient(), { period: p, hosts: hostsOf(x.hosts), funnel: { label: funnel.label, ...funnel.aggregate } });
    },
    async orderedFunnel(x = {}) {
      enabled("funnel");
      noAcquisition("funnel", x.filter);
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
      return readOrderedFunnel(theClient(), { period: period(x.period), hosts: hostsOf(x.hosts), steps, windowMinutes: windowMinutes ?? 60, name });
    },
    async goal(x) {
      enabled("goal");
      noAcquisition("goal", x.filter);
      return readGoal(theClient(), { period: period(x.period), hosts: hostsOf(x.hosts), goal: x.goal });
    },
    async journeys(x = {}) {
      enabled("journeys");
      noAcquisition("journeys", x.filter);
      return readJourneys(theClient(), { period: period(x.period), hosts: hostsOf(x.hosts), steps: x.steps ?? 4, startStep: x.startStep ?? null, endStep: x.endStep ?? null });
    },
    async realtime(x = {}) {
      enabled("realtime");
      return readRealtime(theClient(), { hosts: hostsOf(x.hosts), tz: w.timezone });
    },
    async privacy(x = {}) {
      enabled("privacy");
      const p = x.period === undefined ? null : period(x.period);
      return readPrivacy(theClient(), { period: p, now: now(), website: site, names, ...(w.fixHints.privacy ? { fixHint: w.fixHints.privacy } : {}) });
    },
  } satisfies Harness);
}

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
