/**
 * The admin allow-list, used by `provision` only. It is separate from the read-only client (client/http.ts and
 * privacy/*, which never write and never see an admin credential): this module allows exactly the calls that give
 * the agents their least-privilege access, each with the request bodies it may carry. Anything else is refused
 * before it leaves the process.
 *
 * Path placeholders are BOUND, never "any id": `:site` is one of the configured websites, `:agent` the agent user's
 * id and `:team` the agents' team's id. The last two are learned by the admin client from its own listings and
 * create answers (admin/http.ts); until an id is known, a call that needs it is refused.
 */

import { HarnessError } from "../errors.js";

/** The agent's roles: package constants, never config (a wider role would defeat the purpose). */
export const AGENT_ROLE = "view-only";
export const AGENT_TEAM_ROLE = "team-view-only";

/** The names the plan uses, from the config's `provision` block. */
export interface AdminNames {
  agentUsername: string;
  teamName: string;
  keyNamePrefix: string;
}

export interface AdminContext {
  /** The configured websites: the only ones `:site` may name. */
  websiteIds: readonly string[];
  agentUserId: string | null;
  agentsTeamId: string | null;
}

type Validator = (v: unknown, ctx: AdminContext) => boolean;
export interface AdminEndpoint {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly anonymous?: boolean;
  readonly query?: readonly string[];
  readonly body?: { readonly required?: Readonly<Record<string, Validator>>; readonly optional?: Readonly<Record<string, Validator>> };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);
const isSecretString = (v: unknown): boolean => typeof v === "string" && v.length >= 8 && v.length <= 255;
const is = (literal: unknown): Validator => (v) => v === literal;
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** `v` is the given id, known (non-null) and equal ignoring case. */
export const sameId = (v: unknown, known: string | null | undefined): boolean => isUuid(v) && typeof known === "string" && v.toLowerCase() === known.toLowerCase();

/** The calls provision may make, for the configured names. */
export function adminEndpoints(names: AdminNames): readonly AdminEndpoint[] {
  const keyName = new RegExp(`^${escapeRe(names.keyNamePrefix)}\\d{4}-\\d{2}-\\d{2}$`);
  return Object.freeze([
    { method: "POST", path: "/api/auth/login", anonymous: true, body: { required: { username: (v: unknown) => typeof v === "string" && v.length > 0, password: (v: unknown) => typeof v === "string" && v.length > 0 } } },
    { method: "GET", path: "/api/admin/users", query: ["page", "pageSize"] },
    { method: "GET", path: "/api/admin/teams", query: ["page", "pageSize"] },
    { method: "GET", path: "/api/admin/websites", query: ["page", "pageSize"] },
    { method: "GET", path: "/api/websites/:site" },
    { method: "GET", path: "/api/websites/:site/shares", query: ["page", "pageSize"] },
    // The agent user: created view-only; later only its password (a fresh random one) or its role (back to view-only).
    { method: "POST", path: "/api/users", body: { required: { username: is(names.agentUsername), password: isSecretString, role: is(AGENT_ROLE) } } },
    { method: "POST", path: "/api/users/:agent", body: { optional: { password: isSecretString, role: is(AGENT_ROLE) } } },
    // The agents' team, and the agent's membership of it (view-only).
    { method: "POST", path: "/api/teams", body: { required: { name: is(names.teamName) } } },
    { method: "POST", path: "/api/teams/:team/users", body: { required: { userId: (v: unknown, ctx: AdminContext) => sameId(v, ctx.agentUserId), role: is(AGENT_TEAM_ROLE) } } },
    { method: "POST", path: "/api/teams/:team/users/:agent", body: { required: { role: is(AGENT_TEAM_ROLE) } } },
    // A configured website: moved to the agents' team; its recorder switched OFF (never on).
    { method: "POST", path: "/api/websites/:site/transfer", body: { required: { teamId: (v: unknown, ctx: AdminContext) => sameId(v, ctx.agentsTeamId) } } },
    { method: "POST", path: "/api/websites/:site", body: { required: { replayConfig: is(null) } } },
    // As the agent (its own session): its API keys.
    { method: "GET", path: "/api/me/api-keys" },
    { method: "POST", path: "/api/me/api-keys", body: { required: { name: (v: unknown) => typeof v === "string" && keyName.test(v) } } },
  ].map((e) => Object.freeze(e)) as AdminEndpoint[]);
}

const PLACEHOLDER = /:(site|agent|team)\b/g;

/** A request the admin allow-list refuses. Never retried, never worked around. */
export function adminRefusal(message: string): HarnessError {
  return new HarnessError({
    kind: "privacy_guard",
    code: "ADMIN_REFUSED",
    message: `${message} (refused by the admin allow-list: provision only sets up the agents' read-only access)`,
    fix: "a refusal is the answer: provision never makes any other change; do it by hand in the Umami UI if you must",
  });
}

/**
 * Throws a privacy_guard/ADMIN_REFUSED error unless (method, path, query, body) is on the allow-list with its ids
 * bound. A refused body value is never quoted (it may be a password).
 */
export function checkAdminRequest(
  endpoints: readonly AdminEndpoint[],
  names: AdminNames,
  method: string,
  path: string,
  o: { query?: Record<string, unknown>; body?: unknown; ctx: AdminContext },
): { anonymous: boolean } {
  const m = String(method).toUpperCase();
  const p = String(path);
  const { ctx } = o;
  if (!p.startsWith("/api/") || /[?#\\]|\/\/|\/\.\.?(\/|$)|%/i.test(p)) throw adminRefusal(`${m} ${p}: not a plain API path`);
  const bound: Record<string, [readonly (string | null)[], string]> = {
    site: [ctx.websiteIds, `only a configured website (${ctx.websiteIds.join(", ")}) may be touched`],
    agent: [[ctx.agentUserId], `only the agent user "${names.agentUsername}" (${ctx.agentUserId ?? "id not known yet"}) may be changed`],
    team: [[ctx.agentsTeamId], `only the agents' team "${names.teamName}" (${ctx.agentsTeamId ?? "id not known yet"}) may be changed`],
  };
  let endpoint: AdminEndpoint | null = null;
  for (const e of endpoints) {
    if (e.method !== m) continue;
    const placeholders = [...e.path.matchAll(PLACEHOLDER)].map((x) => x[1] as string);
    const hit = new RegExp(`^${e.path.replace(PLACEHOLDER, `(${UUID})`)}$`).exec(p);
    if (!hit) continue;
    placeholders.forEach((name, i) => {
      const [allowed, why] = bound[name] as [readonly (string | null)[], string];
      if (!allowed.some((id) => sameId(hit[i + 1], id))) throw adminRefusal(`${m} ${p}: ${why}`);
    });
    endpoint = e;
    break;
  }
  if (!endpoint) throw adminRefusal(`${m} ${p} is not an allowed admin call`);

  const q = Object.entries(o.query ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== "");
  for (const [k] of q) {
    if (!(endpoint.query ?? []).includes(k)) throw adminRefusal(`${m} ${p}: query parameter "${k}" is not allowed`);
  }

  const body = o.body;
  if (m === "GET") {
    if (body !== undefined) throw adminRefusal(`${m} ${p}: a GET carries no body`);
  } else {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw adminRefusal(`${m} ${p}: needs a JSON object body`);
    const required = endpoint.body?.required ?? {};
    const optional = endpoint.body?.optional ?? {};
    const keys = Object.keys(body);
    for (const k of keys) {
      // Own names only: `in` would let an inherited `constructor` or `toString` through as a validator.
      const ok = Object.hasOwn(required, k) ? required[k] : Object.hasOwn(optional, k) ? optional[k] : null;
      if (!ok) throw adminRefusal(`${m} ${p}: body field "${k}" is not allowed`);
      if (!ok((body as Record<string, unknown>)[k], ctx)) throw adminRefusal(`${m} ${p}: body field "${k}" has a value this tool never sends`);
    }
    for (const k of Object.keys(required)) if (!keys.includes(k)) throw adminRefusal(`${m} ${p}: body field "${k}" is missing`);
    if (!keys.length) throw adminRefusal(`${m} ${p}: empty body`);
  }
  return { anonymous: Boolean(endpoint.anonymous) };
}
