/**
 * The Umami client: READ-ONLY, aggregate-only. Every request goes through ONE function (`exchange`), which
 * (1) asks the privacy guard whether the request is allowed, (2) authenticates it, (3) waits for the limiter,
 * (4) retries 429 / 5xx / network failures with backoff, (5) turns failures into a HarnessError with a fix, and
 * (6) sanitises the answer before returning it. Redirects are never followed (the credential would travel).
 *
 * Secrets: the bearer value (an API key or a login token) only ever goes into the auth headers. No message this
 * module builds contains a query string, a request body or a credential, and every message is scrubbed of the
 * credential's values as a last line of defence.
 */

import { HarnessError } from "../errors.js";
import { checkRequest, sanitizeResponse } from "../privacy/guard.js";
import { nameFamilies, type NameFamilies } from "../privacy/names.js";
import { IDENTIFIED_COUNT_LIMIT, JOURNEY_MIN_VISITS, STRICT, type Profile } from "../privacy/profiles.js";
import { HARNESS_VERSION } from "../version.js";
import { authHeaders, urlPath, type Flavor } from "./flavor.js";
import { validAggregate } from "./contract.js";
import { createLimiter, type Limiter } from "./throttle.js";

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
/**
 * True when credentials would cross the network in clear: an `http:` URL to a host that is not this machine
 * (localhost, *.localhost, 127.0.0.0/8, ::1).
 */
export function isCleartextRemote(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "http:") return false;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return !(h === "localhost" || h.endsWith(".localhost") || /^127(?:\.\d{1,3}){3}$/.test(h) || h === "::1");
}

/** How a view-only user gets to read a website (Umami: a website owned by a user, not a team, is readable by that user only). */
const OWNERSHIP_FIX = "a view-only user reads only the websites of its teams: the website must belong to a team (if it belongs to the admin user, transfer it to one) with the key's user as a member; umami-harness provision agent does both";

export const MAX_TRIES = 4;
/** A 500 on a healthy instance is usually caused by the request itself: tried twice, not four times. */
export const MAX_TRIES_500 = 2;
/** The default budget of ONE request, every try and backoff included (--timeout, connect({ timeoutMs })). */
export const TIMEOUT_MS = 30_000;
const BACKOFF_BASE_MS = 1000;
const BACKOFF_MAX_MS = 16_000;

/** What the client needs from the auth module. */
export interface ClientAuth {
  readonly kind: "api_key" | "password" | "cloud_key";
  token(login: LoginFn): Promise<string>;
  refresh(login: LoginFn, used: string): Promise<boolean>;
  secrets(): string[];
}
export type LoginFn = (username: string, password: string) => Promise<unknown>;

/**
 * The fetch used when none is injected: the global one, except under vitest, where it refuses every call (a test
 * that forgot its fake must never reach a real Umami).
 */
export function defaultFetch(env: Readonly<Record<string, string | undefined>>): typeof fetch {
  if (env.VITEST) {
    return (async (url: string | URL) => {
      throw new Error(`no network in tests: inject a fetch (refused ${String(url).replace(/\?.*$/, "")})`);
    }) as typeof fetch;
  }
  return globalThis.fetch;
}

/** Secrets at least this long are cut out wherever they appear; shorter ones only as a whole token. */
export const SUBSTRING_SECRET_MIN = 8;
const EDGE = "\\s\"'`()\\[\\]{}<>,;=:&?!/\\\\";
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Remove every secret value from a string (a last line of defence; nothing should carry one). Longest first, so a
 * secret that contains another is never half-redacted. A secret of 8+ characters is cut out wherever it appears.
 * A shorter one (a weak lab password) is redacted only where it stands as a whole token, delimited by whitespace,
 * quotes, brackets, `,` `;` `=` `:` `&` `?` `!` `/` `\` or a final `.`; `_` and a `.` inside a name never delimit
 * (replacing it inside `umami_Qcs0…` or `umami.example.com` would mangle those AND reveal the secret). Under 4
 * characters nothing can be redacted safely.
 */
export function scrub(text: string, secrets: readonly string[] = []): string {
  let out = String(text);
  // A secret inside a JSON document is escaped there (a password with " or \): cut out both spellings.
  const all = [...new Set(secrets.flatMap((x) => (x ? [x, JSON.stringify(x).slice(1, -1)] : [])))];
  for (const s of all.filter((x) => x && x.length >= 4).sort((a, b) => b.length - a.length)) {
    out = s.length >= SUBSTRING_SECRET_MIN
      ? out.split(s).join("[redacted]")
      : out.replace(new RegExp(`(^|[${EDGE}])${escapeRe(s)}(?=$|[${EDGE}]|\\.(?:$|[${EDGE}]))`, "g"), "$1[redacted]");
  }
  // Whatever its source (a key pasted where a variable name belongs, an env file passed as the config…), nothing
  // shaped like an Umami key leaves the process.
  return out.replace(KEY_SHAPES, "[redacted]");
}

/**
 * Self-hosted keys (umami_ + 32 alphanumerics) and Umami Cloud keys (api_ + a random alphanumeric run: 16+ with a
 * digit, or 24+), wherever they appear. Paths such as /docs/api_authentication_guide or /api_v1_endpoints_list are not.
 */
export const KEY_SHAPES = /\bumami_[0-9A-Za-z]{32}\b|\bapi_(?:(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{16,}|[A-Za-z0-9]{24,})/g;

/** Umami's error envelope → { message, code }. Also takes a plain-text or HTML body. */
export function parseUmamiError(text: string): { message: string | undefined; code: string | undefined } {
  try {
    const body = JSON.parse(text) as { error?: unknown; message?: unknown };
    const err = body?.error;
    if (typeof err === "string") return { message: err, code: undefined };
    const e = (err && typeof err === "object" ? err : {}) as { message?: unknown; code?: unknown };
    const message = e.message ?? body?.message;
    return { message: typeof message === "string" ? message : undefined, code: typeof e.code === "string" ? e.code : undefined };
  } catch {
    return { message: String(text ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200) || undefined, code: undefined };
  }
}

export function backoffMs(attempt: number, retryAfterHeader?: string | null, now: number = Date.now()): number {
  const s = Number(retryAfterHeader);
  if (retryAfterHeader && Number.isFinite(s) && s > 0) return Math.min(s * 1000, BACKOFF_MAX_MS * 4);
  // Retry-After may also be an HTTP date.
  const at = retryAfterHeader && !Number.isFinite(s) ? Date.parse(retryAfterHeader) : NaN;
  if (Number.isFinite(at) && at > now) return Math.min(at - now, BACKOFF_MAX_MS * 4);
  return Math.min(BACKOFF_BASE_MS * 2 ** (attempt - 1), BACKOFF_MAX_MS);
}

const isJson = (text: string): boolean => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};
/** Network failures a retry cannot fix (a mistyped host, nothing listening): reported at once. */
const FINAL_NETWORK_CODES = new Set(["ENOTFOUND", "ECONNREFUSED"]);

const TLS_CODES = /^(CERT_|ERR_TLS|UNABLE_TO_|SELF_SIGNED|DEPTH_ZERO|ERR_SSL|HOSTNAME_MISMATCH)/;
const isWebsitePath = (path: string): boolean => /^\/api\/(websites|realtime)\/[^/]+/.test(path);

export interface ClientOptions {
  baseUrl: string;
  flavor?: Flavor;
  websiteId: string;
  auth: ClientAuth | null;
  profile?: Profile;
  valueProperties?: readonly string[];
  names?: NameFamilies;
  journeyMinVisits?: number;
  /** The attribution profile's small-count floor (privacy.minCount). */
  minCount?: number;
  fetch?: typeof fetch;
  env?: Readonly<Record<string, string | undefined>>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Retry notes and warnings (the CLI writes them to stderr, or into the JSON envelope's warnings). */
  log?: (line: string) => void;
  maxTries?: number;
  /** The total time one request may take, retries and backoff included (default 30 s). */
  timeoutMs?: number;
  /** Cancels every request in flight and to come (network/ABORTED). */
  signal?: AbortSignal;
}

interface ExchangeOptions {
  query?: Record<string, unknown>;
  body?: unknown;
  anonymous?: boolean;
  countIdentified?: boolean;
  retried401?: boolean;
  /** Version probes: a 4xx answer is returned (with its status) instead of thrown. */
  probe?: boolean;
}

export interface ProbeResult {
  status: number;
  body: unknown;
  json: boolean;
}

export interface UmamiClient {
  readonly baseUrl: string;
  readonly flavor: Flavor;
  readonly websiteId: string;
  /** A GET on the allow-list. */
  get(path: string, query?: Record<string, unknown>): Promise<unknown>;
  /** A GET under /api/websites/<the selected website>. */
  website(sub: string, query?: Record<string, unknown>): Promise<unknown>;
  heartbeat(): Promise<unknown>;
  /** POST /api/auth/login, for the auth module (guarded like everything else). */
  login: LoginFn;
  /** The number of identified sessions (Umami distinctId) in a range. The ids never leave the client. */
  countIdentifiedSessions(range: { startAt: number; endAt: number }): Promise<{ count: number; capped: boolean }>;
  /** A version-detection GET that returns 4xx answers instead of throwing. */
  probe(path: string, query?: Record<string, unknown>): Promise<ProbeResult>;
}

export function createUmamiClient(o: ClientOptions): UmamiClient {
  const {
    baseUrl, websiteId, auth, flavor = "self-hosted", profile = STRICT, valueProperties = [], names = nameFamilies(),
    journeyMinVisits = JOURNEY_MIN_VISITS, minCount, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now,
    log = () => {}, maxTries = MAX_TRIES, timeoutMs = TIMEOUT_MS,
  } = o;
  const fetchImpl = o.fetch ?? defaultFetch(o.env ?? {});
  const limit: Limiter = flavor === "cloud" ? createLimiter({ concurrency: 2, perSecond: 3, now, sleep }) : createLimiter({ concurrency: 4, now, sleep });
  const secrets = (): string[] => auth?.secrets() ?? [];
  const clean = (s: string): string => scrub(s, secrets());

  const fail = (f: { kind: "auth" | "upstream" | "network"; code: string; method: string; path: string; what: string; status?: number; tries?: number; fix?: string | undefined }): HarnessError =>
    new HarnessError({
      kind: f.kind,
      code: f.code,
      status: f.status,
      path: f.path,
      message: clean(`${f.method} ${f.path} ${f.what}${(f.tries ?? 1) > 1 ? ` (after ${f.tries} tries)` : ""}`),
      fix: f.fix === undefined ? undefined : clean(f.fix),
    });

  const httpFailure = (method: string, path: string, status: number, text: string, tries: number): HarnessError => {
    if (status >= 400 && status < 500 && !isJson(text)) {
      // Umami answers its errors in JSON; an HTML 4xx is a site, a proxy or a login page at instance.url.
      return fail({
        kind: "upstream", code: "UMAMI_NOT_JSON", method, path, status, tries,
        what: `→ HTTP ${status} with an HTML page, not Umami's JSON: ${baseUrl} does not look like an Umami instance`,
        fix: `check instance.url in the config: it is the Umami instance's address (with its base path, if any), not the site's; curl ${baseUrl}${urlPath(flavor, "/api/heartbeat")} must print {"ok":true}`,
      });
    }
    const u = parseUmamiError(text);
    const what = `→ HTTP ${status}${u.code ? ` ${u.code}` : ""}: ${u.message || "(no message)"}`;
    if (status === 401 && path === "/api/auth/login") {
      return fail({ kind: "auth", code: "CREDENTIAL_REFUSED", method, path, what, status, tries, fix: "the username or password was refused: check the variables the config names (credentials.usernameEnv / passwordEnv)" });
    }
    if ((status === 401 || status === 403 || status === 404) && isWebsitePath(path)) {
      return fail({
        kind: "auth", code: "WEBSITE_NOT_READABLE", method, path, what, status, tries,
        fix: status === 401
          ? `Umami answers 401 both for a refused credential and for a user who cannot view website ${websiteId}: "umami-harness status" tells which; ${OWNERSHIP_FIX}`
          : `the key's user cannot see website ${websiteId}: check websites.<key>.id in the config; ${OWNERSHIP_FIX}`,
      });
    }
    if (status === 401) {
      return fail({ kind: "auth", code: "CREDENTIAL_REFUSED", method, path, what, status, tries, fix: "the credential was refused (revoked or mistyped?): check the key in the environment or .env; umami-harness doctor checks it" });
    }
    return fail({
      kind: "upstream", code: "UMAMI_ERROR", method, path, what, status, tries,
      fix: status === 500
        ? `Umami failed on this request (HTTP 500)${tries > 1 ? ` ${tries} times` : ""}: if other commands work, the request is the cause; report it with UMAMI_HARNESS_DEBUG=1 (no credential is printed)`
        : status === 429 || status > 500 ? "Umami is overloaded or unavailable: retry later; if it persists, check the instance's health" : undefined,
    });
  };

  const login: LoginFn = (username, password) => exchange("POST", "/api/auth/login", { body: { username, password }, anonymous: true });

  /** THE request function. Nothing reaches Umami except through here. */
  async function exchange(method: string, path: string, x: ExchangeOptions = {}): Promise<unknown> {
    const { query = {}, body, anonymous = false, countIdentified = false, retried401 = false, probe = false } = x;
    const { auth: needsAuth } = checkRequest(method, path, query, { websiteId, profile, valueProperties, names, countIdentified });
    const q = Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== "");
    const url = `${baseUrl}${urlPath(flavor, path)}${q.length ? `?${new URLSearchParams(q.map(([k, v]): [string, string] => [k, String(v)]))}` : ""}`;
    let bearer: string | null = null;
    if (needsAuth && !anonymous) {
      if (!auth) throw new HarnessError({ kind: "auth", code: "CREDENTIAL_MISSING", message: `${method} ${path} needs a credential and none is configured`, fix: "set the API key variable the config names (credentials.apiKeyEnv) in the environment or .env" });
      bearer = await auth.token(login);
    }
    const textOnly = path === "/api/scripts/telemetry";
    // One deadline for the request, tries and backoff included (a real clock: `now` may be a test's fixed time).
    const deadline = performance.now() + timeoutMs;
    const timedOut = (attempt: number): HarnessError => fail({
      kind: "network", code: "TIMEOUT", method, path, what: `failed (timed out after ${timeoutMs} ms)`, tries: attempt,
      fix: `${baseUrl} did not answer in time: check the instance's health, or allow more time with --timeout SECONDS (connect({ timeoutMs }))`,
    });
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      let text: string;
      if (o.signal?.aborted) throw fail({ kind: "network", code: "ABORTED", method, path, what: "was cancelled by the caller", tries: attempt });
      const left = Math.ceil(deadline - performance.now());
      if (left <= 0) throw timedOut(attempt - 1);
      try {
        ({ res, text } = await limit(async () => {
          const r = await fetchImpl(url, {
            method,
            redirect: "manual",
            headers: {
              accept: textOnly ? "*/*" : "application/json",
              "user-agent": `umami-harness/${HARNESS_VERSION}`,
              ...authHeaders(flavor, bearer),
              ...(body === undefined ? {} : { "content-type": "application/json" }),
            },
            body: body === undefined ? null : JSON.stringify(body),
            signal: o.signal ? AbortSignal.any([o.signal, AbortSignal.timeout(left)]) : AbortSignal.timeout(left),
          });
          return { res: r, text: await r.text() };
        }));
      } catch (e) {
        const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } };
        if (o.signal?.aborted) throw fail({ kind: "network", code: "ABORTED", method, path, what: "was cancelled by the caller", tries: attempt });
        const timeout = err?.name === "TimeoutError" || err?.name === "AbortError";
        // A timeout spent the request's whole budget: never retried.
        if (timeout) throw timedOut(attempt);
        const code = err?.cause?.code ?? "";
        const reason = clean(code || err?.cause?.message || err?.message || "network error");
        if (attempt < maxTries && !TLS_CODES.test(code) && !FINAL_NETWORK_CODES.has(code)) {
          log(`retry: ${method} ${path} ${reason}; try ${attempt + 1}/${maxTries}`);
          await sleep(Math.max(0, Math.min(backoffMs(attempt), deadline - performance.now())));
          continue;
        }
        throw fail({
          kind: "network", code: TLS_CODES.test(code) ? "TLS" : "UNREACHABLE", method, path, what: `failed (${reason})`, tries: attempt,
          fix: TLS_CODES.test(code) ? `the TLS certificate of ${baseUrl} was refused: fix the certificate (the harness never disables verification)` : `cannot reach ${baseUrl}: check instance.url in the config and the network (is the instance up? curl ${baseUrl}${urlPath(flavor, "/api/heartbeat")})`,
        });
      }
      if (res.status >= 300 && res.status < 400) {
        throw fail({ kind: "network", code: "REDIRECT_REFUSED", method, path, what: `→ HTTP ${res.status}: a redirect${res.headers?.get?.("location") ? ` to ${new URL(res.headers.get("location") as string, url).origin}` : ""}, not followed (the credential would travel)`, status: res.status, fix: "set instance.url in the config to the final address (scheme, host and base path) so no redirect happens" });
      }
      if (res.ok) {
        let parsed: unknown;
        if (textOnly) parsed = text;
        else {
          try {
            parsed = text.trim() ? JSON.parse(text) : {};
          } catch {
            if (probe) return { status: res.status, body: null, json: false } satisfies ProbeResult;
            throw fail({ kind: "upstream", code: "UMAMI_NOT_JSON", method, path, what: `→ HTTP ${res.status}: the body is not JSON`, status: res.status, fix: "the URL does not answer like an Umami instance (a proxy or login page?): check instance.url in the config" });
          }
        }
        if (!probe && !validAggregate(path, parsed)) {
          throw fail({
            kind: "upstream", code: "UMAMI_CONTRACT", method, path, status: res.status,
            what: "returned an unexpected aggregate response. No counts can be inferred",
            fix: "run umami-harness doctor, check the Umami version and verify that the proxy forwards the API response unchanged",
          });
        }
        const clean = sanitizeResponse(path, parsed, { query, journeyMinVisits, segmentFields: profile.segmentFields, ...(minCount ? { minCount } : {}) });
        return probe ? ({ status: res.status, body: clean, json: true } satisfies ProbeResult) : clean;
      }
      if (res.status === 401 && bearer && auth && !retried401 && (await auth.refresh(login, bearer))) {
        return exchange(method, path, { ...x, retried401: true });
      }
      const tries = res.status === 500 ? Math.min(maxTries, MAX_TRIES_500) : maxTries;
      if (RETRY_STATUSES.has(res.status) && attempt < tries) {
        const wait = backoffMs(attempt, res.headers?.get?.("retry-after"), now());
        log(`retry: ${method} ${path} answered ${res.status}; try ${attempt + 1}/${tries} in ${wait} ms`);
        await sleep(Math.max(0, Math.min(wait, deadline - performance.now())));
        continue;
      }
      if (probe && res.status >= 400 && res.status < 500) {
        let json = true;
        try {
          JSON.parse(text);
        } catch {
          json = false;
        }
        return { status: res.status, body: null, json } satisfies ProbeResult;
      }
      throw httpFailure(method, path, res.status, text, attempt);
    }
  }

  const site = (sub: string): string => `/api/websites/${websiteId}${sub}`;

  return Object.freeze({
    baseUrl,
    flavor,
    websiteId,
    login,
    get: (path: string, query?: Record<string, unknown>) => exchange("GET", path, { query: query ?? {} }),
    website: (sub: string, query?: Record<string, unknown>) => exchange("GET", site(sub), { query: query ?? {} }),
    heartbeat: () => exchange("GET", "/api/heartbeat"),
    async countIdentifiedSessions({ startAt, endAt }: { startAt: number; endAt: number }) {
      const r = (await exchange("GET", site("/metrics"), { query: { type: "distinctId", startAt, endAt, limit: IDENTIFIED_COUNT_LIMIT }, countIdentified: true })) as { count?: unknown };
      const count = Number(r?.count) || 0;
      return { count, capped: count >= IDENTIFIED_COUNT_LIMIT };
    },
    probe: async (path: string, query?: Record<string, unknown>) => (await exchange("GET", path, { query: query ?? {}, probe: true })) as ProbeResult,
  });
}
