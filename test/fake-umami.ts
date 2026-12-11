/**
 * An in-memory Umami (the parts provisioning touches), as an injectable fetch: users, teams and their members,
 * websites, sessions, API keys, shares. Its access rules follow the 3.4.1 / 3.5.1 source as observed in the local
 * labs: a website is readable by its owner user, any member of its owning team, or an admin, and Umami answers 401
 * (not 403) otherwise; API keys are refused on /api/me/password, /api/me/api-keys, /api/2fa, /api/auth, /api/users,
 * /api/admin; POST /api/teams answers [team, teamUser]; a key is returned once, with a 14-character keyPrefix.
 * Never the network.
 */

import { response } from "./helpers.js";
import { LAB_WEBSITE } from "./lab.js";

export const ADMIN_ID = "41e2b680-648e-4b09-bcd7-3e2b10c06264";
export const SITE = LAB_WEBSITE;
export const OTHER_SITES = ["4e35519b-a82a-4e25-b376-e569ac594af9", "aff3df67-9267-4372-abe8-42d16b2a4cc1", "f8c9383e-2f88-42ce-ac51-047a590b4390"] as const;
export const OLD_TEAM = "aaaaaaaa-0000-4000-8000-000000000001";
export const ADMIN_PASSWORD = "ADMINPW-SENTINEL-7f3c";

/** Umami's API_KEY_BLOCKED_PATHS (src/lib/api-key.ts, 3.4.1 and 3.5.1), matched as path prefixes. */
export const API_KEY_BLOCKED = /^\/api\/(me\/password|me\/api-keys|2fa|auth|users|admin)(\/|$)/;

export interface FakeUser {
  id: string;
  username: string;
  role: string;
  password: string;
  twoFactor?: boolean;
  deleted?: boolean;
}
export interface FakeMember {
  id: string;
  userId: string;
  role: string;
}
export interface FakeTeam {
  id: string;
  name: string;
  members: FakeMember[];
}
export interface FakeWebsite {
  id: string;
  name: string;
  domain: string;
  teamId: string | null;
  userId: string | null;
  replayConfig: Record<string, unknown> | null;
  recorderEnabled: boolean;
}
export interface FakeShare {
  id: string;
  entityId: string;
  slug: string;
  name: string;
  parameters: Record<string, boolean>;
  createdAt: string;
}
export interface FakeKey {
  id: string;
  userId: string;
  name: string;
  key: string;
  keyPrefix: string;
  createdAt: string;
}
export interface FakeState {
  users: FakeUser[];
  teams: FakeTeam[];
  websites: FakeWebsite[];
  shares: FakeShare[];
  sessions: Map<string, string>;
  keys: FakeKey[];
}

let seq = 0;
const id = (): string => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
const alnum = (n: number): string => {
  let s = "";
  while (s.length < n) s += `SENTINELKEY${++seq}`;
  return s.replace(/[^0-9A-Za-z]/g, "").slice(0, n);
};

/** A typical production shape: one admin, one team (the admin its owner) owning 4 websites, SITE among them. */
export function prodLikeState({ shares = 1, recorder = true, twoFactor = [] as string[] } = {}): FakeState {
  return {
    users: [{ id: ADMIN_ID, username: "admin", role: "admin", password: ADMIN_PASSWORD, twoFactor: twoFactor.includes("admin") }],
    teams: [{ id: OLD_TEAM, name: "Example Org", members: [{ id: id(), userId: ADMIN_ID, role: "team-owner" }] }],
    websites: [
      { id: SITE, name: "Example Shop", domain: "www.example.com", teamId: OLD_TEAM, userId: null, replayConfig: recorder ? { replayEnabled: true, heatmapEnabled: true, sampleRate: 0.15 } : null, recorderEnabled: recorder },
      ...OTHER_SITES.map((w, i) => ({ id: w, name: ["Example Blog", "Example Docs", "Example Status"][i] ?? "Example", domain: `site${i}.example`, teamId: OLD_TEAM, userId: null, replayConfig: null, recorderEnabled: false })),
    ],
    shares: Array.from({ length: shares }, (_, i) => ({ id: id(), entityId: SITE, slug: `SLUGSENTINEL${i}`, name: "Example Shop", parameters: { overview: true, events: false }, createdAt: "2026-07-02T00:10:41.000Z" })),
    sessions: new Map(),
    keys: [],
  };
}

export interface FakeCall {
  method: string;
  path: string;
  query: string;
  body: Record<string, unknown> | undefined;
  auth: string | null;
}
type Who = { user: FakeUser; kind: "api_key" | "session"; bearer: string } | null;
type Answer = { status: number; body: unknown };

/** The fake as a fetch. `calls` records every request; `writes()` the non-login POSTs. */
export function fakeUmami(state: FakeState) {
  const calls: FakeCall[] = [];
  const err = (status: number, message: string): Answer => ({ status, body: { error: { message, status } } });

  const whoami = (headers: Record<string, string>): Who => {
    const h = headers.authorization ?? "";
    const bearer = h.startsWith("Bearer ") ? h.slice(7) : null;
    if (!bearer) return null;
    if (bearer.startsWith("umami_")) {
      const k = state.keys.find((x) => x.key === bearer);
      const user = k && state.users.find((u) => u.id === k.userId && !u.deleted);
      return user ? { user, kind: "api_key", bearer } : null;
    }
    const uid = state.sessions.get(bearer);
    const user = uid && state.users.find((u) => u.id === uid);
    return user ? { user, kind: "session", bearer } : null;
  };
  const isAdmin = (u: FakeUser) => u.role === "admin";
  const canView = (u: FakeUser, w: FakeWebsite) =>
    isAdmin(u) || w.userId === u.id || Boolean(w.teamId && state.teams.find((t) => t.id === w.teamId)?.members.some((m) => m.userId === u.id));
  const page = <T>(rows: T[], q: URLSearchParams) => {
    const size = Number(q.get("pageSize") ?? 10);
    const p = Number(q.get("page") ?? 1);
    return { data: rows.slice((p - 1) * size, p * size), count: rows.length, page: p, pageSize: size };
  };
  const pub = (u: FakeUser) => ({ id: u.id, username: u.username, role: u.role, createdAt: "2026-01-01T00:00:00.000Z" });

  function route(method: string, path: string, q: URLSearchParams, body: Record<string, unknown> | undefined, who: Who): Answer {
    const b = body ?? {};
    if (method === "GET" && path === "/api/heartbeat") return { status: 200, body: { ok: true } };
    if (method === "POST" && path === "/api/auth/login" && who?.kind !== "api_key") {
      const u = state.users.find((x) => x.username === b.username && x.password === b.password);
      if (!u) return err(401, "incorrect-username-password");
      if (u.twoFactor) return { status: 200, body: { requiresTwoFactor: true, partialToken: "PARTIAL-SENTINEL" } };
      const token = `SESSIONTOKEN-SENTINEL-${++seq}`;
      state.sessions.set(token, u.id);
      return { status: 200, body: { token, user: { ...pub(u), isAdmin: isAdmin(u), passwordChangeRequired: false, teams: [] } } };
    }
    const recorderMatch = /^\/api\/websites\/([^/]+)\/recorder$/.exec(path);
    if (method === "GET" && recorderMatch) {
      const w = state.websites.find((x) => x.id === recorderMatch[1]);
      return { status: 200, body: w?.recorderEnabled ? { enabled: true, replayEnabled: true, heatmapEnabled: true } : { enabled: false } };
    }
    if (!who) return err(401, "Unauthorized");
    const u = who.user;
    if (who.kind === "api_key" && API_KEY_BLOCKED.test(path)) return err(401, "Unauthorized");

    if (method === "GET" && path === "/api/me") return { status: 200, body: { token: who.bearer, authKey: "AUTHKEY", shareToken: null, user: { ...pub(u), isAdmin: isAdmin(u) }, authType: who.kind } };
    if (path.startsWith("/api/admin/") && !isAdmin(u)) return err(401, "Unauthorized");
    if (method === "GET" && path === "/api/admin/users") return { status: 200, body: page(state.users.map(pub), q) };
    if (method === "GET" && path === "/api/admin/teams") {
      return {
        status: 200,
        body: page(
          state.teams.map((t) => ({ id: t.id, name: t.name, accessCode: "team_SECRET", members: t.members.map((m) => ({ ...m, teamId: t.id, user: { id: m.userId, username: state.users.find((x) => x.id === m.userId)?.username } })) })),
          q,
        ),
      };
    }
    if (method === "GET" && path === "/api/admin/websites") return { status: 200, body: page(state.websites.map((w) => ({ ...w, shareId: "SLUGSENTINEL-LIST" })), q) };

    if (method === "POST" && path === "/api/users") {
      if (!isAdmin(u)) return err(401, "Unauthorized");
      if (state.users.some((x) => x.username === b.username)) return err(400, "User already exists");
      const nu: FakeUser = { id: id(), username: String(b.username), role: String(b.role), password: String(b.password) };
      state.users.push(nu);
      return { status: 200, body: pub(nu) };
    }
    let m = /^\/api\/users\/([^/]+)$/.exec(path);
    if (method === "POST" && m) {
      if (!isAdmin(u)) return err(401, "Unauthorized");
      const t = state.users.find((x) => x.id === m?.[1]);
      if (!t) return err(404, "Not found");
      if (b.password) t.password = String(b.password);
      if (b.role) t.role = String(b.role);
      return { status: 200, body: pub(t) };
    }
    if (method === "POST" && path === "/api/teams") {
      if (u.role === "view-only") return err(401, "Unauthorized");
      const t: FakeTeam = { id: id(), name: String(b.name), members: [] };
      const owner = { id: id(), userId: u.id, role: "team-owner" };
      t.members.push(owner);
      state.teams.push(t);
      return { status: 200, body: [{ id: t.id, name: t.name, accessCode: "team_SECRET" }, { ...owner, teamId: t.id }] };
    }
    m = /^\/api\/teams\/([^/]+)\/users$/.exec(path);
    if (method === "POST" && m) {
      const t = state.teams.find((x) => x.id === m?.[1]);
      if (!t || !(isAdmin(u) || t.members.some((x) => x.userId === u.id && ["team-owner", "team-manager"].includes(x.role)))) return err(401, "Unauthorized");
      if (t.members.some((x) => x.userId === b.userId)) return err(400, "User is already a member of the Team.");
      const tm = { id: id(), userId: String(b.userId), role: String(b.role) };
      t.members.push(tm);
      return { status: 200, body: { ...tm, teamId: t.id } };
    }
    m = /^\/api\/teams\/([^/]+)\/users\/([^/]+)$/.exec(path);
    if (method === "POST" && m) {
      const t = state.teams.find((x) => x.id === m?.[1]);
      const tm = t?.members.find((x) => x.userId === m?.[2]);
      if (!isAdmin(u)) return err(401, "Unauthorized");
      if (!tm) return err(400, "The User does not exists on this team.");
      tm.role = String(b.role);
      return { status: 200, body: tm };
    }
    m = /^\/api\/websites\/([^/]+)\/transfer$/.exec(path);
    if (method === "POST" && m) {
      if (!isAdmin(u)) return err(401, "Unauthorized");
      const w = state.websites.find((x) => x.id === m?.[1]);
      if (!w) return err(404, "Not found");
      Object.assign(w, { teamId: String(b.teamId), userId: null });
      return { status: 200, body: w };
    }
    m = /^\/api\/websites\/([^/]+)\/shares$/.exec(path);
    if (method === "GET" && m) {
      const w = state.websites.find((x) => x.id === m?.[1]);
      if (!w || !canView(u, w)) return err(401, "Unauthorized");
      return { status: 200, body: page(state.shares.filter((s) => s.entityId === w.id), q) };
    }
    m = /^\/api\/websites\/([^/]+)(\/daterange)?$/.exec(path);
    if (m) {
      const w = state.websites.find((x) => x.id === m?.[1]);
      if (!w) return err(404, "Not found");
      if (method === "GET") {
        if (!canView(u, w)) return err(401, "Unauthorized");
        return { status: 200, body: m[2] ? { startDate: "2025-09-02T00:00:00Z", endDate: "2026-12-08T00:00:00Z" } : w };
      }
      if (method === "POST" && !m[2]) {
        if (!isAdmin(u)) return err(401, "Unauthorized");
        if (b.replayConfig === null) Object.assign(w, { replayConfig: {}, recorderEnabled: false });
        return { status: 200, body: { ...w, shareId: null } };
      }
    }
    if (path === "/api/me/api-keys") {
      const listed = (k: FakeKey) => Object.fromEntries(Object.entries(k).filter(([f]) => f !== "key"));
      if (method === "GET") return { status: 200, body: state.keys.filter((k) => k.userId === u.id).map(listed) };
      if (method === "POST") {
        const key = `umami_${alnum(32)}`;
        const k: FakeKey = { id: id(), userId: u.id, name: String(b.name), key, keyPrefix: key.slice(0, 14), createdAt: "2026-12-08T10:00:00.000Z" };
        state.keys.push(k);
        return { status: 200, body: { ...listed(k), key } };
      }
    }
    return err(404, `fake: no route ${method} ${path}`);
  }

  const fetchImpl = async (url: string | URL, init: RequestInit = {}) => {
    const u = new URL(String(url));
    const method = init.method ?? "GET";
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ method, path: u.pathname, query: u.search, body, auth: headers.authorization ?? null });
    const r = route(method, u.pathname, u.searchParams, body, whoami(headers));
    return response(r.status, r.body);
  };
  return { fetch: fetchImpl as typeof fetch, calls, state, writes: () => calls.filter((c) => c.method === "POST" && c.path !== "/api/auth/login") };
}
