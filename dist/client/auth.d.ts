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
import type { ClientAuth } from "./http.js";
export declare const SELF_HOSTED_KEY: RegExp;
export declare const CLOUD_KEY: RegExp;
type Fs = Pick<typeof nodeFs, "readFileSync" | "writeFileSync" | "mkdirSync" | "chmodSync" | "renameSync" | "unlinkSync">;
/** The on-disk token cache: { version: 1, tokens: { "<baseUrl>|<username>": { token, savedAt } } }. */
export declare function tokenCache(file: string, fs?: Fs, now?: () => number): {
    get: (key: string) => string | null;
    set: (key: string, token: string) => void;
    drop: (key: string) => void;
};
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
/** The credential the config's variables describe; throws auth errors that name variables, never values. */
export declare function createAuth(o: AuthOptions): ClientAuth;
export {};
