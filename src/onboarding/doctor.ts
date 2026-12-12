/**
 * `doctor`: every check that decides whether umami-harness works in this project, in order, each
 * pass / warn / fail / skip with a fix. A check whose prerequisite failed is skipped. --offline stops after the
 * local checks. Runs without a config (that is its first check).
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { createAuth } from "../client/auth.js";
import { detectVersion, versionVerdict, type UmamiVersion } from "../client/detect.js";
import { baseUrlOf, urlPath } from "../client/flavor.js";
import { createUmamiClient, isCleartextRemote, type ClientAuth, type UmamiClient } from "../client/http.js";
import { credentialEnv, findConfig, loadConfigFile, tokenCacheFor, type Env } from "../config/load.js";
import { proofsFile, readProof } from "../config/proofs.js";
import { realTarget } from "../config/private-file.js";
import { gitInfoExclude, gitTop, isGitTracked, realish } from "../config/paths.js";
import { isCloud, type LoadedConfig } from "../config/types.js";
import { readCatalogue } from "../core/catalogue/index.js";
import { hostFilter } from "../core/segments.js";
import { HarnessError } from "../errors.js";
import { PROFILES } from "../privacy/profiles.js";
import { SUPPORTED_UMAMI, compareVersions } from "../version.js";
import { NODE_FLOOR, nodeTooOld } from "../cli/node.js";

/** info: worth knowing, nothing to do (e.g. the exact Umami version is hidden by its telemetry setting). */
export type CheckStatus = "pass" | "info" | "warn" | "fail" | "skip";
export interface Check {
  id: string;
  status: CheckStatus;
  message: string;
  fix?: string;
  /** The configured website the check is about, when it is about one. */
  website?: string;
}
export interface DoctorData {
  config: string | null;
  checks: Check[];
  summary: Record<CheckStatus, number>;
}

export interface DoctorOptions {
  cwd: string;
  env: Env;
  configPath?: string | undefined;
  dotenvPath?: string | undefined;
  offline?: boolean;
  fetch?: typeof fetch | undefined;
  sleep?: ((ms: number) => Promise<void>) | undefined;
  now: number;
  nodeVersion?: string;
  addSecrets?: (...s: string[]) => void;
  log?: (line: string) => void;
  /** The total time one request may take (default 15 s here: doctor is a quick check). */
  timeoutMs?: number | undefined;
}

const DAY = 86_400_000;
const PROVISION = "umami-harness provision agent (a dry run first; then --apply)";
const firstLine = (e: unknown): string => (e instanceof Error ? (e.message.split("\n")[0] ?? "") : String(e));

/* ------------------------------------------------------------------ .gitignore */

/** A .gitignore pattern as a regular expression over a path relative to the .gitignore's directory. */
function ignoreRegex(pattern: string): RegExp {
  let p = pattern.replace(/\/$/, "");
  // A leading "**/" matches in every directory, the top one included.
  const anyDepth = p.startsWith("**/");
  if (anyDepth) p = p.slice(3);
  const anchored = p.startsWith("/") || p.slice(0, -1).includes("/");
  p = p.replace(/^\//, "");
  const body = p.split("").map((c, i, all) => {
    if (c === "*") return all[i + 1] === "*" ? "" : all[i - 1] === "*" ? ".*" : "[^/]*";
    if (c === "?") return "[^/]";
    return /[.+^${}()|[\]\\]/.test(c) ? `\\${c}` : c;
  }).join("");
  return new RegExp(`${anyDepth ? "(^|.*/)" : anchored ? "^" : "(^|/)"}${body}(/|$)`);
}

/**
 * git's own answer, `git check-ignore -q --no-index` (read-only; every ignore source: .gitignore files,
 * info/exclude, core.excludesFile), or null when git is not on PATH or cannot answer here. Never on Windows: there
 * a bare `git` resolves in the current directory (the project, which could commit a git.exe) before PATH.
 */
function gitCheckIgnore(file: string, top: string, platform: string): boolean | null {
  if (platform === "win32") return null;
  if (!existsSync(join(top, ".git"))) return null; // not a checkout: nothing for git to say
  try {
    const r = spawnSync("git", ["check-ignore", "-q", "--no-index", "--", relative(top, file).split(sep).join("/")], { cwd: top, stdio: "ignore", timeout: 5000, windowsHide: true });
    if (r.error) return null;
    return r.status === 0 ? true : r.status === 1 ? false : null;
  } catch {
    return null;
  }
}

/** Whether the lines of one ignore file decide `rel` (true: ignored, false: re-included, null: no match). */
function lastMatch(text: string, rel: string): boolean | null {
  let out: boolean | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const negate = line.startsWith("!");
    if (ignoreRegex(negate ? line.slice(1) : line).test(rel)) out = !negate;
  }
  return out;
}

/**
 * Whether `file` is git-ignored in the checkout at `top`. Asks git (`git check-ignore`) when it can; without git, a
 * model: `.git/info/exclude`, then each .gitignore from the top down to the file's directory (a later match wins).
 * The model does not read core.excludesFile. `git: false` forces the model (tests); so does Windows.
 */
export function isGitIgnored(file: string, top: string, o: { git?: boolean; platform?: string } = {}): boolean {
  const viaGit = o.git === false ? null : gitCheckIgnore(file, top, o.platform ?? process.platform);
  if (viaGit !== null) return viaGit;
  let ignored = lastMatch(gitInfoExclude(top), relative(top, file).split(sep).join("/")) ?? false;
  const dirs: string[] = [];
  for (let d = dirname(file); ; d = dirname(d)) {
    dirs.unshift(d);
    if (d === top || dirname(d) === d) break;
  }
  for (const d of dirs) {
    const gi = join(d, ".gitignore");
    if (!existsSync(gi)) continue;
    const m = lastMatch(readFileSync(gi, "utf8"), relative(d, file).split(sep).join("/"));
    if (m !== null) ignored = m;
  }
  return ignored;
}

/**
 * How a file that holds a credential could reach git: null when it cannot (outside a repository, or ignored and
 * untracked), "tracked" when git already tracks it, "not_ignored" when one `git add .` would commit it.
 */
export function secretFileExposure(file: string): { kind: "tracked" | "not_ignored" | "unverified"; top: string; target: string } | null {
  const target = realish(realTarget(file));
  const top = gitTop(dirname(target));
  if (!top) return null;
  // ls-files handles v4 path compression, split indexes and worktrees. Fall back for offline environments.
  const rel = relative(top, target).split(sep).join("/");
  const result = process.platform === "win32" ? null : spawnSync("git", ["--literal-pathspecs", "ls-files", "--error-unmatch", "--", rel], { cwd: top, stdio: "ignore", timeout: 5000 });
  const tracked = result?.status === 0 ? true : result?.status === 1 ? false : isGitTracked(target, top);
  if (tracked === null) return { kind: "unverified", top, target };
  if (tracked) return { kind: "tracked", top, target };
  return isGitIgnored(target, top) ? null : { kind: "not_ignored", top, target };
}

/* ------------------------------------------------------------------ the checks */

export async function runDoctor(o: DoctorOptions): Promise<{ data: DoctorData; loaded: LoadedConfig | null; version: UmamiVersion | null }> {
  const checks: Check[] = [];
  const add = (c: Check): void => void checks.push(c);
  const skip = (id: string, why: string, website?: string): void => add({ id, status: "skip", message: why, ...(website ? { website } : {}) });
  const log = o.log ?? (() => {});

  // node.version
  const old = nodeTooOld(o.nodeVersion);
  add(old ? { id: "node.version", status: "fail", message: old, fix: `install Node.js ${NODE_FLOOR} or newer (https://nodejs.org), then run again` } : { id: "node.version", status: "pass", message: `Node.js ${o.nodeVersion ?? process.versions.node}` });

  // config.found, config.valid
  let loaded: LoadedConfig | null = null;
  let file: string | null = null;
  try {
    const found = findConfig({ cwd: o.cwd, env: o.env, ...(o.configPath ? { configPath: o.configPath } : {}) });
    file = found.file;
    add({ id: "config.found", status: "pass", message: `${relative(o.cwd, found.file) || found.file}${found.discovered ? "" : " (given explicitly)"}` });
    loaded = loadConfigFile(found.file, { cwd: o.cwd, discovered: found.discovered });
    const w = Object.keys(loaded.config.websites);
    add({ id: "config.valid", status: "pass", message: `${w.length} website${w.length === 1 ? "" : "s"} (${w.join(", ")}) on ${isCloud(loaded.config.instance) ? "Umami Cloud" : baseUrlOf(loaded.config.instance)}` });
  } catch (e) {
    if (!(e instanceof HarnessError)) throw e;
    if (!file) add({ id: "config.found", status: "fail", message: e.message, fix: e.fix ?? 'run "umami-harness init" in your project root' });
    add(file ? { id: "config.valid", status: "fail", message: e.message, ...(e.fix ? { fix: e.fix } : {}) } : { id: "config.valid", status: "skip", message: "no config" });
  }
  if (!loaded) {
    for (const id of ["privacy.profile", "credential.present", "credential.format", "dotenv.ignored", "token_cache.location", "catalogue.readable", "instance.tls", "instance.reachable", "instance.is_umami", "instance.version", "credential.works", "credential.least_privilege", "website.readable", "website.hostnames", "data.arriving"]) skip(id, "needs a valid config");
    return { data: summarise(null, checks), loaded: null, version: null };
  }
  const config = loaded.config;
  const cloud = isCloud(config.instance);
  const baseUrl = baseUrlOf(config.instance);
  const websites = Object.entries(config.websites);

  // privacy.profile
  const profile = config.privacy.profile;
  if (profile === "strict") add({ id: "privacy.profile", status: "pass", message: "strict (anonymous aggregates only)" });
  else add({ id: "privacy.profile", status: "warn", message: `"${profile}" is active (${loaded.display}): it unlocks ${(PROFILES[profile]?.unlocked ?? []).join(", ")}; every affected answer is flagged` });

  // credential.present, credential.format
  const names = config.credentials;
  // A dotenv the harness may not or cannot read (outside the project, a directory, unreadable) is a failed check,
  // not an abort: the environment's credentials still count and the other checks still run.
  let dotenvProblem: Check | null = null;
  let creds: ReturnType<typeof credentialEnv>;
  try {
    creds = credentialEnv(loaded, { env: o.env, ...(o.dotenvPath ? { dotenvPath: o.dotenvPath, cwd: o.cwd } : {}) });
  } catch (e) {
    const setting = o.dotenvPath ?? config.dotenv;
    const shown = setting === false ? "the dotenv file" : o.dotenvPath ? o.dotenvPath : `${setting} (dotenv in ${loaded.display})`;
    dotenvProblem = e instanceof HarnessError
      ? { id: "dotenv.ignored", status: "fail", message: e.message, ...(e.fix ? { fix: e.fix } : {}) }
      : { id: "dotenv.ignored", status: "fail", message: `cannot read ${shown} (${(e as NodeJS.ErrnoException).code ?? "error"})`, fix: "make it a readable KEY=VALUE file, point dotenv at one, or pass --dotenv PATH" };
    creds = credentialEnv(loaded, { env: o.env, environmentOnly: true });
  }
  // Every credential value is scrubbed from the output except the username, which is not a secret (status prints it).
  o.addSecrets?.(...Object.entries(creds.values).filter(([n]) => n !== config.credentials.usernameEnv).map(([, v]) => v.value));
  const where = (name: string): string => (creds.values[name]?.source === "environment" ? "the environment" : creds.dotenvFile ? relative(o.cwd, creds.dotenvFile) || creds.dotenvFile : ".env");
  let auth: ClientAuth | null = null;
  const present = [names.apiKeyEnv, ...(cloud ? [] : [names.usernameEnv, names.passwordEnv])].filter((n) => creds.values[n]);
  if (!present.length) {
    add({
      id: "credential.present", status: "fail",
      message: `no credential: ${names.apiKeyEnv} is not set in the environment or ${dotenvProblem ? "a usable dotenv file (see dotenv.ignored)" : creds.dotenvFile ? (relative(o.cwd, creds.dotenvFile) || creds.dotenvFile) : "a dotenv file (dotenv is false)"}`,
      fix: cloud ? `create an API key in Umami Cloud (Settings → API keys) and add ${names.apiKeyEnv}=… to .env` : `add ${names.apiKeyEnv}=… to .env with the API key of a view-only Umami user; ${PROVISION} makes one`,
    });
    skip("credential.format", "no credential");
  } else {
    add({ id: "credential.present", status: "pass", message: present.map((n) => `${n} from ${where(n)}`).join(", ") });
    try {
      auth = createAuth({ values: Object.fromEntries(Object.entries(creds.values).map(([k, v]) => [k, v.value])), names, baseUrl, cloud, cacheFile: () => tokenCacheFor(loaded, o.env), warn: log });
      add({ id: "credential.format", status: "pass", message: auth.kind === "password" ? `username + password (${names.usernameEnv}, ${names.passwordEnv}): a login, token cached outside the project` : `${names.apiKeyEnv} is well-formed${cloud ? " (Umami Cloud key)" : ""}` });
    } catch (e) {
      add({ id: "credential.format", status: "fail", message: firstLine(e), ...(e instanceof HarnessError && e.fix ? { fix: e.fix } : {}) });
    }
  }

  // dotenv.ignored
  if (dotenvProblem) add(dotenvProblem);
  else if (creds.dotenvFile && creds.dotenvFound) {
    const exposure = secretFileExposure(creds.dotenvFile);
    const file = exposure?.target ?? realish(realTarget(creds.dotenvFile));
    const top = gitTop(dirname(file));
    const rel = relative(realish(loaded.root), file) || file;
    if (!top) add({ id: "dotenv.ignored", status: "pass", message: `${rel} (not in a git repository)` });
    else if (exposure?.kind === "unverified") add({ id: "dotenv.ignored", status: "fail", message: `cannot verify whether Git tracks ${rel}`, fix: "check the Git index with git status, or use a dotenv file outside the repository" });
    else if (exposure?.kind === "tracked") add({ id: "dotenv.ignored", status: "fail", message: `${rel} holds credentials and is TRACKED by git (a .gitignore line does not untrack it)`, fix: `git rm --cached ${relative(top, file).split(sep).join("/")}, make sure it is git-ignored, and rotate the key if it was ever pushed` });
    else if (!exposure) add({ id: "dotenv.ignored", status: "pass", message: `${rel} is git-ignored` });
    else add({ id: "dotenv.ignored", status: "fail", message: `${rel} holds credentials and is not covered by a .gitignore (one git add . commits the key)`, fix: `add "${relative(top, file).split(sep).join("/")}" to ${join(relative(realish(o.cwd), top) || ".", ".gitignore")}` });
  } else {
    skip("dotenv.ignored", creds.dotenvFile ? `no ${relative(o.cwd, creds.dotenvFile) || creds.dotenvFile} file` : "dotenv is false");
  }

  // token_cache.location
  if (auth?.kind === "password") {
    try {
      add({ id: "token_cache.location", status: "pass", message: tokenCacheFor(loaded, o.env) });
    } catch (e) {
      add({ id: "token_cache.location", status: "fail", message: firstLine(e), ...(e instanceof HarnessError && e.fix ? { fix: e.fix } : {}) });
    }
  } else skip("token_cache.location", "no password login");

  // catalogue.readable
  for (const [key, w] of websites) {
    if (w.events.catalogue.kind === "none") {
      skip("catalogue.readable", "no event catalogue configured (events cannot list never-fired events)", key);
      continue;
    }
    try {
      const cat = await readCatalogue(w.events.catalogue, loaded.root);
      add({ id: "catalogue.readable", status: "pass", website: key, message: `${cat.names?.length ?? 0} event names (${w.events.catalogue.kind}: ${"path" in w.events.catalogue ? w.events.catalogue.path : ""})` });
    } catch (e) {
      add({ id: "catalogue.readable", status: "fail", website: key, message: firstLine(e), fix: e instanceof HarnessError && e.fix ? e.fix : `check websites.${key}.events.catalogue in ${loaded.display}` });
    }
  }

  // instance.tls
  if (cloud) skip("instance.tls", "Umami Cloud");
  else if (isCleartextRemote(baseUrl)) add({ id: "instance.tls", status: "warn", message: `${baseUrl} is plain http:// to another host: the credential crosses the network unencrypted`, fix: "serve Umami over https:// and change instance.url" });
  else add({ id: "instance.tls", status: "pass", message: baseUrl.startsWith("https:") ? "served over https" : "plain http, but to this machine (loopback)" });

  const remote = ["instance.reachable", "instance.is_umami", "instance.version", "credential.works", "credential.least_privilege", "website.readable", "website.hostnames", "data.arriving"];
  if (o.offline) {
    for (const id of remote) skip(id, "--offline");
    return { data: summarise(loaded, checks), loaded, version: null };
  }

  const clientFor = (websiteId: string): UmamiClient => createUmamiClient({
    baseUrl, flavor: cloud ? "cloud" : "self-hosted", websiteId, auth, env: o.env, log, maxTries: 2, timeoutMs: o.timeoutMs ?? 15_000,
    ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.sleep ? { sleep: o.sleep } : {}), now: () => o.now,
  });
  const [firstKey, first] = websites[0] as [string, (typeof websites)[number][1]];
  const client = clientFor(first.id);

  // instance.reachable, instance.is_umami
  let reachable = false;
  if (cloud) {
    skip("instance.is_umami", "Umami Cloud");
    if (!auth) skip("instance.reachable", "Umami Cloud is checked with the credential (none usable)");
    else reachable = true; // decided by credential.works (Cloud has no public heartbeat)
  } else {
    try {
      const hb = (await client.heartbeat()) as { ok?: unknown } | null;
      reachable = true;
      add({ id: "instance.reachable", status: "pass", message: `${baseUrl} answers` });
      if (hb?.ok === true) add({ id: "instance.is_umami", status: "pass", message: "the heartbeat is Umami's ({\"ok\":true})" });
      else {
        reachable = false;
        add({ id: "instance.is_umami", status: "fail", message: `${baseUrl}${urlPath("self-hosted", "/api/heartbeat")} answers JSON, but not Umami's heartbeat`, fix: "check instance.url: it must be the Umami instance's address (with its base path, if any), not the site's" });
      }
    } catch (e) {
      const h = e instanceof HarnessError ? e : null;
      if (h?.code === "UMAMI_NOT_JSON" || h?.kind === "upstream") {
        add({ id: "instance.reachable", status: "pass", message: `${baseUrl} answers` });
        add({ id: "instance.is_umami", status: "fail", message: `${baseUrl} is not an Umami instance: ${firstLine(e)}`, fix: `check instance.url (curl ${baseUrl}/api/heartbeat must print {"ok":true}); a proxy or login page in front of Umami answers HTML` });
      } else {
        add({ id: "instance.reachable", status: "fail", message: firstLine(e), fix: h?.fix ?? `check instance.url and the network (curl ${baseUrl}/api/heartbeat)` });
        skip("instance.is_umami", "unreachable");
      }
    }
  }
  if (!reachable) {
    for (const id of remote.slice(2)) skip(id, cloud ? "no usable credential" : "the instance did not answer as Umami");
    return { data: summarise(loaded, checks), loaded, version: null };
  }

  // instance.version
  let version: UmamiVersion | null = null;
  try {
    version = await detectVersion(client, { now: () => o.now });
    const verdict = versionVerdict(version);
    const newest = SUPPORTED_UMAMI.tested[SUPPORTED_UMAMI.tested.length - 1];
    if (version.value === "cloud") add({ id: "instance.version", status: "pass", message: "Umami Cloud (supported, unverified)" });
    else if (verdict === "version_unsupported") add({ id: "instance.version", status: "fail", message: `Umami ${version.value} is older than ${SUPPORTED_UMAMI.floor}, the oldest this harness supports (API keys and the report endpoints arrived in 3.4.0)`, fix: `upgrade Umami to ${SUPPORTED_UMAMI.floor} or newer` });
    else if (verdict === "version_untested") add({ id: "instance.version", status: "warn", message: `Umami ${version.value} is newer than the newest tested (${newest})`, fix: "check for a newer umami-harness; report anything that breaks" });
    else if (verdict === "version_inexact") add({ id: "instance.version", status: "info", message: `Umami ${version.value} (telemetry is off, so the exact version is hidden; tested: ${SUPPORTED_UMAMI.tested.join(", ")}; a release after ${newest} is untested)` });
    else if (verdict === "unknown") add({ id: "instance.version", status: "info", message: `the Umami version could not be detected (telemetry off and the probes inconclusive); supported: ${SUPPORTED_UMAMI.floor} or newer` });
    else add({ id: "instance.version", status: "pass", message: `Umami ${version.value} (${version.source === "telemetry" ? "exact" : "probed"}; tested: ${SUPPORTED_UMAMI.tested.join(", ")})` });
  } catch (e) {
    add({ id: "instance.version", status: "warn", message: `the Umami version could not be detected: ${firstLine(e)}` });
  }

  // credential.works
  if (!auth) {
    for (const id of remote.slice(3)) skip(id, "no usable credential");
    return { data: summarise(loaded, checks), loaded, version };
  }
  type Me = { user?: { username?: string; role?: string; isAdmin?: boolean } };
  let me: Me | null = null;
  try {
    me = (await client.get("/api/me")) as Me | null;
    o.addSecrets?.(...auth.secrets());
    add({ id: "credential.works", status: "pass", message: `the credential is accepted: user "${me?.user?.username ?? "?"}", role ${me?.user?.role ?? "?"}` });
    if (cloud) add({ id: "instance.reachable", status: "pass", message: `${baseUrl} answers` });
  } catch (e) {
    o.addSecrets?.(...auth.secrets());
    const h = e instanceof HarnessError ? e : null;
    if (cloud && h?.kind === "network") add({ id: "instance.reachable", status: "fail", message: firstLine(e), ...(h.fix ? { fix: h.fix } : {}) });
    add({
      id: "credential.works", status: "fail", message: firstLine(e),
      fix: h?.code === "CREDENTIAL_REFUSED" ? (auth.kind === "password" ? `the username or password is wrong (${names.usernameEnv}, ${names.passwordEnv})` : `the key was revoked, mistyped, or belongs to another instance: put a working key in ${names.apiKeyEnv}; ${PROVISION} makes one`) : (h?.fix ?? "see the message"),
    });
    for (const id of remote.slice(4)) skip(id, "the credential does not work");
    return { data: summarise(loaded, checks), loaded, version };
  }

  // credential.least_privilege
  const configured = new Set(websites.map(([, w]) => w.id.toLowerCase()));
  const proofOf = (username: string | undefined) => {
    try {
      return username ? readProof(proofsFile(tokenCacheFor(loaded, o.env)), { baseUrl, username, websiteIds: [...configured] }) : null;
    } catch {
      return null;
    }
  };
  let visible: { id: string; name?: string }[] | null = null;
  if (cloud) {
    skip("credential.least_privilege", "Umami Cloud keys act as their user and have no view-only role: keep the key private and the account's websites few");
  } else if (me?.user?.isAdmin || me?.user?.role === "admin") {
    add({ id: "credential.least_privilege", status: "fail", message: `the credential is an ADMIN's ("${me.user.username}"): it can read per-visitor data and change the instance, so the privacy guard is the only barrier`, fix: `use the API key of a view-only user in a team that owns only the configured websites: ${PROVISION}` });
  } else {
    const problems: string[] = [];
    /** Why the listing cannot prove anything (it passes only when it is complete and reliable). */
    let unproven: string | null = null;
    if (me?.user?.role !== "view-only") problems.push(`its global role is "${me?.user?.role}", not view-only`);
    try {
      const list = (await client.get("/api/websites", { includeTeams: 1, pageSize: 100 })) as { data?: { id: string; name?: string }[] | null; count?: unknown } | null;
      if (!Array.isArray(list?.data)) throw new Error("unreadable");
      visible = list.data.filter((w) => w && typeof w.id === "string");
      const extra = visible.filter((w) => w && !configured.has(String(w.id).toLowerCase()));
      if (extra.length) problems.push(`it sees ${extra.length} website(s) beyond the configured ones (${extra.map((w) => w.name ?? w.id).join(", ")})`);
      if (Number(list.count) > list.data.length) unproven = `Umami lists ${list.data.length} of ${String(list.count)} websites`;
      // 3.4.x lists a team's websites only to its owners and managers: a view-only member sees none of them.
      else if (!version || !(version.value === ">=3.5.0" || (/^\d+\.\d+\.\d+$/.test(version.value) && compareVersions(version.value, "3.5.0") >= 0))) unproven = `the website listing of Umami ${version?.value ?? "(version unknown)"} is a lower bound (3.4.x hides a team's websites from its view-only members)`;
    } catch {
      unproven = "the website listing could not be read";
    }
    const proof = unproven && !problems.length ? proofOf(me?.user?.username) : null;
    if (proof) add({ id: "credential.least_privilege", status: "pass", message: `user "${me?.user?.username}" is view-only; least privilege proven by provision check on ${proof.provedAt.slice(0, 10)} (the key alone cannot prove it: ${unproven})` });
    else if (problems.length) add({ id: "credential.least_privilege", status: "warn", message: `the credential's user "${me?.user?.username}": ${problems.join("; ")}`, fix: `${PROVISION}; then umami-harness provision check` });
    else if (unproven) add({ id: "credential.least_privilege", status: "warn", message: `user "${me?.user?.username}" is view-only, but least privilege is NOT established: ${unproven}`, fix: "as the Umami admin, run umami-harness provision check (it reads every team and website)" });
    else add({ id: "credential.least_privilege", status: "pass", message: `user "${me?.user?.username}" is view-only and lists no website beyond the configured ones (umami-harness provision check proves it)` });
  }

  // website.readable, website.hostnames, data.arriving: per configured website
  for (const [key, w] of websites) {
    const c = key === firstKey ? client : clientFor(w.id);
    type Range = { startDate?: string; endDate?: string };
    let range: Range | null = null;
    try {
      range = (await c.website("/daterange")) as Range | null;
      add({ id: "website.readable", status: "pass", website: key, message: `website "${key}" (${w.id}) is readable` });
    } catch (e) {
      const h = e instanceof HarnessError ? e : null;
      const sees = visible && visible.length ? `; the key's user can view: ${visible.slice(0, 5).map((v) => `${v.name ?? "?"} (${v.id})`).join(", ")}` : "";
      add({
        id: "website.readable", status: "fail", website: key, message: `website "${key}" (${w.id}) is not readable: ${firstLine(e)}`,
        fix: h?.code === "WEBSITE_NOT_READABLE" ? `either websites.${key}.id is wrong (Umami: Settings → Websites → the website → Website ID), or the key's user is not a member of the team that owns it (${PROVISION})${sees}` : (h?.fix ?? "see the message"),
      });
      skip("website.hostnames", "not readable", key);
      skip("data.arriving", "not readable", key);
      continue;
    }
    // The project's tracker hint ends every fix that points at the tracker tag.
    const hint = w.fixHints.tracker ? `; ${w.fixHints.tracker}` : "";
    // website.hostnames
    const since = { startAt: o.now - 30 * DAY, endAt: o.now };
    try {
      const rows = ((await c.website("/metrics", { ...since, type: "hostname", limit: 50 })) as { x?: unknown; y?: unknown }[] | null) ?? [];
      const seen = rows.filter((r) => typeof r?.x === "string").map((r) => ({ host: String(r.x), visitors: Number(r.y) || 0 }));
      const configuredHosts = new Set(w.hostnames);
      const silent = w.hostnames.filter((h) => !seen.some((s) => s.host === h && s.visitors > 0));
      const others = seen.filter((s) => !configuredHosts.has(s.host));
      const list = (xs: { host: string; visitors: number }[]): string => xs.map((s) => `${s.host} (${s.visitors})`).join(", ");
      if (!w.hostnames.length) {
        add({ id: "website.hostnames", status: "warn", website: key, message: `no hostnames configured: every hostname counts${seen.length ? `; seen in 30 days: ${list(seen)}` : ""}`, fix: `set websites.${key}.hostnames to the production hostname(s)${seen[0] ? `, e.g. ["${seen[0].host}"]` : ""}` });
      } else if (silent.length) {
        add({ id: "website.hostnames", status: "warn", website: key, message: `${silent.join(", ")} sent no visitor in 30 days${seen.length ? ` (seen: ${list(seen)})` : ""}`, fix: `check websites.${key}.hostnames (the exact hostname, www or not) and the tracker tag on that site${hint}` });
      } else if (others.length) {
        add({ id: "website.hostnames", status: "warn", website: key, message: `other hostnames send to this website: ${list(others)} (not counted)`, fix: `add data-domains="${w.hostnames.join(",")}" to the tracker tag so only production sends, or add a hostname to websites.${key}.hostnames${hint}` });
      } else {
        add({ id: "website.hostnames", status: "pass", website: key, message: `${w.hostnames.join(", ")} (and nothing else) sent visitors in 30 days` });
      }
    } catch (e) {
      add({ id: "website.hostnames", status: "warn", website: key, message: `could not list hostnames: ${firstLine(e)}` });
    }
    // data.arriving
    const last = range?.endDate ? Date.parse(range.endDate) : NaN;
    const hours = Number.isFinite(last) ? Math.round(((o.now - last) / 3_600_000) * 10) / 10 : null;
    if (hours === null) {
      add({ id: "data.arriving", status: "warn", website: key, message: "the website has no data yet", fix: `check that the site loads the Umami tracker with data-website-id="${w.id}"${hint}` });
    } else if (hours > w.staleHours) {
      add({ id: "data.arriving", status: "warn", website: key, message: `the last event is ${hours} h old (staleHours: ${w.staleHours})`, fix: `check the tracker tag on the site and that the instance accepts /api/send${hint}` });
    } else if (w.hostnames.length) {
      try {
        const s = (await c.website("/stats", { startAt: o.now - w.staleHours * 3_600_000, endAt: o.now, ...hostFilter(w.hostnames) })) as { pageviews?: unknown } | null;
        const views = Number((s?.pageviews as { value?: unknown } | undefined)?.value ?? s?.pageviews) || 0;
        if (views > 0) add({ id: "data.arriving", status: "pass", website: key, message: `last event ${hours} h ago; ${views} production pageview(s) in ${w.staleHours} h` });
        else add({ id: "data.arriving", status: "warn", website: key, message: `no pageview from ${w.hostnames.join(", ")} in ${w.staleHours} h (other hostnames still send)`, fix: `check the tracker tag on the production site (data-website-id, data-domains)${hint}` });
      } catch (e) {
        add({ id: "data.arriving", status: "warn", website: key, message: `could not read the last ${w.staleHours} h: ${firstLine(e)}` });
      }
    } else {
      add({ id: "data.arriving", status: "pass", website: key, message: `last event ${hours} h ago` });
    }
  }
  return { data: summarise(loaded, checks), loaded, version };
}

function summarise(loaded: LoadedConfig | null, checks: Check[]): DoctorData {
  const summary: Record<CheckStatus, number> = { pass: 0, info: 0, warn: 0, fail: 0, skip: 0 };
  for (const c of checks) summary[c.status]++;
  return { config: loaded ? loaded.display : null, checks, summary };
}

const MARK: Record<CheckStatus, string> = { pass: "✓", info: "i", warn: "!", fail: "✗", skip: "-" };

export function renderDoctor(d: DoctorData): string {
  const lines: string[] = [];
  for (const c of d.checks) {
    lines.push(`${MARK[c.status]} ${c.id}${c.website ? ` [${c.website}]` : ""}: ${c.message.split("\n").join("\n    ")}`);
    if (c.fix && (c.status === "warn" || c.status === "fail")) lines.push(`    fix: ${c.fix}`);
  }
  const s = d.summary;
  lines.push("", `${s.fail ? "NOT READY" : s.warn ? "ready, with warnings" : "ready"}: ${s.pass} passed, ${s.info ? `${s.info} info, ` : ""}${s.warn} warning${s.warn === 1 ? "" : "s"}, ${s.fail} failed, ${s.skip} skipped`);
  return lines.join("\n");
}

