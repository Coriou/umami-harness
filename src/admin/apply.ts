/**
 * Perform a plan's `todo` steps, in order, each through the admin allow-list. Every secret made here (the agent's
 * random password, its session token, the new key) is handed to `addSecrets` before it is sent anywhere, so no
 * output can carry it.
 */

import { relative } from "node:path";
import { HarnessError } from "../errors.js";
import { SELF_HOSTED_KEY } from "../client/auth.js";
import { keyPrefix, randomPassword, writeEnvValue } from "./dotenv-write.js";
import { AGENT_ROLE, AGENT_TEAM_ROLE, type AdminNames } from "./guard.js";
import type { AdminHttp } from "./http.js";
import type { AdminState, Plan } from "./plan.js";

export interface AppliedKey {
  prefix: string;
  name: string;
  envFile: string;
  envAction: "replaced" | "appended" | "created";
  mode: string;
  previousMode: string | null;
  otherKeys: number;
}

const octal = (m: number): string => m.toString(8).padStart(4, "0");
const contract = (message: string): HarnessError => new HarnessError({ kind: "upstream", code: "UMAMI_CONTRACT", message, fix: "nothing after this step was written: run the dry run again to see where things stand" });

export async function applyPlan(o: {
  http: AdminHttp; adminToken: string; state: AdminState; plan: Plan; names: AdminNames; envFile: string; keyVar: string; keyName: string;
  addSecrets: (...s: string[]) => void; log: (line: string) => void;
}): Promise<{ key: AppliedKey | null }> {
  const { http, adminToken, state, plan, names, log } = o;
  const todo = new Set(plan.steps.filter((s) => s.status === "todo").map((s) => s.id));
  let agent = state.users.find((u) => u.username === names.agentUsername) ?? null;
  let teamId = state.teams.find((t) => t.name === names.teamName)?.id ?? null;
  let agentPassword: string | null = null;
  const post = (path: string, body: Record<string, unknown>, token = adminToken) => http.request("POST", path, { token, body });

  if (todo.has("user")) {
    if (!agent) {
      agentPassword = randomPassword();
      o.addSecrets(agentPassword);
      const created = (await post("/api/users", { username: names.agentUsername, password: agentPassword, role: AGENT_ROLE })) as { id?: string } | null;
      if (!created?.id) throw contract("Umami created the user without returning its id");
      agent = { id: created.id, username: names.agentUsername, role: AGENT_ROLE };
      log(`done: user "${names.agentUsername}" created (${agent.id})`);
    } else {
      await post(`/api/users/${agent.id}`, { role: AGENT_ROLE });
      log(`done: ${names.agentUsername}'s global role set to ${AGENT_ROLE}`);
    }
  }
  if (!agent) throw new Error("no agent user after the user step (a bug)");
  if (todo.has("team")) {
    const created = (await post("/api/teams", { name: names.teamName })) as unknown;
    teamId = ((Array.isArray(created) ? created[0] : created) as { id?: string } | null)?.id ?? null;
    if (!teamId) throw contract("Umami created the team without returning its id");
    log(`done: team "${names.teamName}" created (${teamId})`);
  }
  if (todo.has("membership")) {
    const existing = state.teams.find((t) => t.id === teamId)?.members.find((m) => m.userId === agent?.id);
    if (existing) await post(`/api/teams/${teamId}/users/${agent.id}`, { role: AGENT_TEAM_ROLE });
    else await post(`/api/teams/${teamId}/users`, { userId: agent.id, role: AGENT_TEAM_ROLE });
    log(`done: ${names.agentUsername} is a ${AGENT_TEAM_ROLE} member of "${names.teamName}"`);
  }
  for (const site of state.sites) {
    if (todo.has(`transfer:${site.key}`)) {
      await post(`/api/websites/${site.id}/transfer`, { teamId });
      log(`done: website "${site.name}" moved to "${names.teamName}"`);
    }
  }
  for (const site of state.sites) {
    if (todo.has(`recorder:${site.key}`)) {
      await post(`/api/websites/${site.id}`, { replayConfig: null });
      log(`done: recorder (session replay, heatmaps) turned off on "${site.name}"`);
    }
  }
  let key: AppliedKey | null = null;
  if (todo.has("key")) {
    if (!agentPassword) {
      agentPassword = randomPassword();
      o.addSecrets(agentPassword);
      await post(`/api/users/${agent.id}`, { password: agentPassword });
      log(`done: ${names.agentUsername} given a fresh random password (not shown, not kept)`);
    }
    const session = await http.login(names.agentUsername, agentPassword, "the agent user");
    o.addSecrets(session.token);
    if (session.user.passwordChangeRequired) {
      // 3.5.x sets this for the seeded admin with its default password only; a created user never has it.
      throw contract(`Umami says ${names.agentUsername} must change its password before using the API (unexpected for a created user): set the key up by hand in the Umami UI`);
    }
    const existing = (await http.request("GET", "/api/me/api-keys", { token: session.token })) as unknown;
    const keys = (Array.isArray(existing) ? existing : ((existing as { data?: unknown[] } | null)?.data ?? [])) as { name?: string; keyPrefix?: string }[];
    const created = (await post("/api/me/api-keys", { name: o.keyName }, session.token)) as { key?: unknown } | null;
    const plain = created?.key;
    if (typeof plain !== "string" || !SELF_HOSTED_KEY.test(plain)) throw contract("Umami created the key but did not return it in the expected form: revoke it in the Umami UI (Settings → API keys of the agent user) and run again");
    o.addSecrets(plain);
    const written = writeEnvValue(o.envFile, o.keyVar, plain);
    key = { prefix: keyPrefix(plain), name: o.keyName, envFile: written.path, envAction: written.action, mode: octal(written.mode), previousMode: written.previousMode === null ? null : octal(written.previousMode), otherKeys: keys.length };
    const shown = relative(process.cwd(), written.path) || written.path;
    log(`done: key "${o.keyName}" (${key.prefix}…) created; ${o.keyVar} ${{ created: "written to", replaced: "replaced in", appended: "added to" }[written.action]} ${shown.startsWith("..") ? written.path : shown} (${written.action === "created" ? "a new file, " : ""}mode 0600)`);
    if (keys.length) log(`note: ${names.agentUsername} already had ${keys.length} other key(s) (${keys.map((k) => `${k.name ?? "?"} ${k.keyPrefix ?? ""}…`).join(", ")}): they work until revoked in the Umami UI`);
  }
  return { key };
}
