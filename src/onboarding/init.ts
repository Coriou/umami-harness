/**
 * `init`: set umami-harness up in a project in one command. It finds the project root, detects the tracker tag
 * (website id, instance) and Umami variable names, optionally stores a key in the dotenv file, matches the website
 * through the API when a credential is available, writes a minimal strict config, installs the agent skill and an
 * npm script, warns when the dotenv file is not git-ignored, then runs doctor.
 *
 * Non-interactive with flags or --yes; on a terminal, missing values are asked for, with detected defaults.
 */

import { existsSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { CLOUD_KEY, SELF_HOSTED_KEY, createAuth } from "../client/auth.js";
import { baseUrlOf } from "../client/flavor.js";
import { createUmamiClient } from "../client/http.js";
import { credentialEnv, type Env } from "../config/load.js";
import { realish } from "../config/paths.js";
import { CONFIG_FILE, HOSTNAME_RE, KEY_RE, UUID_RE, checkInstanceUrl, checkTimezone } from "../config/spec.js";
import type { InstanceConfig, LoadedConfig } from "../config/types.js";
import { validateConfig } from "../config/validate.js";
import { HarnessError, configError, usageError } from "../errors.js";
import { HARNESS_VERSION } from "../version.js";
import { writeEnvValue } from "../admin/dotenv-write.js";
import type { Prompt } from "../cli/command.js";
import { detectProject, type Detected } from "./detect.js";
import { secretFileExposure } from "./doctor.js";
import { NPX_COMMAND, RELEASE_URL, addHarnessDependency, harnessScript, installCommand, readPackageJson, runCommand, setScript } from "./package-json.js";
import { defaultTarget, installSkill, SKILL_TARGETS, type SkillTarget } from "./skill.js";

export const SCHEMA_URL = (v: string = HARNESS_VERSION): string => `https://raw.githubusercontent.com/Coriou/umami-harness/v${v}/schema/config.schema.json`;
const KEY_VAR = "UMAMI_API_KEY";
const PLACEHOLDER_ID = "00000000-0000-4000-8000-000000000000";

/** The project root: the nearest directory upward holding package.json or .git, else `cwd`. */
export function projectRoot(cwd: string): string {
  for (let d = resolve(cwd); ; d = dirname(d)) {
    if (existsSync(join(d, "package.json")) || existsSync(join(d, ".git"))) return d;
    if (dirname(d) === d) return resolve(cwd);
  }
}

export interface InitOptions {
  cwd: string;
  env: Env;
  now: number;
  url?: string | undefined;
  cloud?: boolean;
  region?: string | undefined;
  websiteId?: string | undefined;
  websiteName?: string | undefined;
  key?: string | undefined;
  hostname?: string | undefined;
  timezone?: string | undefined;
  /** claude | agents | none; undefined: decided by --yes / the prompt. */
  skill?: string | undefined;
  /** --agents-md [FILE]: "" for the default file. */
  agentsMd?: string | undefined;
  /** The npm script name; null with --no-script. */
  script?: string | null | undefined;
  /** --npx: the script runs the pinned npx form instead of adding a devDependency. */
  npx?: boolean;
  yes?: boolean;
  force?: boolean;
  prompt?: Prompt | undefined;
  fetch?: typeof fetch | undefined;
  sleep?: ((ms: number) => Promise<void>) | undefined;
  addSecrets: (...s: string[]) => void;
  log: (line: string) => void;
}

export interface FileChange {
  path: string;
  action: string;
  note?: string;
}

export interface InitData {
  root: string;
  config: string;
  detected: Detected[];
  website: { key: string; id: string; name: string | null; hostnames: string[]; timezone: string; source: string };
  instance: InstanceConfig;
  credential: { variable: string; source: "flag" | "environment" | ".env" | null };
  run: string;
  files: FileChange[];
  warnings: string[];
  next: string[];
}

const distinct = (xs: Detected[], kind: Detected["kind"]): Detected[] => {
  const seen = new Map<string, Detected>();
  for (const x of xs) if (x.kind === kind && !seen.has(x.value)) seen.set(x.value, x);
  return [...seen.values()];
};

/** A config key from a website name or hostname. */
export function websiteKey(name: string | null | undefined, hostname?: string): string {
  const base = (name || hostname || "site").toLowerCase().replace(/^www\./, "").replace(/\.[a-z]{2,}$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return KEY_RE.test(base) ? base : "site";
}

async function choose(prompt: Prompt | undefined, question: string, options: string[], fallback?: string): Promise<string | null> {
  if (!prompt) return null;
  const answer = (await prompt(`${question}${options.length ? `\n${options.map((o, i) => `  ${i + 1}. ${o}`).join("\n")}\n` : " "}`, fallback)).trim();
  const n = Number(answer);
  if (options.length && Number.isInteger(n) && n >= 1 && n <= options.length) return options[n - 1] as string;
  return answer || fallback || null;
}

export async function runInit(o: InitOptions): Promise<InitData> {
  const root = projectRoot(o.cwd);
  const configFile = join(root, CONFIG_FILE);
  const show = (p: string): string => relative(o.cwd, p) || p;
  if (existsSync(configFile) && !o.force) {
    throw configError("CONFIG_EXISTS", `${show(configFile)} already exists`, 'check it with "umami-harness doctor"; pass --force to write a new one');
  }
  const warnings: string[] = [];
  const files: FileChange[] = [];
  if (o.skill !== undefined && !["none", "claude", "agents"].includes(o.skill)) {
    throw usageError("BAD_VALUE", `--skill is claude, agents or none (got "${o.skill}")`, "choose --skill agents, --skill claude or --skill none");
  }
  const { found: detected, truncated } = detectProject(root);
  if (truncated) warnings.push("project scan reached its file limit. Check the detected instance and website id against the tracker tag");

  // Instance.
  if (o.cloud && o.url) throw usageError("CONFLICTING_OPTIONS", "--url and --cloud are exclusive");
  if (o.region !== undefined && !o.cloud) throw usageError("OPTION_NOT_APPLICABLE", "--region goes with --cloud");
  if (o.region !== undefined && o.region !== "eu" && o.region !== "us") throw usageError("BAD_VALUE", `--region is eu or us (got "${o.region}")`);
  let instance: InstanceConfig;
  if (o.cloud) instance = { cloud: true, ...(o.region ? { region: o.region as "eu" | "us" } : {}) };
  else {
    let url = o.url;
    const scripts = distinct(detected, "script");
    if (!url && scripts.length === 1 && (o.yes || !o.prompt)) url = (scripts[0] as Detected).value;
    if (!url && o.prompt) url = (await choose(o.prompt, "Umami instance URL (where your tracker script loads from, e.g. https://umami.example.com, or \"cloud\"):", scripts.map((s) => s.value), scripts[0]?.value)) ?? undefined;
    if (!url) {
      throw usageError("MISSING_OPTION", scripts.length > 1 ? `several Umami instances found (${scripts.map((s) => `${s.value} in ${s.source}`).join(", ")}): pick one` : "no Umami instance found in the project", "pass --url https://your-umami.example.com (self-hosted) or --cloud (Umami Cloud)");
    }
    if (url === "cloud") instance = { cloud: true };
    else {
      url = url.replace(/\/+$/, "");
      const bad = checkInstanceUrl(url);
      if (bad) throw usageError("BAD_VALUE", `--url ${bad}`, "pass the Umami instance's address, e.g. https://umami.example.com");
      instance = { url };
    }
  }
  const cloud = "cloud" in instance;
  const baseUrl = baseUrlOf(instance);

  // Credential: --key is stored in the dotenv file (never echoed); otherwise the environment or .env.
  const dotenvFile = join(root, ".env");
  let credentialSource: InitData["credential"]["source"] = null;
  if (o.key !== undefined) {
    o.addSecrets(o.key);
    if (!(cloud ? CLOUD_KEY : SELF_HOSTED_KEY).test(o.key)) {
      throw usageError("BAD_VALUE", cloud ? '--key does not look like an Umami Cloud API key ("api_" followed by the key)' : '--key does not look like an Umami API key ("umami_" and 32 letters or digits; the 14-character keyPrefix shown in Umami is not the key)', "copy the whole key, shown once when it was created; nothing was written");
    }
  }
  const pseudo: LoadedConfig = { config: validateConfig({ version: 1, instance, websites: { site: { id: o.websiteId && UUID_RE.test(o.websiteId) ? o.websiteId : PLACEHOLDER_ID } } }, CONFIG_FILE), file: configFile, root, display: show(configFile), discovered: true };
  const creds = credentialEnv(pseudo, { env: o.env });
  o.addSecrets(...Object.entries(creds.values).filter(([n]) => n !== pseudo.config.credentials.usernameEnv).map(([, v]) => v.value)); // not the username
  let key = o.key;
  if (key) credentialSource = "flag";
  else if (creds.values[KEY_VAR]) {
    key = creds.values[KEY_VAR].value;
    credentialSource = creds.values[KEY_VAR].source;
  }

  if (!o.cloud && !o.url && (!o.prompt || o.yes) && (key || creds.values[pseudo.config.credentials.passwordEnv])) {
    throw usageError("MISSING_OPTION", "confirm the detected instance before sending a credential", `verify the tracker address, then run init again with ${cloud ? "--cloud" : `--url ${baseUrl}`}`);
  }
  const exposure = secretFileExposure(dotenvFile);
  let ignoreFirst: string | null = null;
  if (exposure?.kind === "unverified") {
    const message = "cannot verify whether Git tracks the .env file";
    if (o.key !== undefined) throw configError("DOTENV_NOT_IGNORED", message, "check git status, or use UMAMI_API_KEY in the environment without --key-env");
    warnings.push(message);
  } else if (exposure) {
    const rel = relative(exposure.top, exposure.target);
    const ignore = relative(realish(o.cwd), join(exposure.top, ".gitignore"));
    const fix = `${exposure.kind === "tracked" ? `untrack "${rel}" with git rm --cached first, then ` : ""}add "${rel}" to ${ignore}`;
    if (o.key !== undefined) throw configError("DOTENV_NOT_IGNORED", `${rel} is ${exposure.kind === "tracked" ? "tracked by git" : "not git-ignored"}. No key was written`, `${fix}, then retry init or use the environment without --key-env`);
    if (existsSync(dotenvFile) || !key) warnings.push(`${rel} is not safe for a key yet. ${fix}`);
    if (!key) ignoreFirst = `${fix}   (before a key is written there)`;
  }

  // Website.
  if (o.websiteId && o.websiteName) throw usageError("CONFLICTING_OPTIONS", "--website-id and --website-name are exclusive");
  if (o.websiteId && !UUID_RE.test(o.websiteId)) throw usageError("BAD_VALUE", `--website-id is not a website id (a UUID): "${o.websiteId}"`, "copy it from Umami: Settings → Websites → the website → Website ID (or data-website-id in the tracker tag)");
  let listing: { id: string; name: string | null; domain: string | null }[] | null = null;
  let listingError: string | null = null;
  if (key) {
    try {
      const auth = createAuth({ values: { [KEY_VAR]: key }, names: { apiKeyEnv: KEY_VAR, usernameEnv: "-", passwordEnv: "-" }, baseUrl, cloud });
      const client = createUmamiClient({ baseUrl, flavor: cloud ? "cloud" : "self-hosted", websiteId: PLACEHOLDER_ID, auth, env: o.env, maxTries: 2, timeoutMs: 15_000, ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.sleep ? { sleep: o.sleep } : {}), log: o.log });
      const body = (await client.get("/api/websites", { includeTeams: 1, pageSize: 100 })) as { data?: { id?: unknown; name?: unknown; domain?: unknown }[] | null } | null;
      listing = (body?.data ?? []).filter((w) => typeof w?.id === "string").map((w) => ({ id: String(w.id), name: typeof w.name === "string" ? w.name : null, domain: typeof w.domain === "string" ? w.domain : null }));
    } catch (e) {
      if (e instanceof HarnessError && (e.kind === "auth" || e.kind === "network" || e.kind === "upstream")) {
        if (o.key !== undefined && e.kind === "auth") throw new HarnessError({ kind: "auth", code: e.code, message: `the key given with --key is refused by ${baseUrl}: ${e.message}`, fix: "check the key and the instance; nothing was written" });
        listingError = e.message.split("\n")[0] ?? e.message;
      } else throw e;
    }
  }
  const ids = distinct(detected, "website_id");
  let id = o.websiteId?.toLowerCase();
  let source = id ? "--website-id" : "";
  if (o.websiteName) {
    if (!listing) throw usageError("MISSING_OPTION", `--website-name needs a working API key to look the name up${listingError ? ` (${listingError})` : ""}`, `pass --website-id UUID instead, or set ${KEY_VAR} (or --key-env NAME) to a working key`);
    const hits = listing.filter((w) => (w.name ?? "").toLowerCase() === o.websiteName?.toLowerCase());
    if (hits.length !== 1) throw usageError("BAD_VALUE", hits.length ? `several websites are named "${o.websiteName}": pass --website-id` : `no website named "${o.websiteName}" is visible to this key (visible: ${listing.map((w) => w.name).join(", ") || "none"})`, "pass --website-id UUID (Umami 3.4.x lists a team's websites to its owners and managers only)");
    id = (hits[0] as { id: string }).id;
    source = "--website-name";
  }
  if (!id && ids.length === 1) {
    id = (ids[0] as Detected).value;
    source = (ids[0] as Detected).source;
  }
  if (!id && ids.length > 1) {
    const picked = await choose(o.prompt, "Several website ids are in the tracker tags; which one?", ids.map((d) => `${d.value} (${d.source})`));
    if (picked) {
      id = picked.split(" ")[0];
      source = "prompt";
    } else throw usageError("MISSING_OPTION", `several website ids found: ${ids.map((d) => `${d.value} in ${d.source}`).join(", ")}`, "pass --website-id UUID");
  }
  if (!id && listing?.length === 1) {
    id = (listing[0] as { id: string }).id;
    source = "the only website the key sees";
  }
  if (!id && listing && listing.length > 1) {
    const picked = await choose(o.prompt, "Which website?", listing.map((w) => `${w.id} ${w.name ?? ""}${w.domain ? ` (${w.domain})` : ""}`));
    if (picked) {
      id = picked.split(" ")[0];
      source = "prompt";
    } else throw usageError("MISSING_OPTION", `the key sees ${listing.length} websites: ${listing.map((w) => `${w.name ?? "?"} (${w.id})`).join(", ")}`, "pass --website-id UUID or --website-name NAME");
  }
  if (!id && o.prompt) {
    const answer = await choose(o.prompt, "Website id (Umami: Settings → Websites → the website → Website ID):", []);
    if (answer) {
      id = answer.toLowerCase();
      source = "prompt";
    }
  }
  if (!id) {
    const why = !key ? ", and no API key to list the websites" : listing ? ", and the key's user lists no website (Umami 3.4.x lists a team's websites to its owners and managers only)" : `, and the websites could not be listed (${listingError ?? "no answer"})`;
    throw usageError("MISSING_OPTION", `no website id found (no data-website-id in the project${why})`, `pass --website-id UUID (Umami: Settings → Websites → the website → Website ID)${key ? "" : `, or set ${KEY_VAR} (or --key-env NAME) to look it up`}`);
  }
  if (!UUID_RE.test(id)) throw usageError("BAD_VALUE", `not a website id (a UUID): "${id}"`);
  const listed = listing?.find((w) => w.id.toLowerCase() === id?.toLowerCase()) ?? null;
  if (listing && !listed) warnings.push(`website ${id} is not in the key's website listing (normal for a view-only key on Umami 3.4.x); doctor checks that it is readable`);

  // Hostnames and timezone.
  let hostnames: string[] = [];
  if (o.hostname !== undefined) {
    hostnames = o.hostname.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
    const bad = hostnames.filter((h) => !HOSTNAME_RE.test(h));
    if (bad.length) throw usageError("BAD_VALUE", `--hostname: not a hostname: ${bad.join(", ")}`, "give bare hostnames, e.g. --hostname www.example.com,example.com");
  } else if (listed?.domain && HOSTNAME_RE.test(listed.domain.toLowerCase())) {
    hostnames = [listed.domain.toLowerCase()];
  } else if (o.prompt && !o.yes) {
    const answer = await o.prompt("Production hostname(s), comma-separated (empty: count every hostname): ", "");
    hostnames = answer.split(",").map((h) => h.trim().toLowerCase()).filter((h) => HOSTNAME_RE.test(h));
  }
  if (!hostnames.length) warnings.push("no production hostname set: every hostname counts (localhost and previews too); set websites.<key>.hostnames, or re-run with --hostname");
  const machineTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const timezone = o.timezone ?? machineTz;
  const badTz = checkTimezone(timezone);
  if (badTz) throw usageError("BAD_VALUE", `--timezone: ${badTz}`);

  const siteKey = websiteKey(listed?.name, hostnames[0]);
  const config = {
    $schema: SCHEMA_URL(),
    version: 1,
    instance,
    websites: { [siteKey]: { id, ...(hostnames.length ? { hostnames } : {}), timezone } },
  };
  validateConfig(JSON.parse(JSON.stringify(config)), CONFIG_FILE); // never write a config the loader would refuse
  // Write the key, then the config.
  if (o.key !== undefined) {
    const w = writeEnvValue(dotenvFile, KEY_VAR, o.key);
    files.push({ path: show(w.path), action: w.action, note: `${KEY_VAR}, mode 0600${w.previousMode !== null && w.previousMode !== 0o600 ? ` (was ${w.previousMode.toString(8).padStart(4, "0")})` : ""}` });
  }
  const existed = existsSync(configFile);
  writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
  files.push({ path: show(configFile), action: existed ? "replaced" : "created" });

  // npm script.
  const pkg = readPackageJson(root);
  let scriptName = harnessScript(pkg);
  let installed = false;
  if (pkg && o.script !== null) {
    const name = o.script ?? "umami";
    // The default: a devDependency on the release tarball, so each call runs the installed bin (under a second)
    // instead of resolving the package through npx (several seconds per call).
    const value = o.npx ? NPX_COMMAND() : "umami-harness";
    const current = (pkg.json.scripts as Record<string, unknown> | undefined)?.[name];
    const keeps = current !== undefined && current !== value && !o.force;
    if (!o.npx && !keeps && addHarnessDependency(pkg) === "added") {
      installed = true;
      files.push({ path: show(pkg.file), action: "added", note: `devDependency umami-harness ${RELEASE_URL()}` });
    }
    const r = setScript(pkg, name, value, Boolean(o.force));
    if (r === "kept") warnings.push(`package.json already has a different "${name}" script: kept (--force replaces it, --script NAME picks another name)`);
    else {
      scriptName = name;
      if (r !== "unchanged") files.push({ path: show(pkg.file), action: r, note: `script "${name}"` });
    }
  }
  const run = runCommand(root, scriptName);

  // Agent integration.
  const targets: { target: SkillTarget; file?: string }[] = [];
  if (o.skill !== undefined && o.skill !== "none") {
    targets.push({ target: o.skill as SkillTarget });
  }
  if (o.agentsMd !== undefined) targets.push({ target: "agents-md", ...(o.agentsMd ? { file: o.agentsMd } : {}) });
  if (o.skill === undefined && o.agentsMd === undefined) {
    const auto = defaultTarget(root);
    if (o.yes) {
      if (auto) targets.push({ target: auto });
    } else if (o.prompt) {
      const answer = (await o.prompt(`Install the agent skill? (${SKILL_TARGETS.join(", ")}, none) [${auto ?? "none"}]: `, auto ?? "none")).trim() || (auto ?? "none");
      if (SKILL_TARGETS.includes(answer as SkillTarget)) targets.push({ target: answer as SkillTarget });
    }
  }
  for (const t of targets) {
    const w = installSkill({ target: t.target, root, run, file: t.file, force: Boolean(o.force) });
    files.push({ path: show(join(root, w.path)), action: w.action });
  }

  const next = key
    ? [`${run} doctor`, `${run} traffic`, `${run} events`]
    : cloud
      ? [`add ${KEY_VAR}=… to .env (Umami Cloud: Settings → API keys)`, `${run} doctor`, `${run} traffic`]
      : [`add ${KEY_VAR}=… to .env: the API key of a view-only Umami user`, `or, as the Umami admin: UMAMI_ADMIN_PASSWORD_FILE=<file outside the project, mode 0600> ${run} provision agent   (a dry run; review it, then add --apply, which writes the key)`, `${run} doctor`, `${run} traffic`];
  if (ignoreFirst) next.unshift(ignoreFirst);
  if (installed) next.unshift(`${installCommand(root)}   (installs the umami-harness devDependency init added; the "${scriptName}" script needs it)`);
  if (!targets.length && o.skill !== "none") {
    const auto = defaultTarget(root);
    next.push(auto ? `${run} install-skill ${auto}   (teaches your coding agent the commands and the rules)` : `${run} install-skill agents   (optional, or choose claude or agents-md)`);
  }
  return {
    root, config: show(configFile), detected, website: { key: siteKey, id, name: listed?.name ?? null, hostnames, timezone, source },
    instance, credential: { variable: KEY_VAR, source: credentialSource }, run, files, warnings, next,
  };
}

export function renderInit(d: InitData, doctorText: string | null): string {
  const lines = [`umami-harness: setting up ${d.root}`];
  const kinds: Record<Detected["kind"], string> = { website_id: "website id", script: "instance", env_name: "variable" };
  if (d.detected.length) lines.push("detected:", ...d.detected.map((x) => `  ${kinds[x.kind]} ${x.value} (${x.source})`));
  else lines.push("detected in the project files: nothing (no tracker tag with data-website-id, no UMAMI_* variable)");
  lines.push(`website "${d.website.key}": ${d.website.id}${d.website.name ? ` "${d.website.name}"` : ""} (from ${d.website.source}); hostnames ${d.website.hostnames.join(", ") || "none (all count)"}; timezone ${d.website.timezone}`);
  lines.push(`instance: ${"cloud" in d.instance ? `Umami Cloud${d.instance.region ? ` (${d.instance.region})` : ""}` : d.instance.url}; credential: ${d.credential.source ? `${d.credential.variable} from ${d.credential.source === "flag" ? "--key (stored in .env)" : d.credential.source}` : "none yet"}`);
  lines.push("files:", ...d.files.map((f) => `  ${f.action.padEnd(9)} ${f.path}${f.note ? ` (${f.note})` : ""}`));
  for (const w of d.warnings) lines.push(`! ${w}`);
  if (doctorText) lines.push("", "doctor:", ...doctorText.split("\n").map((l) => (l ? `  ${l}` : l)));
  lines.push("", "next:", ...d.next.map((n) => `  ${n}`));
  return lines.join("\n");
}
