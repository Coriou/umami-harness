/**
 * Provision's read-back: the target state asserted, agent side through the READ-ONLY client (the guard, the key
 * from the dotenv file) and admin side from a fresh admin read. `provision check` is this alone.
 */

import { createAuth, SELF_HOSTED_KEY } from "../client/auth.js";
import { createUmamiClient, type UmamiClient } from "../client/http.js";
import { HarnessError } from "../errors.js";
import { keyPrefix } from "./dotenv-write.js";
import { AGENT_ROLE, AGENT_TEAM_ROLE, type AdminNames } from "./guard.js";
import type { AdminState, KeyProbe, StateMember } from "./plan.js";

export interface ReadOnlyOptions {
  baseUrl: string;
  keyVar: string;
  fetch?: typeof fetch | undefined;
  env?: Readonly<Record<string, string | undefined>>;
  sleep?: ((ms: number) => Promise<void>) | undefined;
  log?: (line: string) => void;
}

/** A read-only client (the privacy guard, strict) bound to one website, with an API key. */
export function readOnlyClient(o: ReadOnlyOptions & { websiteId: string; key: string }): UmamiClient {
  const auth = createAuth({ values: { [o.keyVar]: o.key }, names: { apiKeyEnv: o.keyVar, usernameEnv: "-", passwordEnv: "-" }, baseUrl: o.baseUrl });
  return createUmamiClient({
    baseUrl: o.baseUrl, websiteId: o.websiteId, auth,
    ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.env ? { env: o.env } : {}), ...(o.sleep ? { sleep: o.sleep } : {}), ...(o.log ? { log: o.log } : {}),
  });
}

/** What the dotenv file's key is: missing, malformed, refused, or valid (with its user, from GET /api/me). */
export async function probeKey(key: string | null | undefined, o: ReadOnlyOptions & { websiteId: string }): Promise<KeyProbe> {
  if (!key) return { status: "missing" };
  if (!SELF_HOSTED_KEY.test(key)) return { status: "malformed" };
  try {
    const me = (await readOnlyClient({ ...o, key }).get("/api/me")) as { user?: { id?: string; username?: string; role?: string; isAdmin?: boolean } } | null;
    return { status: "valid", user: me?.user ?? {}, prefix: keyPrefix(key) };
  } catch (e) {
    if (e instanceof HarnessError && (e.status === 401 || e.status === 403)) return { status: "refused", prefix: keyPrefix(key) };
    throw e;
  }
}

export interface Assertion {
  id: string;
  ok: boolean;
  detail: string;
}
export interface ReadBack {
  ok: boolean;
  assertions: Assertion[];
}

const fmtMembers = (xs: StateMember[]): string => xs.map((m) => `${m.username ?? m.userId} (${m.role})`).join(", ");
const firstLine = (e: unknown): string => (e instanceof Error ? e.message.split("\n")[0] ?? "" : String(e));

export async function readBack(o: ReadOnlyOptions & { state: AdminState; names: AdminNames; adminUser: { id: string; username: string }; key: string | null; recorderOff: boolean }): Promise<ReadBack> {
  const { state, names, adminUser, key } = o;
  const assertions: Assertion[] = [];
  const assert = (id: string, ok: unknown, detail: string): void => void assertions.push({ id, ok: Boolean(ok), detail });
  const configured = new Set(state.sites.map((s) => s.id.toLowerCase()));
  const usable = key && SELF_HOSTED_KEY.test(key) ? key : null;

  // Agent side.
  if (!usable) {
    assert("agent_key", false, `no usable ${o.keyVar} in the dotenv file`);
  } else {
    type Me = { username?: string; role?: string; isAdmin?: boolean };
    let me: Me | null = null;
    try {
      me = ((await readOnlyClient({ ...o, websiteId: state.sites[0]?.id ?? "", key: usable }).get("/api/me")) as { user?: Me } | null)?.user ?? null;
    } catch (e) {
      assert("agent_key", false, `the key is refused: ${firstLine(e)}`);
    }
    if (me) {
      assert("agent_user", me.username === names.agentUsername, `the key's user is "${me.username}" (expected ${names.agentUsername})`);
      assert("agent_role", me.role === AGENT_ROLE && !me.isAdmin, `the key's user has the global role ${me.role}${me.isAdmin ? " (admin)" : ""} (expected ${AGENT_ROLE})`);
      for (const site of state.sites) {
        try {
          await readOnlyClient({ ...o, websiteId: site.id, key: usable }).website("/daterange");
          assert(`website_readable:${site.key}`, true, `website "${site.name}" (${site.id}) is readable with the key`);
        } catch (e) {
          assert(`website_readable:${site.key}`, false, `website "${site.name}" (${site.id}) is NOT readable with the key: ${firstLine(e)}`);
        }
      }
      const others = state.websites.filter((w) => !configured.has(w.id.toLowerCase()));
      const visible: string[] = [];
      const odd: string[] = [];
      for (const w of others) {
        // One read-only client per website: its guard only lets it read the website it is bound to.
        try {
          await readOnlyClient({ ...o, websiteId: w.id, key: usable }).website("/daterange");
          visible.push(`"${w.name}" (${w.id})`);
        } catch (e) {
          const status = e instanceof HarnessError ? e.status : undefined;
          if (status === undefined || ![401, 403, 404].includes(status)) odd.push(`${w.name} (${status ?? "network"})`);
        }
      }
      assert("other_websites_refused", !visible.length && !odd.length,
        visible.length ? `the key can still read ${visible.join(", ")}` : odd.length ? `unexpected answers for ${odd.join(", ")}` : `all ${others.length} other website(s) refused to the key`);
    }
  }

  // Admin side.
  const agent = state.users.find((u) => u.username === names.agentUsername);
  const teams = state.teams.filter((t) => t.name === names.teamName);
  assert("agent_global_role", agent?.role === AGENT_ROLE, agent ? `${names.agentUsername}'s global role is ${agent.role}` : `no user ${names.agentUsername}`);
  if (teams.length !== 1) {
    assert("agents_team", false, `${teams.length} teams named "${names.teamName}" (expected 1)`);
  } else {
    const t = teams[0] as AdminState["teams"][number];
    const m = agent ? t.members.find((x) => x.userId === agent.id) : null;
    assert("membership_role", m?.role === AGENT_TEAM_ROLE, m ? `${names.agentUsername}'s team role is ${m.role}` : `${names.agentUsername} is not a member of "${names.teamName}"`);
    assert("team_owner", t.members.some((x) => x.userId === adminUser.id && x.role === "team-owner"), `${adminUser.username} owns "${names.teamName}"`);
    // Exactly the admin (team-owner) and the agent (team-view-only): any other member reads the websites too.
    const unexpected = t.members.filter((x) => !((x.userId === adminUser.id && x.role === "team-owner") || (agent && x.userId === agent.id && x.role === AGENT_TEAM_ROLE)));
    assert("team_members", !unexpected.length,
      unexpected.length ? `"${names.teamName}" has members besides ${adminUser.username} (team-owner) and ${names.agentUsername} (${AGENT_TEAM_ROLE}): ${fmtMembers(unexpected)}; they read the websites: remove them in the Umami UI`
        : `"${names.teamName}" has exactly ${adminUser.username} (team-owner) and ${names.agentUsername} (${AGENT_TEAM_ROLE})`);
    for (const site of state.sites) {
      const ok = site.teamId === t.id && !site.userId;
      assert(`website_team:${site.key}`, ok, ok ? `"${site.name}" belongs to "${names.teamName}" only` : `"${site.name}" belongs to team ${site.teamId ?? "-"} / user ${site.userId ?? "-"}`);
    }
    const extra = state.websites.filter((w) => w.teamId === t.id && !configured.has(w.id.toLowerCase()));
    assert("team_owns_only_configured", !extra.length, extra.length ? `"${names.teamName}" also owns ${extra.map((w) => w.name).join(", ")}` : `"${names.teamName}" owns only the configured websites`);
  }
  if (o.recorderOff) {
    for (const site of state.sites) {
      let rec: { enabled?: boolean } | null = null;
      try {
        // /recorder is public: the key is not sent, any well-formed one builds the client.
        rec = (await readOnlyClient({ ...o, websiteId: site.id, key: usable ?? `umami_${"0".repeat(32)}` }).website("/recorder")) as { enabled?: boolean } | null;
      } catch {
        // reported below
      }
      assert(`recorder_off:${site.key}`, rec?.enabled === false && !site.recorderOn,
        rec ? `the recorder on "${site.name}" is ${rec.enabled ? "ON" : "off"} (public /recorder), replayConfig ${site.recorderOn ? "still enables it" : "clear"}` : `the recorder on "${site.name}" could not be read`);
    }
  }
  return { ok: assertions.every((a) => a.ok), assertions };
}
