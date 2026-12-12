/**
 * The configuration file's schema, declared once. It drives the validator (validate.ts, every problem in one
 * run, with JSON paths and "did you mean" suggestions) and the JSON Schema (scripts/gen-schema.mjs writes
 * schema/config.schema.json from `toJsonSchema`). Rules that a JSON Schema cannot express (a timezone known to
 * Intl, a URL's shape, cross-field rules) are `check` functions here or in validate.ts, and are described in
 * docs/configuration.md.
 */

import { PATH_STEP, isEventName } from "../privacy/rules.js";

export const CONFIG_FILE = "umami-harness.config.json";
export const ACKNOWLEDGEMENTS = Object.freeze({
  attribution: "I understand that attribution joins conversions to how visitors arrived, and that this may need consent.",
} as const);

/** The commands that read Umami (what `caveats[].commands` and `privacy.disabledCommands` may name). */
export const READ_COMMANDS = Object.freeze(["status", "segments", "traffic", "pages", "sources", "events", "funnel", "goal", "journeys", "realtime", "privacy", "attribution"]);

export type Spec =
  | { kind: "object"; description?: string; properties: Record<string, Prop>; }
  | { kind: "map"; description?: string; keyPattern: RegExp; keyDescription: string; values: Spec; minProperties?: number; maxProperties?: number }
  | { kind: "string"; description?: string; pattern?: RegExp; patternDescription?: string; schemaPattern?: RegExp; enum?: readonly string[]; minLength?: number; maxLength?: number; check?: (v: string) => string | null }
  | { kind: "integer"; description?: string; minimum: number; maximum: number }
  | { kind: "boolean"; description?: string }
  | { kind: "const"; description?: string; value: string | number | boolean }
  | { kind: "array"; description?: string; items: Spec; minItems?: number; maxItems?: number; unique?: boolean }
  | { kind: "oneOf"; description?: string; options: readonly Spec[]; pick: (v: unknown) => number | null; mismatch: string };

export interface PropMeta {
  required?: boolean;
  default?: unknown;
}
export type Prop = Spec & PropMeta;

const str = (o: Omit<Extract<Spec, { kind: "string" }>, "kind"> = {}): Extract<Spec, { kind: "string" }> => ({ kind: "string", ...o });
const int = (minimum: number, maximum: number, description?: string): Extract<Spec, { kind: "integer" }> => ({ kind: "integer", minimum, maximum, ...(description ? { description } : {}) });
const obj = (properties: Record<string, Prop>, description?: string): Extract<Spec, { kind: "object" }> => ({ kind: "object", properties, ...(description ? { description } : {}) });
const arr = (items: Spec, o: { minItems?: number; maxItems?: number; unique?: boolean; description?: string } = {}): Extract<Spec, { kind: "array" }> => ({ kind: "array", items, ...o });
const req = <T extends Spec>(s: T, extra: PropMeta = {}): T & PropMeta => ({ ...s, required: true, ...extra });
const opt = <T extends Spec>(s: T, def?: unknown): T & PropMeta => (def === undefined ? s : { ...s, default: def });

export const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
export const KEY_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const ENV_NAME_RE = /^[A-Z][A-Z0-9_]*$/;
/** The longest variable name a `*Env` field takes: a longer value is far more likely a pasted secret. */
export const ENV_NAME_MAX = 40;
/**
 * A `*Env` field holds the NAME of an environment variable. Its value is never echoed in an error: an easy
 * mistake is to paste the key or the password itself there, and the error would print it.
 */
export function envNameProblem(v: string, o: { onCommandLine?: boolean } = {}): string | null {
  if (/^umami_[0-9A-Za-z]{32}$/.test(v) || /^api_\S{8,}$/.test(v)) return "this looks like the key itself: put the variable's NAME here (e.g. UMAMI_API_KEY) and the key in .env";
  // A name typed on the command line is the user's own choice, not a committed config's.
  if (o.onCommandLine) return v.length > ENV_NAME_MAX || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(v) ? `must be an environment variable name (letters, digits and _, at most ${ENV_NAME_MAX} characters)` : null;
  if (v.length > ENV_NAME_MAX || !ENV_NAME_RE.test(v)) return `must be an environment variable name (upper-case letters, digits and _, at most ${ENV_NAME_MAX} characters; the value itself goes in .env, never in the config)`;
  // The config is committed and may come from someone else's repository; it also chooses the URL credentials are
  // sent to. Naming only variables meant for Umami keeps AWS_SECRET_ACCESS_KEY, GITHUB_TOKEN or USER out of reach.
  if (!v.includes("UMAMI")) return "must contain UMAMI (e.g. UMAMI_API_KEY, SHOP_UMAMI_KEY): a config may only name variables meant for Umami, never another secret of the environment";
  return null;
}
const envName = (): Extract<Spec, { kind: "string" }> => str({ description: "an environment variable name containing UMAMI (the value goes in .env)", schemaPattern: /^(?=[A-Z0-9_]*UMAMI)[A-Z][A-Z0-9_]{0,39}$/, check: envNameProblem });
export const HOSTNAME_RE = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d{1,5})?$/;
export const SITE_PATH_RE = /^\/[^\s?#,]{0,300}$/;
/** An ordered-funnel step: "path:/a" (a `*` only as the whole first or last segment: "path:/a/*", or a leading `*` segment) or "event:Any name". */
export const isOrderedStep = (s: string): boolean => (s.startsWith("path:") ? PATH_STEP.test(s.slice(5)) : s.startsWith("event:") ? isEventName(s.slice(6)) : false);
export const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
export const PROPERTY_NAME_RE = /^[A-Za-z0-9_.:-]{1,100}$/;

/** The instance URL rule: an http(s) origin plus an optional base path; no query, fragment or userinfo. */
export function checkInstanceUrl(v: string): string | null {
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return `not a URL: "${v}"`;
  }
  if (!/^https?:$/.test(u.protocol)) return `must be an http(s) URL (got "${u.protocol}")`;
  if (u.search || u.hash || v.includes("?") || v.includes("#")) return "must not have a query string or a fragment";
  if (u.username || u.password) return "must not hold a username or password (credentials go in the environment)";
  return null;
}

export function checkTimezone(v: string): string | null {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: v });
    return null;
  } catch {
    return `not an IANA time zone known to this Node.js: "${v}" (e.g. "Europe/Paris", "UTC")`;
  }
}

function checkIsoInstant(v: string): string | null {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v)) ? null : `not an ISO instant (e.g. "2026-01-01T00:00:00Z"): "${v}"`;
}

const reason = str({ minLength: 1, maxLength: 300, description: "why (shown next to the event)" });
const EVENT_NAME_HELP = "an event name as Umami stores it (1 to 50 characters; no comma, ? or #, no control character, no e-mail address or phone number)";
const eventName = str({ description: "an event name", schemaPattern: /^[^,?#]{1,50}$/, check: (v) => (isEventName(v) ? null : `not ${EVENT_NAME_HELP}: ${JSON.stringify(v)}`) });
const sitePath = str({ pattern: SITE_PATH_RE, patternDescription: "a site path starting with / (no space, ?, # or comma)" });

const catalogue: Spec = {
  kind: "oneOf",
  description: "where the project's event catalogue (every event it means to send) is read from",
  mismatch: 'must be { "kind": "none" }, { "kind": "json", "path" } or { "kind": "ts-object", "path", "export" } (a config never runs project code)',
  pick: (v) => {
    const k = v && typeof v === "object" ? (v as { kind?: unknown }).kind : undefined;
    return k === "none" ? 0 : k === "json" ? 1 : k === "ts-object" ? 2 : null;
  },
  options: [
    obj({ kind: req({ kind: "const", value: "none" }) }, "no catalogue: no never-fired list"),
    obj({ kind: req({ kind: "const", value: "json" }), path: req(str({ pattern: /\.json$/i, patternDescription: "a .json file", description: "relative to the project root" })) }, 'a JSON file holding ["a","b"] or { "events": ["a","b"] }'),
    obj({ kind: req({ kind: "const", value: "ts-object" }), path: req(str({ pattern: /\.(tsx?|m?js)$/i, patternDescription: "a .ts, .tsx, .js or .mjs file" })), export: req(str({ pattern: IDENTIFIER_RE, patternDescription: "an identifier" })) }, "read statically: export const <export> = { … } of string literals, nested up to 3 levels"),
  ],
};

const legacyEntry: Spec = {
  kind: "oneOf",
  mismatch: 'must be { "prefix", "reason" } or { "name", "reason" }',
  pick: (v) => (v && typeof v === "object" ? ("prefix" in v ? 0 : "name" in v ? 1 : null) : null),
  options: [obj({ prefix: req(str({ pattern: /^[^,?#\u0000-\u001f]{1,50}$/, patternDescription: "an event-name prefix" })), reason: req(reason) }), obj({ name: req(eventName), reason: req(reason) })],
};

const funnel: Spec = obj({
  label: req(str({ minLength: 1, maxLength: 80, description: "shown as the funnel's name" })),
  aggregate: opt(obj({
    pages: req(arr(sitePath, { minItems: 1, maxItems: 10, description: "the pages whose visitors are step 1" })),
    steps: req(arr(eventName, { minItems: 1, maxItems: 10, description: "events counted after it (occurrences)" })),
    side: opt(arr(eventName, { maxItems: 10, description: "events reported next to it" }), []),
  }, "aggregate counts per step (visitors of the pages, then occurrences of each event): never per visitor")),
  ordered: opt(obj({
    steps: req(arr(str({ schemaPattern: /^(path|event):/, check: (v) => (isOrderedStep(v) ? null : `not a step "path:/a" (or "path:/a/*", "path:*/a": a * only as the whole first or last segment) or "event:Name": ${JSON.stringify(v)}`) }), { minItems: 2, maxItems: 8 })),
    windowMinutes: opt(int(1, 10080, "minutes between consecutive steps"), 60),
  }, "Umami's ordered funnel engine: sessions that did each step after the previous one")),
});

const website: Spec = obj({
  id: req(str({ pattern: UUID_RE, patternDescription: "a website id (a UUID)" })),
  hostnames: opt(arr(str({ pattern: HOSTNAME_RE, patternDescription: "a hostname such as www.example.com" }), { maxItems: 50, unique: true, description: "the hostnames whose traffic counts; [] = no hostname filter" }), []),
  timezone: opt(str({ check: checkTimezone, description: "IANA time zone for calendar days" }), "UTC"),
  defaultDays: opt(int(1, 730, "the default period, in days"), 28),
  staleHours: opt(int(1, 720, "no data for this long needs a look"), 24),
  events: opt(obj({
    catalogue: opt(catalogue, { kind: "none" }),
    known: opt(arr(obj({ name: req(eventName), reason: req(reason) }), { maxItems: 500 }), []),
    legacy: opt(arr(legacyEntry, { maxItems: 500 }), []),
    valueProperties: opt(arr(str({ pattern: PROPERTY_NAME_RE, patternDescription: "a property name" }), { maxItems: 200, unique: true, description: "event properties whose aggregated VALUES may be read" }), []),
  }), {}),
  funnels: opt({ kind: "map", keyPattern: KEY_RE, keyDescription: "lower case letters, digits and -, at most 40", values: funnel, maxProperties: 20 }, {}),
  defaultFunnel: opt(str({ pattern: KEY_RE, patternDescription: "a funnel key" })),
  caveats: opt(arr(obj({
    at: req(str({ check: checkIsoInstant })),
    commands: req(arr(str({ enum: READ_COMMANDS }), { minItems: 1, unique: true })),
    text: req(str({ minLength: 1, maxLength: 500 })),
  }), { maxItems: 50, description: "dated notes printed under answers whose period contains `at`" }), []),
  fixHints: opt(obj({
    tracker: opt(str({ minLength: 1, maxLength: 300 })),
    events: opt(str({ minLength: 1, maxLength: 300 })),
    privacy: opt(str({ minLength: 1, maxLength: 300 })),
  }, "project text appended to fix lines"), {}),
});

export const CONFIG_SPEC: Spec = obj({
  $schema: opt(str({ description: "the JSON Schema URL (editors use it)" })),
  version: req({ kind: "const", value: 1, description: "the config format version" }),
  instance: req({
    kind: "oneOf",
    description: "the Umami instance",
    mismatch: 'must be { "url": "https://…" } (self-hosted) or { "cloud": true } (Umami Cloud)',
    pick: (v) => (v && typeof v === "object" ? ("cloud" in v ? 1 : "url" in v ? 0 : null) : null),
    options: [
      obj({ url: req(str({ check: checkInstanceUrl, description: "the instance's http(s) origin plus an optional base path" })) }, "a self-hosted instance"),
      obj({ cloud: req({ kind: "const", value: true }), region: opt(str({ enum: ["eu", "us"] })) }, "Umami Cloud (api.umami.is)"),
    ],
  }),
  credentials: opt(obj({
    apiKeyEnv: opt(envName(), "UMAMI_API_KEY"),
    usernameEnv: opt(envName(), "UMAMI_USERNAME"),
    passwordEnv: opt(envName(), "UMAMI_PASSWORD"),
  }, "names of environment variables, never values"), {}),
  dotenv: opt({
    kind: "oneOf",
    mismatch: "must be a path (relative to the project root) or false",
    pick: (v) => (typeof v === "string" ? 0 : v === false ? 1 : null),
    options: [str({ minLength: 1, maxLength: 300 }), { kind: "const", value: false }],
    description: "the dotenv file credentials may come from (relative to the project root), or false",
  }, ".env"),
  defaultWebsite: opt(str({ pattern: KEY_RE, patternDescription: "a website key" })),
  websites: req({ kind: "map", keyPattern: KEY_RE, keyDescription: "lower case letters, digits and -, at most 40", values: website, minProperties: 1, maxProperties: 20 }),
  privacy: opt(obj({
    profile: opt(str({ enum: ["strict", "attribution"] }), "strict"),
    acknowledge: opt(str({ description: "required, exact sentence, when profile is not strict" })),
    journeyMinVisits: opt(int(5, 1000, "may only be raised"), 5),
    minCount: opt(int(5, 1000, "attribution only; may only be raised")),
    disabledCommands: opt(arr(str({ enum: READ_COMMANDS }), { unique: true }), []),
    extraIdentifierNames: opt(arr(str({ pattern: PROPERTY_NAME_RE, patternDescription: "a property name" }), { maxItems: 200, unique: true }), []),
    extraAcquisitionNames: opt(arr(str({ pattern: PROPERTY_NAME_RE, patternDescription: "a property name" }), { maxItems: 200, unique: true }), []),
    policyRef: opt(str({ maxLength: 300, pattern: /^(?:https:\/\/[^\s<>"'`]+|[\w.~-][\w.~/#-]*)$/, patternDescription: "an https:// URL or a relative path such as docs/analytics-policy.md (no spaces: never free text)", description: "printed in every privacy_guard message: an https URL or a project path" })),
  }, "the privacy profile (strict by default) and narrowing options"), {}),
  provision: opt(obj({
    agentUsername: opt(str({ pattern: /^[A-Za-z0-9_.@-]{1,60}$/, patternDescription: "a username" }), "umami-harness-agent"),
    teamName: opt(str({ minLength: 1, maxLength: 80 })),
    keyNamePrefix: opt(str({ pattern: /^[A-Za-z0-9_.-]{1,40}$/, patternDescription: "letters, digits, _ . -" }), "umami-harness-"),
    adminUsername: opt(str({ minLength: 1, maxLength: 60 }), "admin"),
    adminPasswordFileEnv: opt(envName(), "UMAMI_ADMIN_PASSWORD_FILE"),
  }, "self-hosted only: names used by provision agent"), {}),
});

/* ------------------------------------------------------------------ JSON Schema */

type Json = Record<string, unknown>;

/** The JSON Schema (draft 2020-12) of a spec. */
export function toJsonSchema(spec: Spec): Json {
  const d = (s: Spec): Json => (s.description ? { description: s.description } : {});
  switch (spec.kind) {
    case "object": {
      const required = Object.entries(spec.properties).filter(([, p]) => p.required).map(([k]) => k);
      return {
        type: "object",
        ...d(spec),
        properties: Object.fromEntries(Object.entries(spec.properties).map(([k, p]) => [k, { ...toJsonSchema(p), ...(p.default !== undefined ? { default: p.default } : {}) }])),
        ...(required.length ? { required } : {}),
        additionalProperties: false,
      };
    }
    case "map":
      return {
        type: "object", ...d(spec),
        propertyNames: { pattern: spec.keyPattern.source },
        additionalProperties: toJsonSchema(spec.values),
        ...(spec.minProperties !== undefined ? { minProperties: spec.minProperties } : {}),
        ...(spec.maxProperties !== undefined ? { maxProperties: spec.maxProperties } : {}),
      };
    case "string":
      return {
        type: "string", ...d(spec),
        ...(spec.pattern || spec.schemaPattern ? { pattern: (spec.pattern ?? spec.schemaPattern)?.source } : {}),
        ...(spec.enum ? { enum: [...spec.enum] } : {}),
        ...(spec.minLength !== undefined ? { minLength: spec.minLength } : {}),
        ...(spec.maxLength !== undefined ? { maxLength: spec.maxLength } : {}),
      };
    case "integer":
      return { type: "integer", ...d(spec), minimum: spec.minimum, maximum: spec.maximum };
    case "boolean":
      return { type: "boolean", ...d(spec) };
    case "const":
      return { const: spec.value, ...d(spec) };
    case "array":
      return {
        type: "array", ...d(spec), items: toJsonSchema(spec.items),
        ...(spec.minItems !== undefined ? { minItems: spec.minItems } : {}),
        ...(spec.maxItems !== undefined ? { maxItems: spec.maxItems } : {}),
        ...(spec.unique ? { uniqueItems: true } : {}),
      };
    case "oneOf":
      return { ...d(spec), oneOf: spec.options.map(toJsonSchema) };
  }
}

/** The whole schema document. */
export function configJsonSchema(version: string): Json {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `https://raw.githubusercontent.com/Coriou/umami-harness/v${version}/schema/config.schema.json`,
    title: "umami-harness configuration",
    ...toJsonSchema(CONFIG_SPEC),
  };
}

export const schemaUrl = (version: string): string => `https://raw.githubusercontent.com/Coriou/umami-harness/v${version}/schema/config.schema.json`;
