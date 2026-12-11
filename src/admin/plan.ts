/**
 * Provision's plan: read the instance's state as admin, then one step per part of the target state, each
 * satisfied / todo / available / blocked. The target state, for the configured websites:
 *   user        the agent user, global role view-only (created with a random password, never shown)
 *   team        the agents' team, the admin its owner, owning ONLY the configured websites
 *   membership  the agent a team-view-only member of it
 *   transfer:K  each configured website K moved to that team (the dry run lists who loses access)
 *   recorder:K  session replay / heatmaps OFF, only with --recorder-off (otherwise "available" when on)
 *   key         an API key of the agent in the dotenv file
 */

import { configError } from "../errors.js";
import { HarnessError } from "../errors.js";
import { AGENT_ROLE, AGENT_TEAM_ROLE, type AdminNames } from "./guard.js";
import type { AdminHttp } from "./http.js";

export interface StateUser {
  id: string;
  username: string;
  role: string;
}
export interface StateMember {
  userId: string;
  username: string | null;
  role: string;
}
export interface StateTeam {
  id: string;
  name: string;
  members: StateMember[];
}
export interface StateWebsite {
  id: string;
  name: string;
  domain?: string;
  teamId: string | null;
  userId: string | null;
}
export interface StateSite extends StateWebsite {
  key: string;
  recorderOn: boolean;
  replay: { replayEnabled: boolean; heatmapEnabled: boolean };
  shares: { count: number; links: { createdAt: string | null; sections: string[] }[] };
}
export interface AdminState {
  users: StateUser[];
  teams: StateTeam[];
  websites: StateWebsite[];
  sites: StateSite[];
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object";
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** Everything the plan needs, read as admin. Only the fields used are kept (listings carry share slugs: dropped). */
export async function readState(http: AdminHttp, token: string, sites: readonly { key: string; id: string }[]): Promise<AdminState> {
  const [users, teams, websites, ...perSite] = await Promise.all([
    http.listAll("/api/admin/users", token),
    http.listAll("/api/admin/teams", token),
    http.listAll("/api/admin/websites", token),
    ...sites.map(async (s) => {
      let row: unknown;
      try {
        row = await http.request("GET", `/api/websites/${s.id}`, { token });
      } catch (e) {
        if (e instanceof HarnessError && e.status === 404) row = null;
        else throw e;
      }
      if (!isObj(row) || typeof row.id !== "string") {
        throw configError("WEBSITE_UNKNOWN", `website "${s.key}" (${s.id}) does not exist on this instance`, `check websites.${s.key}.id in the config (Umami: Settings → Websites → the website → Website ID)`);
      }
      const shares = (await http.request("GET", `/api/websites/${s.id}/shares`, { token, query: { page: 1, pageSize: 100 } })) as { count?: unknown; data?: unknown } | null;
      return { key: s.key, row, shares };
    }),
  ]);
  const site = (p: { key: string; row: Record<string, unknown>; shares: { count?: unknown; data?: unknown } | null }): StateSite => {
    const replay = isObj(p.row.replayConfig) ? p.row.replayConfig : {};
    const list = Array.isArray(p.shares?.data) ? (p.shares.data as unknown[]).filter(isObj) : [];
    return {
      key: p.key, id: String(p.row.id), name: String(p.row.name ?? ""), ...(typeof p.row.domain === "string" ? { domain: p.row.domain } : {}),
      teamId: str(p.row.teamId), userId: str(p.row.userId),
      recorderOn: p.row.recorderEnabled === true || replay.replayEnabled === true || replay.heatmapEnabled === true,
      replay: { replayEnabled: replay.replayEnabled === true, heatmapEnabled: replay.heatmapEnabled === true },
      shares: {
        count: Number(p.shares?.count ?? list.length),
        // The slug (the link itself) is never kept: only when it was made and what it opens.
        links: list.map((s) => ({ createdAt: str(s.createdAt), sections: Object.entries(isObj(s.parameters) ? s.parameters : {}).filter(([, v]) => v === true).map(([k]) => k) })),
      },
    };
  };
  return {
    users: users.filter(isObj).map((u) => ({ id: String(u.id), username: String(u.username), role: String(u.role) })),
    teams: teams.filter(isObj).map((t) => ({
      id: String(t.id), name: String(t.name),
      members: (Array.isArray(t.members) ? t.members : []).filter(isObj).map((m) => ({
        userId: String(m.userId ?? (isObj(m.user) ? m.user.id : "")), username: isObj(m.user) ? str(m.user.username) : null, role: String(m.role),
      })),
    })),
    websites: websites.filter(isObj).map((w) => ({ id: String(w.id), name: String(w.name ?? ""), ...(typeof w.domain === "string" ? { domain: w.domain } : {}), teamId: str(w.teamId), userId: str(w.userId) })),
    sites: (perSite as { key: string; row: Record<string, unknown>; shares: { count?: unknown; data?: unknown } | null }[]).map(site),
  };
}

export type KeyProbe =
  | { status: "missing" }
  | { status: "malformed" }
  | { status: "refused"; prefix: string }
  | { status: "valid"; prefix: string; user: { id?: string; username?: string; role?: string; isAdmin?: boolean } };

export type StepStatus = "satisfied" | "todo" | "done" | "available" | "blocked";
export interface Step {
  id: string;
  status: StepStatus;
  detail: string;
}
export interface Transfer {
  website: string;
  from: { kind: "team" | "user" | "none"; id: string | null; name: string | null };
  losesAccess: { username: string; role: string }[];
  adminKeepsAccess: true;
  fromKeeps: { id: string; name: string }[];
}
export interface Plan {
  steps: Step[];
  transfers: Transfer[];
  shares: { website: string; count: number; links: { createdAt: string | null; sections: string[] }[] }[];
  blocked: Step[];
}

export interface PlanOptions {
  names: AdminNames;
  adminUser: { id: string; username: string };
  keyProbe: KeyProbe;
  recorderOff: boolean;
  /** The dotenv file as shown, and the key variable. */
  envFile: string;
  keyVar: string;
  keyName: string;
  /** Whether the file has a key line (null: the file does not exist). */
  envFileHasKeyLine: boolean | null;
}

const fmtMembers = (xs: { username: string | null; userId?: string; role: string }[]): string => xs.map((m) => `${m.username ?? m.userId} (${m.role})`).join(", ");

export function buildPlan(state: AdminState, o: PlanOptions): Plan {
  const { names, adminUser, keyProbe } = o;
  const steps: Step[] = [];
  const add = (id: string, status: StepStatus, detail: string): void => void steps.push({ id, status, detail });
  const agent = state.users.find((u) => u.username === names.agentUsername) ?? null;
  const named = state.teams.filter((t) => t.name === names.teamName);
  const team = named.length === 1 ? (named[0] as StateTeam) : null;
  const siteIds = new Set(state.sites.map((s) => s.id.toLowerCase()));

  // user
  if (!agent) add("user", "todo", `create user "${names.agentUsername}" with the global role ${AGENT_ROLE} (a random password, never shown)`);
  else if (agent.role !== AGENT_ROLE) add("user", "todo", `set ${names.agentUsername}'s global role to ${AGENT_ROLE} (now ${agent.role})`);
  else add("user", "satisfied", `user "${names.agentUsername}" exists, global role ${AGENT_ROLE}`);

  // team
  if (named.length > 1) {
    add("team", "blocked", `${named.length} teams are named "${names.teamName}" (${named.map((t) => t.id).join(", ")}): delete or rename the extra ones in the Umami UI, then run again`);
  } else if (!team) {
    add("team", "todo", `create team "${names.teamName}" (owner: ${adminUser.username})`);
  } else {
    const problems: string[] = [];
    if (!team.members.some((m) => m.userId === adminUser.id && m.role === "team-owner")) problems.push(`${adminUser.username} is not its team-owner (fix it in the Umami UI)`);
    const others = state.websites.filter((w) => w.teamId === team.id && !siteIds.has(w.id.toLowerCase()));
    if (others.length) problems.push(`it also owns ${others.map((w) => `"${w.name}" (${w.id})`).join(", ")}, which the agent would then read: move them to another team in the Umami UI, or add them to the config`);
    // Every member of the team reads the websites: nobody but the admin (its owner) and the agent may be in it.
    const extra = team.members.filter((m) => m.userId !== adminUser.id && m.userId !== agent?.id);
    if (extra.length) problems.push(`it also has the members ${fmtMembers(extra)}, who read the websites through it: remove them from the team in the Umami UI (Settings → Teams → "${names.teamName}" → Members)`);
    if (problems.length) add("team", "blocked", `team "${names.teamName}" (${team.id}): ${problems.join("; ")}`);
    else add("team", "satisfied", `team "${names.teamName}" exists (${team.id}), owner ${adminUser.username}, owns nothing but the configured websites`);
  }

  // membership
  const member = agent && team ? team.members.find((m) => m.userId === agent.id) : null;
  if (member && member.role === AGENT_TEAM_ROLE) add("membership", "satisfied", `${names.agentUsername} is a ${AGENT_TEAM_ROLE} member of "${names.teamName}"`);
  else if (member) add("membership", "todo", `set ${names.agentUsername}'s role in "${names.teamName}" to ${AGENT_TEAM_ROLE} (now ${member.role})`);
  else add("membership", "todo", `add ${names.agentUsername} to "${names.teamName}" as ${AGENT_TEAM_ROLE}`);

  // transfer, one per configured website
  const transfers: Transfer[] = [];
  for (const site of state.sites) {
    const label = `"${site.name}" (${site.id})`;
    if (team && site.teamId === team.id && !site.userId) {
      add(`transfer:${site.key}`, "satisfied", `website ${label} belongs to "${names.teamName}"`);
      continue;
    }
    const fromTeam = site.teamId ? (state.teams.find((t) => t.id === site.teamId) ?? { id: site.teamId, name: "(unknown team)", members: [] }) : null;
    const fromUser = !fromTeam && site.userId ? (state.users.find((u) => u.id === site.userId) ?? { id: site.userId, username: "(unknown user)", role: "" }) : null;
    const losesAccess = fromTeam
      ? fromTeam.members.filter((m) => m.userId !== adminUser.id).map((m) => ({ username: m.username ?? m.userId, role: m.role }))
      : fromUser && fromUser.id !== adminUser.id ? [{ username: fromUser.username, role: "owner (user)" }] : [];
    const fromKeeps = state.websites
      .filter((w) => !siteIds.has(w.id.toLowerCase()) && (fromTeam ? w.teamId === fromTeam.id : fromUser ? w.userId === fromUser.id && !w.teamId : false))
      .map((w) => ({ id: w.id, name: w.name }));
    transfers.push({
      website: site.key,
      from: fromTeam ? { kind: "team", id: fromTeam.id, name: fromTeam.name } : fromUser ? { kind: "user", id: fromUser.id, name: fromUser.username } : { kind: "none", id: null, name: null },
      losesAccess, adminKeepsAccess: true, fromKeeps,
    });
    const fromText = fromTeam ? `team "${fromTeam.name}"` : fromUser ? `user "${fromUser.username}"` : "no owner";
    add(`transfer:${site.key}`, "todo", `move website ${label} from ${fromText} to "${names.teamName}"`);
  }

  // recorder (opt-in), one per configured website
  for (const site of state.sites) {
    if (!site.recorderOn) {
      add(`recorder:${site.key}`, "satisfied", `session replay and heatmaps are off on "${site.name}"`);
      continue;
    }
    const what = `session replay ${site.replay.replayEnabled ? "on" : "off"}, heatmaps ${site.replay.heatmapEnabled ? "on" : "off"}`;
    add(`recorder:${site.key}`, o.recorderOff ? "todo" : "available", o.recorderOff ? `turn the recorder off on "${site.name}" (${what}): the website's replayConfig cleared` : `the recorder is ON on "${site.name}" (${what}): --recorder-off turns it off`);
  }

  // key
  const works = keyProbe.status === "valid" && agent && keyProbe.user.id === agent.id && keyProbe.user.username === names.agentUsername;
  if (works) {
    add("key", "satisfied", `${o.envFile} holds a working key of ${names.agentUsername} (${keyProbe.prefix}…)`);
  } else {
    const why = keyProbe.status === "missing" ? `${o.envFile} has no ${o.keyVar}`
      : keyProbe.status === "malformed" ? `${o.envFile}'s ${o.keyVar} is not an Umami API key`
      : keyProbe.status === "refused" ? `Umami refuses ${o.envFile}'s ${o.keyVar} (${keyProbe.prefix}…)`
      : `${o.envFile}'s ${o.keyVar} (${keyProbe.prefix}…) belongs to "${keyProbe.user.username}", not ${names.agentUsername}`;
    const pw = agent ? `give ${names.agentUsername} a fresh random password, ` : "";
    const where = o.envFileHasKeyLine === null ? "create the file (0600) with it" : o.envFileHasKeyLine ? `replace the ${o.keyVar} line` : `append a ${o.keyVar} line`;
    add("key", "todo", `${why}: ${pw}create the key "${o.keyName}" as ${names.agentUsername} and ${where} in ${o.envFile}`);
  }

  return {
    steps,
    transfers,
    shares: state.sites.map((s) => ({ website: s.key, ...s.shares })),
    blocked: steps.filter((s) => s.status === "blocked"),
  };
}
