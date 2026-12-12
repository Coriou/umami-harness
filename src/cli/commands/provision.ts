/**
 * `provision agent` and `provision check`: the agents' least-privilege credential on a self-hosted Umami, run by
 * the owner with the Umami ADMIN password in a file. The result is an API key of a view-only user, member of a team
 * that owns only the configured websites, written to the dotenv file.
 *
 *   agent   the plan (dry run), then with --apply only the missing steps, then the read-back.
 *   check   the read-back alone.
 *
 * The admin calls go through their own allow-list (admin/guard.ts); the read-only client's allow-list is not
 * widened. The admin's session token is held in memory only.
 */

import { join, relative, resolve, sep } from "node:path";
import { baseUrlOf } from "../../client/flavor.js";
import { credentialEnv, tokenCacheFor } from "../../config/load.js";
import { proofsFile, recordProof } from "../../config/proofs.js";
import { displayPath } from "../../config/paths.js";
import { isCloud, type LoadedConfig } from "../../config/types.js";
import { HarnessError, configError, usageError } from "../../errors.js";
import { applyPlan, type AppliedKey } from "../../admin/apply.js";
import { hasEnvLine, keyNameFor, readAdminPassword } from "../../admin/dotenv-write.js";
import type { AdminNames } from "../../admin/guard.js";
import { createAdminHttp } from "../../admin/http.js";
import { buildPlan, readState, type Plan, type Step, type Transfer } from "../../admin/plan.js";
import { probeKey, readBack, type ReadBack } from "../../admin/readback.js";
import { readDotenv } from "../../config/dotenv.js";
import { secretFileExposure } from "../../onboarding/doctor.js";
import type { ConfigCommand, ConfigContext } from "../command.js";

export interface ProvisionData {
  mode: "dry-run" | "apply" | "check";
  instance: { baseUrl: string };
  websites: { key: string; id: string; name: string }[];
  envFile: string;
  keyVar: string;
  admin: string;
  agent: string;
  team: string;
  steps?: Step[];
  transfers?: Transfer[];
  shares?: Plan["shares"];
  key?: AppliedKey | null;
  writes?: string[];
  readBack: ReadBack | null;
}

/** The names provision uses, from the config (the team name defaults to "<first website key> (agents)"). */
export function adminNamesOf(loaded: LoadedConfig): AdminNames & { adminUsername: string } {
  const p = loaded.config.provision;
  return { agentUsername: p.agentUsername, teamName: p.teamName ?? `${Object.keys(loaded.config.websites)[0]} (agents)`, keyNamePrefix: p.keyNamePrefix, adminUsername: p.adminUsername };
}

const MARK: Record<string, string> = { satisfied: "ok       ", todo: "to do    ", done: "done     ", available: "available", blocked: "BLOCKED  " };
const modeText = (k: AppliedKey): string => (k.previousMode && k.previousMode !== k.mode ? `mode ${k.previousMode} → ${k.mode}` : `mode ${k.mode}`);
const fmtMembers = (xs: { username: string; role: string }[]): string => xs.map((m) => `${m.username} (${m.role})`).join(", ");

export function renderReadBack(rb: ReadBack): string {
  return [`read-back ${rb.ok ? "PASSED" : "FAILED"}:`, ...rb.assertions.map((a) => `  [${a.ok ? "ok  " : "FAIL"}] ${a.id}: ${a.detail}`)].join("\n");
}

export function renderProvision(r: ProvisionData): string {
  const sites = r.websites.map((w) => `"${w.name}" (${w.key})`).join(", ");
  const lines = [`Umami agent access on ${r.instance.baseUrl}: user "${r.agent}", team "${r.team}", website(s) ${sites}`];
  if (r.mode === "check") {
    lines.push(`key from ${r.keyVar} in ${r.envFile}`);
    if (r.readBack) lines.push(renderReadBack(r.readBack));
    return lines.join("\n");
  }
  const blocked = (r.steps ?? []).some((s) => s.status === "blocked");
  lines.push(r.mode === "dry-run" ? (blocked ? "plan (BLOCKED: fix the steps marked BLOCKED in the Umami UI, then run again):" : 'plan (dry run: nothing written; add --apply to do the steps marked "to do"):') : "applied:");
  const width = Math.max(10, ...(r.steps ?? []).map((s) => s.id.length));
  for (const s of r.steps ?? []) lines.push(`  [${MARK[s.status] ?? s.status}] ${s.id.padEnd(width)} ${s.detail}`);
  const past = r.mode === "apply";
  for (const t of r.transfers ?? []) {
    const w = r.websites.find((x) => x.key === t.website);
    lines.push(`transfer of "${w?.name ?? t.website}": it ${past ? "left" : "leaves"} ${t.from.kind === "none" ? "no owner" : `${t.from.kind} "${t.from.name}"`}.`);
    lines.push(`  ${past ? "lost" : "loses"} access: ${t.losesAccess.length ? fmtMembers(t.losesAccess) : "nobody"}; ${r.admin} keeps access (global admin role).`);
    if (t.fromKeeps.length) lines.push(`  ${t.from.kind} "${t.from.name}" keeps ${t.fromKeeps.map((x) => `"${x.name}"`).join(", ")}: the agent will NOT see ${t.fromKeeps.length > 1 ? "them" : "it"}.`);
  }
  for (const s of r.shares ?? []) {
    if (!s.count) continue;
    lines.push(`share links on "${r.websites.find((x) => x.key === s.website)?.name ?? s.website}": ${s.count}${s.links.map((l) => `\n  created ${l.createdAt ?? "?"}, sections: ${l.sections.join(", ") || "(none)"}`).join("")}`);
    lines.push("  a public share link opens the website's dashboard to anyone holding it; revoke it in the Umami UI (website settings, Share)");
  }
  if (r.key) lines.push(`key: ${r.key.prefix}… written to ${r.key.envFile} as ${r.keyVar} (${r.key.envAction}, ${modeText(r.key)})`);
  if (r.mode === "apply") lines.push(`writes: ${r.writes?.length ? r.writes.join("; ") : "none (everything was already in place)"}`);
  if (r.readBack) lines.push(renderReadBack(r.readBack));
  if (r.mode === "apply" && r.readBack?.ok) lines.push("next: umami-harness doctor");
  return lines.join("\n");
}

async function runProvision(ctx: ConfigContext) {
  const { args, loaded, env } = ctx;
  const sub = args.positional[0];
  if (!sub) throw usageError("MISSING_OPTION", "provision needs a subcommand: agent or check", "umami-harness help provision");
  if (sub !== "agent" && sub !== "check") throw usageError("UNKNOWN_COMMAND", `unknown provision subcommand "${sub}" (agent or check)`, "umami-harness help provision");
  if (sub === "check" && (args.flags.apply || args.flags["recorder-off"])) throw usageError("OPTION_NOT_APPLICABLE", "provision check takes no --apply or --recorder-off (it only reads)");
  const config = loaded.config;
  if (isCloud(config.instance)) {
    throw configError("CLOUD_UNSUPPORTED", "provision works on a self-hosted Umami only: Umami Cloud has no admin API", "in Umami Cloud, create an API key in Settings → API keys and set it in .env (the key acts as your user: keep it out of shared places)");
  }
  const names = adminNamesOf(loaded);
  const keyVar = config.credentials.apiKeyEnv;
  const passwordVar = config.provision.adminPasswordFileEnv;
  const dotenvSetting = args.opts.dotenv ?? (config.dotenv === false ? null : config.dotenv);
  if (dotenvSetting === null) {
    throw usageError("MISSING_OPTION", "provision writes the agent's key to a dotenv file, and the config sets dotenv to false", "pass --dotenv PATH (a git-ignored file), or set dotenv in the config");
  }
  const envFile = resolve(args.opts.dotenv ? ctx.cwd : loaded.root, dotenvSetting);
  const envShown = displayPath(envFile, ctx.cwd);
  const fileExposure = secretFileExposure(envFile);
  const exposure = args.flags.apply ? fileExposure : null;
  if (exposure?.kind === "unverified") {
    throw configError("DOTENV_NOT_IGNORED", `cannot verify whether Git tracks ${envShown}`, "check git status, or pass --dotenv PATH to a file outside the repository");
  }
  if (exposure && (exposure.kind === "tracked" || !args.flags.force)) {
    throw configError(
      "DOTENV_NOT_IGNORED",
      exposure.kind === "tracked" ? `${envShown} is tracked by git: provision would write the agent's key into a committed file` : `${envShown} is not git-ignored: provision would write the agent's key where one "git add ." commits it`,
      exposure.kind === "tracked" ? `git rm --cached ${relative(exposure.top, exposure.target).split(sep).join("/")} and git-ignore it (or pass --dotenv PATH to an ignored file), then run again` : `add "${relative(exposure.top, exposure.target).split(sep).join("/")}" to ${join(relative(ctx.cwd, exposure.top) || ".", ".gitignore")} (or pass --dotenv PATH to an ignored file), then run again; --force writes anyway`,
    );
  }
  const baseUrl = baseUrlOf(config.instance);
  const creds = credentialEnv(loaded, { env, extraNames: [passwordVar], ...(args.opts.dotenv ? { dotenvPath: args.opts.dotenv, cwd: ctx.cwd } : {}) });
  const password = readAdminPassword(passwordVar, creds.values[passwordVar]?.value);
  const secrets: string[] = [password];
  ctx.addSecrets(password);
  const addSecrets = (...s: string[]): void => {
    secrets.push(...s);
    ctx.addSecrets(...s);
  };
  const sites = Object.entries(config.websites).map(([key, w]) => ({ key, id: w.id }));
  const net = { baseUrl, keyVar, fetch: ctx.fetch, env, sleep: ctx.sleep, log: ctx.log };
  const http = createAdminHttp({ baseUrl, websiteIds: sites.map((s) => s.id), names, fetch: ctx.fetch, env, secrets: () => secrets, sleep: ctx.sleep, log: ctx.log });

  const admin = await http.login(names.adminUsername, password, "the admin");
  addSecrets(admin.token);
  if (admin.user.passwordChangeRequired) {
    throw new HarnessError({ kind: "auth", code: "CREDENTIAL_REFUSED", message: `Umami asks "${names.adminUsername}" to change its password before using the API (the seeded default password)`, fix: "log in to the Umami UI as that admin, set a new password, put it in the password file, and run again" });
  }
  if (!(admin.user.isAdmin || admin.user.role === "admin") || !admin.user.id) {
    throw new HarnessError({ kind: "auth", code: "NOT_ADMIN", message: `"${names.adminUsername}" is not an Umami admin (role ${admin.user.role ?? "?"}): provision needs the admin`, fix: "set provision.adminUsername in the config to an admin user, and its password in the password file" });
  }
  const adminUser = { id: admin.user.id, username: admin.user.username ?? names.adminUsername };
  if (creds.values[keyVar]?.source === "environment") {
    ctx.log(`note: ${keyVar} is set in the process environment: it overrides ${envShown} for the read commands`);
  }
  const fileKey = (): string | null => readDotenv(envFile)?.[keyVar] ?? null;

  const state = await readState(http, admin.token, sites);
  const head = {
    instance: { baseUrl }, websites: state.sites.map((s) => ({ key: s.key, id: s.id, name: s.name })), envFile: envShown, keyVar,
    admin: adminUser.username, agent: names.agentUsername, team: names.teamName,
  };

  /** A passed read-back is the least-privilege proof doctor cites (the agent's key alone cannot always prove it). */
  const prove = (rb: ReadBack): void => {
    if (!rb.ok) return;
    try {
      recordProof(proofsFile(tokenCacheFor(loaded, env)), { baseUrl, username: names.agentUsername, websiteIds: sites.map((x) => x.id), at: ctx.now });
    } catch (e) {
      ctx.log(`note: the least-privilege proof was not recorded (${e instanceof Error ? e.message : String(e)}): doctor cannot cite it`);
    }
  };

  if (sub === "check") {
    const rb = await readBack({ ...net, state, names, adminUser, key: fileKey(), recorderOff: false });
    prove(rb);
    const data: ProvisionData = { mode: "check", ...head, readBack: rb };
    return { data, text: renderProvision(data), exitCode: rb.ok ? 0 : 10 };
  }

  const keyName = keyNameFor(names.keyNamePrefix, ctx.now);
  const keyProbe = await probeKey(fileKey(), { ...net, websiteId: sites[0]?.id ?? "" });
  const recorderOff = Boolean(args.flags["recorder-off"]);
  const plan = buildPlan(state, { names, adminUser, keyProbe, recorderOff, envFile: envShown, keyVar, keyName, envFileHasKeyLine: hasEnvLine(envFile, keyVar) });
  const data: ProvisionData = {
    mode: args.flags.apply ? "apply" : "dry-run", ...head, steps: plan.steps, transfers: plan.transfers, shares: plan.shares, key: null, writes: [], readBack: null,
  };
  if (plan.blocked.length) {
    if (args.flags.apply) ctx.log("error: the plan is blocked; nothing was written");
    return { data, text: renderProvision(data), exitCode: 10 };
  }
  if (!args.flags.apply) {
    // Say now what --apply would refuse, so the reviewed dry run is the last step before it.
    const ignored = fileExposure && fileExposure.kind !== "unverified" ? relative(fileExposure.top, fileExposure.target).split(sep).join("/") : null;
    const warnings = !fileExposure ? [] : [{
      code: "dotenv_not_ignored",
      message: fileExposure.kind === "unverified" ? `--apply will refuse: cannot verify whether Git tracks ${envShown}`
        : `--apply will refuse: ${envShown} is ${fileExposure.kind === "tracked" ? "tracked by git" : "not git-ignored"}; ${fileExposure.kind === "tracked" ? `git rm --cached ${ignored} and git-ignore it` : `add "${ignored}" to ${join(relative(ctx.cwd, fileExposure.top) || ".", ".gitignore")}`} first`,
    }];
    return { data, text: renderProvision(data), warnings };
  }

  const applied = await applyPlan({ http, adminToken: admin.token, state, plan, names, envFile, keyVar, keyName, addSecrets, log: ctx.log });
  data.writes = [...http.writes];
  data.key = applied.key ? { ...applied.key, envFile: displayPath(applied.key.envFile, ctx.cwd) } : null;
  data.steps = plan.steps.map((s) => (s.status === "todo" ? { ...s, status: "done" as const } : s));
  const after = await readState(http, admin.token, sites);
  data.readBack = await readBack({ ...net, state: after, names, adminUser, key: fileKey(), recorderOff });
  prove(data.readBack);
  return { data, text: renderProvision(data), exitCode: data.readBack.ok ? 0 : 10 };
}

export const provision: ConfigCommand = {
  name: "provision",
  needs: "config",
  summary: "set up (agent) or verify (check) a least-privilege agent credential (self-hosted, admin password in a file)",
  synopsis: "agent [--apply] [--recorder-off] | check",
  maxPositionals: 1,
  options: [
    { name: "apply", kind: "boolean", help: "agent: do the steps marked \"to do\" (without it: a dry run, nothing written)" },
    { name: "recorder-off", kind: "boolean", help: "agent: also turn session replay and heatmaps off on the configured websites" },
    { name: "force", kind: "boolean", help: "agent: write the key even when the dotenv file is not git-ignored" },
  ],
  details: [
    "agent: a view-only user (provision.agentUsername), a team (provision.teamName) owning only the configured",
    "websites, the user a team-view-only member of it, the websites moved to it, and an API key of the user written",
    "to the dotenv file under credentials.apiKeyEnv (mode 0600). A dry run first: it lists who loses access when a",
    "website moves. Each step is idempotent; a second run reports everything satisfied.",
    "check: the read-back alone (the key's user, its role, what it can and cannot read, the team's members).",
    "",
    "The admin password is read from the file the variable provision.adminPasswordFileEnv names (default",
    "UMAMI_ADMIN_PASSWORD_FILE; environment or .env; chmod 600). It is never taken on the command line.",
    "Self-hosted Umami only. Exit 10 when the plan is blocked or the read-back fails.",
  ],
  run: runProvision,
};
