/**
 * Finding and loading the config file, and reading the credential variables it names. This module and
 * cli/main.ts are the only places that read process.env (a test enforces it).
 *
 * Discovery: --config PATH, then UMAMI_HARNESS_CONFIG, then a walk up from cwd to the nearest directory holding
 * the file; the walk stops at the first directory containing `.git` (inclusive) or at the filesystem root. The
 * project root is the config file's directory.
 */
import { type Env } from "./paths.js";
import type { HarnessConfig, LoadedConfig } from "./types.js";
export type { Env };
/** The process environment (the one place the library reads it, besides the CLI entry). */
export declare const processEnv: () => Env;
export interface LoadOptions {
    cwd?: string;
    configPath?: string;
    env?: Env;
}
/** The config file to use, or a CONFIG_NOT_FOUND error. */
export declare function findConfig(o?: LoadOptions): {
    file: string;
    discovered: boolean;
};
export declare function checkedSnapshot(snapshot: LoadedConfig): LoadedConfig;
/** Read, parse and validate a config file. */
export declare function loadConfigFile(file: string, o?: {
    cwd?: string;
    discovered?: boolean;
}): LoadedConfig;
/** Find and load the config. Throws HarnessError (kind config). */
export declare function loadConfig(o?: LoadOptions): LoadedConfig;
/** The selected website's key: `--website`, else defaultWebsite, else the only entry. */
export declare function selectWebsite(config: HarnessConfig, key?: string): string;
export type CredentialSource = "environment" | ".env";
export interface EnvValue {
    value: string;
    source: CredentialSource;
}
export interface CredentialEnv {
    /** Each variable the config names, with where it came from (absent when set nowhere). */
    values: Record<string, EnvValue>;
    /** The dotenv file consulted (absolute), or null when disabled. */
    dotenvFile: string | null;
    dotenvFound: boolean;
}
/**
 * The credential variables the config names, from the process environment (wins) or the dotenv file. Only the
 * named variables are read from the file; nothing is injected into process.env.
 */
export declare function credentialEnv(loaded: LoadedConfig, o?: {
    env?: Env;
    dotenvPath?: string | undefined;
    cwd?: string;
    extraNames?: readonly string[];
    environmentOnly?: boolean;
}): CredentialEnv;
/** The token cache path, refused inside the project or any checkout of its repository. */
export declare function tokenCacheFor(loaded: LoadedConfig, env?: Env): string;
