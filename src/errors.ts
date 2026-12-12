/**
 * The one error type the harness throws for anything a user or an agent can act on. Every error has a
 * `kind` (which decides the exit code), a stable `code`, a plain message and, when there is one, a `fix`.
 * Messages never contain a credential, a query string or a request body (the HTTP client scrubs them).
 */

export type ErrorKind = "internal" | "usage" | "config" | "auth" | "privacy_guard" | "upstream" | "network" | "findings";

/** The exit code of each kind. 0 is success (findings included, unless `--fail-on`). */
export const EXIT_CODES: Readonly<Record<ErrorKind, number>> = Object.freeze({
  internal: 1,
  usage: 2,
  config: 3,
  auth: 4,
  privacy_guard: 5,
  upstream: 6,
  network: 7,
  findings: 10,
});

/** The codes of each kind (non-exhaustive for upstream / network details; documented in docs/json-output.md). */
export const ERROR_CODES = Object.freeze({
  internal: ["INTERNAL"],
  usage: ["UNKNOWN_COMMAND", "UNKNOWN_OPTION", "OPTION_NOT_APPLICABLE", "BAD_VALUE", "CONFLICTING_OPTIONS", "MISSING_OPTION", "UNKNOWN_FUNNEL", "UNKNOWN_SEGMENT", "AMBIGUOUS_SEGMENT", "SEGMENT_UNSUPPORTED"],
  config: ["CONFIG_NOT_FOUND", "CONFIG_INVALID_JSON", "CONFIG_INVALID", "CONFIG_PROFILE_NOT_ACKNOWLEDGED", "WEBSITE_UNKNOWN", "CATALOGUE_UNREADABLE", "TOKEN_CACHE_IN_PROJECT", "NODE_TOO_OLD", "CLOUD_UNSUPPORTED", "ADMIN_PASSWORD_FILE", "CONFIG_EXISTS", "DOTENV_NOT_IGNORED", "DOTENV_OUTSIDE_PROJECT", "DOTENV_UNREADABLE"],
  auth: ["CREDENTIAL_MISSING", "CREDENTIAL_MALFORMED", "CREDENTIAL_REFUSED", "TWO_FACTOR_REQUIRED", "WEBSITE_NOT_READABLE", "NOT_ADMIN"],
  privacy_guard: ["PER_VISITOR_REFUSED", "BREAKDOWN_REFUSED", "PERSONAL_VALUE", "ENDPOINT_REFUSED", "PARAM_REFUSED", "EVENTS_WITH_ACQUISITION", "FILTER_LIST_REFUSED", "VALUES_NOT_ALLOWED", "IDENTIFIER_NAME", "SEGMENT_REFUSED", "PROFILE_REQUIRED", "COMMAND_DISABLED", "ADMIN_REFUSED"],
  upstream: ["UMAMI_ERROR", "UMAMI_NOT_JSON", "UMAMI_CONTRACT", "UMAMI_VERSION_UNSUPPORTED", "UMAMI_PARTIAL_LISTING"],
  network: ["UNREACHABLE", "TIMEOUT", "ABORTED", "TLS", "REDIRECT_REFUSED"],
  findings: ["FINDINGS"],
} as const satisfies Record<ErrorKind, readonly string[]>);

export interface HarnessErrorInit {
  kind: ErrorKind;
  code: string;
  message: string;
  fix?: string | undefined;
  /** HTTP status of an upstream answer, when there was one. */
  status?: number | undefined;
  /** The request path (never its query string), for upstream / network errors. */
  path?: string | undefined;
  /** The privacy guard's rule id, for privacy_guard errors raised by the request guard. */
  rule?: string | undefined;
  cause?: unknown;
}

export class HarnessError extends Error {
  readonly kind: ErrorKind;
  readonly code: string;
  fix: string | undefined;
  readonly status: number | undefined;
  readonly path: string | undefined;
  readonly rule: string | undefined;

  constructor(init: HarnessErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = "HarnessError";
    this.kind = init.kind;
    this.code = init.code;
    this.fix = init.fix;
    this.status = init.status;
    this.path = init.path;
    this.rule = init.rule;
  }

  get exitCode(): number {
    return EXIT_CODES[this.kind];
  }
}

/** Shorthands. */
export const usageError = (code: string, message: string, fix?: string): HarnessError => new HarnessError({ kind: "usage", code, message, fix });
export const configError = (code: string, message: string, fix?: string): HarnessError => new HarnessError({ kind: "config", code, message, fix });
export const authError = (code: string, message: string, fix?: string): HarnessError => new HarnessError({ kind: "auth", code, message, fix });

export const isHarnessError = (e: unknown): e is HarnessError => e instanceof HarnessError;
