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
import { type NameFamilies } from "../privacy/names.js";
import { type Profile } from "../privacy/profiles.js";
import { type Flavor } from "./flavor.js";
/**
 * True when credentials would cross the network in clear: an `http:` URL to a host that is not this machine
 * (localhost, *.localhost, 127.0.0.0/8, ::1).
 */
export declare function isCleartextRemote(url: string): boolean;
export declare const MAX_TRIES = 4;
/** A 500 on a healthy instance is usually caused by the request itself: tried twice, not four times. */
export declare const MAX_TRIES_500 = 2;
/** The default budget of ONE request, every try and backoff included (--timeout, connect({ timeoutMs })). */
export declare const TIMEOUT_MS = 30000;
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
export declare function defaultFetch(env: Readonly<Record<string, string | undefined>>): typeof fetch;
/** Secrets at least this long are cut out wherever they appear; shorter ones only as a whole token. */
export declare const SUBSTRING_SECRET_MIN = 8;
/**
 * Remove every secret value from a string (a last line of defence; nothing should carry one). Longest first, so a
 * secret that contains another is never half-redacted. A secret of 8+ characters is cut out wherever it appears.
 * A shorter one (a weak lab password) is redacted only where it stands as a whole token, delimited by whitespace,
 * quotes, brackets, `,` `;` `=` `:` `&` `?` `!` `/` `\` or a final `.`; `_` and a `.` inside a name never delimit
 * (replacing it inside `umami_Qcs0…` or `umami.example.com` would mangle those AND reveal the secret). Under 4
 * characters nothing can be redacted safely.
 */
export declare function scrub(text: string, secrets?: readonly string[]): string;
/**
 * Self-hosted keys (umami_ + 32 alphanumerics) and Umami Cloud keys (api_ + a random alphanumeric run: 16+ with a
 * digit, or 24+), wherever they appear. Paths such as /docs/api_authentication_guide or /api_v1_endpoints_list are not.
 */
export declare const KEY_SHAPES: RegExp;
/** Umami's error envelope → { message, code }. Also takes a plain-text or HTML body. */
export declare function parseUmamiError(text: string): {
    message: string | undefined;
    code: string | undefined;
};
export declare function backoffMs(attempt: number, retryAfterHeader?: string | null, now?: number): number;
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
    countIdentifiedSessions(range: {
        startAt: number;
        endAt: number;
    }): Promise<{
        count: number;
        capped: boolean;
    }>;
    /** A version-detection GET that returns 4xx answers instead of throwing. */
    probe(path: string, query?: Record<string, unknown>): Promise<ProbeResult>;
}
export declare function createUmamiClient(o: ClientOptions): UmamiClient;
