/**
 * Finding and loading the config file, and reading the credential variables it names. This module and
 * cli/main.ts are the only places that read process.env (a test enforces it).
 *
 * Discovery: --config PATH, then UMAMI_HARNESS_CONFIG, then a walk up from cwd to the nearest directory holding
 * the file; the walk stops at the first directory containing `.git` (inclusive) or at the filesystem root. The
 * project root is the config file's directory.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { HarnessError, configError } from "../errors.js";
import { readDotenv } from "./dotenv.js";
import { displayPath, isInside, protectedRoots, tokenCachePath, type Env } from "./paths.js";
import { realTarget } from "./private-file.js";
import { CONFIG_FILE } from "./spec.js";
import type { HarnessConfig, LoadedConfig } from "./types.js";
import { parseConfigJson, validateConfig } from "./validate.js";

export type { Env };

/** The process environment (the one place the library reads it, besides the CLI entry). */
export const processEnv = (): Env => process.env;

export interface LoadOptions {
  cwd?: string;
  configPath?: string;
  env?: Env;
}

/** The config file to use, or a CONFIG_NOT_FOUND error. */
export function findConfig(o: LoadOptions = {}): { file: string; discovered: boolean } {
  const cwd = resolve(o.cwd ?? process.cwd());
  const env = o.env ?? processEnv();
  const explicit = o.configPath ?? env.UMAMI_HARNESS_CONFIG;
  if (explicit) {
    const file = resolve(cwd, explicit);
    if (!existsSync(file) || !statSync(file).isFile()) {
      throw configError("CONFIG_NOT_FOUND", `no config file at ${file}${o.configPath ? " (--config)" : " (UMAMI_HARNESS_CONFIG)"}`, o.configPath ? "check the --config path" : "check UMAMI_HARNESS_CONFIG, or unset it to use the project's umami-harness.config.json");
    }
    return { file, discovered: false };
  }
  let dir = cwd;
  for (;;) {
    const file = join(dir, CONFIG_FILE);
    if (existsSync(file)) return { file, discovered: true };
    const stop = existsSync(join(dir, ".git")) || dirname(dir) === dir;
    if (stop) throw configError("CONFIG_NOT_FOUND", `no ${CONFIG_FILE} in ${cwd} or its parents up to ${dir}`, 'run "umami-harness init" in your project root');
    dir = dirname(dir);
  }
}

// Only immutable snapshots read by this module can carry project policy into connect().
const fromDisk = new WeakSet<LoadedConfig>();
export function checkedSnapshot(snapshot: LoadedConfig): LoadedConfig {
  if (fromDisk.has(snapshot)) return snapshot;
  validateConfig(snapshot.config, snapshot.display); // keep field-specific diagnostics
  throw configError("CONFIG_INVALID", "connect needs an unmodified snapshot of the config file", "pass the result of loadConfig() directly, or use configPath");
}

/** Read, parse and validate a config file. */
export function loadConfigFile(file: string, o: { cwd?: string; discovered?: boolean } = {}): LoadedConfig {
  const cwd = resolve(o.cwd ?? process.cwd());
  const display = displayPath(file, cwd);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    throw configError("CONFIG_NOT_FOUND", `cannot read ${display} (${(e as NodeJS.ErrnoException).code ?? "error"})`, "check the file's permissions");
  }
  const config = validateConfig(parseConfigJson(text, display), display);
  const snapshot = Object.freeze({ config, file, root: dirname(file), display, discovered: o.discovered ?? true });
  fromDisk.add(snapshot);
  return snapshot;
}

/** Find and load the config. Throws HarnessError (kind config). */
export function loadConfig(o: LoadOptions = {}): LoadedConfig {
  const { file, discovered } = findConfig(o);
  return loadConfigFile(file, { ...(o.cwd ? { cwd: o.cwd } : {}), discovered });
}

/** The selected website's key: `--website`, else defaultWebsite, else the only entry. */
export function selectWebsite(config: HarnessConfig, key?: string): string {
  const keys = Object.keys(config.websites);
  if (key !== undefined) {
    if (!keys.includes(key)) throw configError("WEBSITE_UNKNOWN", `no website "${key}" in the config (websites: ${keys.join(", ")})`, "pass one of the configured keys to --website, or add the website to the config");
    return key;
  }
  return config.defaultWebsite ?? (keys[0] as string);
}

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
export function credentialEnv(loaded: LoadedConfig, o: { env?: Env; dotenvPath?: string | undefined; cwd?: string; extraNames?: readonly string[]; environmentOnly?: boolean } = {}): CredentialEnv {
  const env = o.env ?? processEnv();
  const c = loaded.config.credentials;
  const names = [...new Set([c.apiKeyEnv, c.usernameEnv, c.passwordEnv, ...(o.extraNames ?? [])])];
  const dotenvSetting = o.environmentOnly ? false : (o.dotenvPath ?? loaded.config.dotenv);
  const dotenvFile = dotenvSetting === false ? null : resolve(o.dotenvPath ? (o.cwd ?? process.cwd()) : loaded.root, dotenvSetting);
  // The config's dotenv must stay in the project: a cloned repository's config must not read ~/.aws/credentials or
  // any KEY=VALUE file elsewhere (symlinks resolved). The project is its root and every checkout of its Git
  // repository (main checkout and worktrees), so a worktree's .env linked to the main checkout's is in. The user's
  // own --dotenv may point anywhere.
  if (dotenvFile && !o.dotenvPath && !protectedRoots(loaded.root).some((r) => isInside(r, dotenvFile))) {
    throw new HarnessError({
      kind: "config", code: "DOTENV_OUTSIDE_PROJECT",
      message: `dotenv in ${loaded.display} resolves outside the project (${loaded.root}) and every checkout of its repository: a config may only read a dotenv file inside its project`,
      fix: "move the file into the project and set dotenv to its relative path, or pass --dotenv PATH yourself",
    });
  }
  const file = dotenvFile ? readDotenv(dotenvFile) : null;
  const values: Record<string, EnvValue> = {};
  for (const name of names) {
    const fromEnv = env[name];
    if (fromEnv) values[name] = { value: fromEnv, source: "environment" };
    else if (file?.[name]) values[name] = { value: file[name], source: ".env" };
  }
  return { values, dotenvFile, dotenvFound: file !== null };
}

/** The token cache path, refused inside the project or any checkout of its repository. */
export function tokenCacheFor(loaded: LoadedConfig, env: Env = processEnv()): string {
  const { path: file, fromEnv } = tokenCachePath(env);
  const path = realTarget(file);
  const inside = protectedRoots(loaded.root).find((r) => isInside(r, path));
  if (inside) {
    throw new HarnessError({
      kind: "config",
      code: "TOKEN_CACHE_IN_PROJECT",
      message: `the token cache ${path} is inside the project (${inside}${inside === loaded.root ? "" : ", a checkout of its repository"}): a login token must live outside it`,
      fix: fromEnv ? "unset UMAMI_HARNESS_TOKEN_CACHE (the default is ~/.cache/umami-harness/tokens.json) or point it outside the project" : "set UMAMI_HARNESS_TOKEN_CACHE to a path outside the project",
    });
  }
  return path;
}
