/**
 * Umami credentials.
 *
 * Self-hosted, preferred: an API key (`umami_` + 32 letters or digits) of a view-only user, sent as a bearer; no
 * login. Fallback: username + password → POST /api/auth/login → a token, cached OUTSIDE the project (file 0600, its
 * directory 0700 only when the harness creates it), keyed by instance URL + username, reused across runs. Parallel
 * requests share one in-flight login. On a 401 the client asks `refresh`, which drops the cached token and logs in
 * again ONCE for all the requests that saw it (the client never asks twice for one request).
 *
 * Umami Cloud: an API key (`api_…`) only; Cloud has no login, so password variables are ignored with a warning.
 *
 * Nothing here prints, logs or throws a key, a password or a token: errors name the variables only, and `secrets()`
 * lets the client scrub them from any message as a last line of defence.
 */

import * as nodeFs from "node:fs";
import { dirname } from "node:path";
import { writePrivateFile } from "../config/private-file.js";
import { HarnessError } from "../errors.js";
import type { ClientAuth, LoginFn } from "./http.js";

export const SELF_HOSTED_KEY = /^umami_[0-9A-Za-z]{32}$/;
export const CLOUD_KEY = /^api_\S{8,}$/;

type Fs = Pick<typeof nodeFs, "readFileSync" | "writeFileSync" | "mkdirSync" | "chmodSync" | "renameSync" | "unlinkSync">;

/** The on-disk token cache: { version: 1, tokens: { "<baseUrl>|<username>": { token, savedAt } } }. */
export function tokenCache(file: string, fs: Fs = nodeFs, now: () => number = Date.now) {
  type Data = { version: 1; tokens: Record<string, { token: string; savedAt: string }> };
  const readAll = (): Data => {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<Data> | null;
      return data && typeof data.tokens === "object" && data.tokens ? { version: 1, tokens: data.tokens } : { version: 1, tokens: {} };
    } catch {
      return { version: 1, tokens: {} };
    }
  };
  const writeAll = (data: Data): void => {
    // chmod a directory only when this call created it: an existing one (possibly shared) keeps its mode.
    const created = fs.mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    if (created !== undefined) fs.chmodSync(dirname(file), 0o700);
    writePrivateFile(file, `${JSON.stringify(data)}\n`, fs);
  };
  return {
    get: (key: string): string | null => readAll().tokens[key]?.token ?? null,
    set: (key: string, token: string): void => {
      const data = readAll();
      data.tokens[key] = { token, savedAt: new Date(now()).toISOString() };
      writeAll(data);
    },
    drop: (key: string): void => {
      const data = readAll();
      if (!(key in data.tokens)) return;
      delete data.tokens[key];
      writeAll(data);
    },
  };
}

export interface CredentialNames {
  apiKeyEnv: string;
  usernameEnv: string;
  passwordEnv: string;
}

export interface AuthOptions {
  /** The credential values by variable name (only the ones the config names). */
  values: Readonly<Record<string, string | undefined>>;
  names: CredentialNames;
  baseUrl: string;
  cloud?: boolean;
  /** The token cache file (password login only); resolved lazily so a key user never needs one. */
  cacheFile?: () => string;
  fs?: Fs;
  now?: () => number;
  warn?: (line: string) => void;
}

const VIEW_ONLY = "umami-harness provision agent makes a view-only user and its key";

/** The credential the config's variables describe; throws auth errors that name variables, never values. */
export function createAuth(o: AuthOptions): ClientAuth {
  const { values, names, baseUrl, cloud = false, fs = nodeFs, now = Date.now, warn = () => {} } = o;
  const apiKey = values[names.apiKeyEnv];
  const username = values[names.usernameEnv];
  const password = values[names.passwordEnv];

  if (cloud) {
    if (username || password) warn(`warning: ${[username && names.usernameEnv, password && names.passwordEnv].filter(Boolean).join(" and ")} ignored: Umami Cloud has no password login, only API keys`);
    if (!apiKey) {
      throw new HarnessError({ kind: "auth", code: "CREDENTIAL_MISSING", message: `no Umami Cloud API key: ${names.apiKeyEnv} is not set (environment or .env)`, fix: `create an API key in Umami Cloud (Settings → API keys) and set ${names.apiKeyEnv} in .env` });
    }
    if (!CLOUD_KEY.test(apiKey)) {
      throw new HarnessError({ kind: "auth", code: "CREDENTIAL_MALFORMED", message: `${names.apiKeyEnv} does not look like an Umami Cloud API key ("api_" followed by the key)`, fix: `copy the whole key from Umami Cloud (Settings → API keys) into ${names.apiKeyEnv}` });
    }
    return { kind: "cloud_key", token: async () => apiKey, refresh: async () => false, secrets: () => [apiKey] };
  }

  if (apiKey) {
    if (!SELF_HOSTED_KEY.test(apiKey)) {
      throw new HarnessError({ kind: "auth", code: "CREDENTIAL_MALFORMED", message: `${names.apiKeyEnv} does not look like an Umami API key ("umami_" and 32 letters or digits; the 14-character keyPrefix is not the key)`, fix: `copy the whole key (shown once, when it was created) into ${names.apiKeyEnv}; ${VIEW_ONLY}` });
    }
    return { kind: "api_key", token: async () => apiKey, refresh: async () => false, secrets: () => [apiKey] };
  }

  if (!username || !password) {
    const missing = !username && !password ? `${names.apiKeyEnv} (or ${names.usernameEnv} + ${names.passwordEnv})` : !username ? names.usernameEnv : names.passwordEnv;
    throw new HarnessError({ kind: "auth", code: "CREDENTIAL_MISSING", message: `no Umami credential: ${missing} is not set (environment or .env)`, fix: `set ${names.apiKeyEnv} in .env; ${VIEW_ONLY}` });
  }

  const cacheFile = o.cacheFile ?? (() => { throw new Error("no token cache file"); });
  let cache: ReturnType<typeof tokenCache> | null = null;
  const theCache = (): ReturnType<typeof tokenCache> => (cache ??= tokenCache(cacheFile(), fs, now));
  const key = `${baseUrl}|${username}`;
  let current: string | null = null;

  const doLogin = async (login: LoginFn): Promise<string> => {
    const body = (await login(username, password)) as { requiresTwoFactor?: unknown; token?: unknown } | null;
    if (body?.requiresTwoFactor) {
      throw new HarnessError({ kind: "auth", code: "TWO_FACTOR_REQUIRED", message: `Umami asks a second factor (2FA) for the user in ${names.usernameEnv}: the harness cannot answer it`, fix: `use an API key of a view-only user instead (${names.apiKeyEnv}); ${VIEW_ONLY}` });
    }
    if (typeof body?.token !== "string" || !body.token) {
      throw new HarnessError({ kind: "upstream", code: "UMAMI_CONTRACT", message: "POST /api/auth/login answered without a token" });
    }
    current = body.token;
    try {
      theCache().set(key, current);
    } catch (e) {
      // A cache that cannot be written only costs a login next run.
      warn(`note: could not write the Umami token cache (${(e as { code?: string }).code ?? "error"})`);
    }
    return current;
  };

  // One login at a time: parallel requests share the in-flight one.
  let pending: Promise<string> | null = null;
  const loginOnce = (login: LoginFn): Promise<string> => {
    pending ??= doLogin(login).finally(() => {
      pending = null;
    });
    return pending;
  };

  return {
    kind: "password",
    async token(login) {
      if (current) return current;
      current = theCache().get(key);
      return current ?? loginOnce(login);
    },
    /** After a 401 with `used`: log in again, once for all the requests that saw that same stale token. */
    async refresh(login, used) {
      if (used && current && current !== used) return true; // another request already refreshed it
      if (!pending) {
        theCache().drop(key);
        current = null;
      }
      await loginOnce(login);
      return true;
    },
    secrets: () => [password, current].filter((s): s is string => Boolean(s)),
  };
}
