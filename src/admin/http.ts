/**
 * The admin HTTP client (provision only). Every call goes through `request`, which asks the admin allow-list
 * (admin/guard.ts) first. GETs are retried on 429 / 5xx / network failures; writes never are. Redirects are never
 * followed (the admin token would travel).
 *
 * Secrets (the admin password, every session token, the agent's generated password, the new API key) only ever go
 * into a request body or the Authorization header. No message built here contains one, and every message is
 * scrubbed of all of them as a last line of defence. Nothing is cached on disk.
 */

import { HarnessError } from "../errors.js";
import { backoffMs, defaultFetch, parseUmamiError, scrub } from "../client/http.js";
import { HARNESS_VERSION, docsUrl } from "../version.js";
import { adminEndpoints, checkAdminRequest, isUuid, type AdminContext, type AdminNames } from "./guard.js";

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);

export interface AdminHttpOptions {
  baseUrl: string;
  websiteIds: readonly string[];
  names: AdminNames;
  fetch?: typeof fetch | undefined;
  env?: Readonly<Record<string, string | undefined>>;
  secrets: () => readonly string[];
  sleep?: ((ms: number) => Promise<void>) | undefined;
  log?: (line: string) => void;
  maxTries?: number;
  timeoutMs?: number;
}

export interface AdminSession {
  token: string;
  user: { id?: string; username?: string; role?: string; isAdmin?: boolean; passwordChangeRequired?: boolean };
}

export interface AdminHttp {
  request(method: "GET" | "POST", path: string, o?: { token?: string; query?: Record<string, unknown>; body?: unknown }): Promise<unknown>;
  listAll(path: string, token: string, pageSize?: number): Promise<unknown[]>;
  login(username: string, password: string, who: string): Promise<AdminSession>;
  /** The non-login writes sent so far ("POST /api/…"). */
  readonly writes: string[];
  /** The ids the allow-list binds, learned from this client's own answers. */
  bound(): { agentUserId: string | null; agentsTeamId: string | null };
}

export function createAdminHttp(o: AdminHttpOptions): AdminHttp {
  const { baseUrl, websiteIds, names, secrets, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {}, maxTries = 4, timeoutMs = 30_000 } = o;
  const fetchImpl = o.fetch ?? defaultFetch(o.env ?? {});
  const endpoints = adminEndpoints(names);
  const clean = (s: string): string => scrub(s, secrets());
  const writes: string[] = [];
  const agentUserIds = new Set<string>();
  const agentsTeamIds = new Set<string>();
  const bound = () => ({
    agentUserId: agentUserIds.size === 1 ? ([...agentUserIds][0] as string) : null,
    agentsTeamId: agentsTeamIds.size === 1 ? ([...agentsTeamIds][0] as string) : null,
  });
  const ctx = (): AdminContext => ({ websiteIds, ...bound() });
  const rows = (x: unknown): Record<string, unknown>[] => {
    const data = (x as { data?: unknown } | null)?.data;
    return Array.isArray(data) ? data.filter((r): r is Record<string, unknown> => !!r && typeof r === "object") : [];
  };
  const learn = (method: string, path: string, parsed: unknown): void => {
    if (method === "GET" && path === "/api/admin/users") for (const u of rows(parsed)) if (u.username === names.agentUsername && isUuid(u.id)) agentUserIds.add(u.id);
    if (method === "GET" && path === "/api/admin/teams") for (const t of rows(parsed)) if (t.name === names.teamName && isUuid(t.id)) agentsTeamIds.add(t.id);
    const one = parsed as { username?: unknown; id?: unknown } | null;
    if (method === "POST" && path === "/api/users" && one?.username === names.agentUsername && isUuid(one.id)) agentUserIds.add(one.id);
    if (method === "POST" && path === "/api/teams") {
      const team = (Array.isArray(parsed) ? parsed[0] : parsed) as { name?: unknown; id?: unknown } | null;
      if (team?.name === names.teamName && isUuid(team.id)) agentsTeamIds.add(team.id);
    }
  };

  const fail = (f: { kind: "auth" | "upstream" | "network"; code: string; what: string; status?: number; fix?: string }): HarnessError =>
    new HarnessError({ kind: f.kind, code: f.code, message: clean(f.what), ...(f.status !== undefined ? { status: f.status } : {}), ...(f.fix ? { fix: clean(f.fix) } : {}) });

  async function request(method: "GET" | "POST", path: string, x: { token?: string; query?: Record<string, unknown>; body?: unknown } = {}): Promise<unknown> {
    const { token, query = {}, body } = x;
    const { anonymous } = checkAdminRequest(endpoints, names, method, path, { query, body, ctx: ctx() });
    if (!anonymous && !token) throw new Error(`${method} ${path}: no session token (a bug)`);
    const q = Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== "");
    const url = `${baseUrl}${path}${q.length ? `?${new URLSearchParams(q.map(([k, v]): [string, string] => [k, String(v)]))}` : ""}`;
    const tries = method === "GET" ? maxTries : 1;
    if (method !== "GET" && path !== "/api/auth/login") writes.push(`${method} ${path}`);
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      let text: string;
      try {
        res = await fetchImpl(url, {
          method,
          redirect: "manual",
          headers: {
            accept: "application/json",
            "user-agent": `umami-harness/${HARNESS_VERSION} (provision)`,
            ...(anonymous ? {} : { authorization: `Bearer ${token}` }),
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          body: body === undefined ? null : JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        text = await res.text();
      } catch (e) {
        const err = e as { name?: string; message?: string; cause?: { code?: string } };
        const reason = err?.name === "TimeoutError" || err?.name === "AbortError" ? `timed out after ${timeoutMs} ms` : clean(err?.cause?.code ?? err?.message ?? "network error");
        if (attempt < tries) {
          log(`retry: ${method} ${path} ${reason}; try ${attempt + 1}/${tries}`);
          await sleep(backoffMs(attempt));
          continue;
        }
        throw fail({
          kind: "network", code: "UNREACHABLE", what: `${method} ${path} failed (${reason})${attempt > 1 ? ` (after ${attempt} tries)` : ""}`,
          fix: method === "GET" ? `cannot reach ${baseUrl}: check instance.url in the config` : "the write may or may not have landed: run the dry run again to see",
        });
      }
      if (res.status >= 300 && res.status < 400) {
        throw fail({ kind: "network", code: "REDIRECT_REFUSED", what: `${method} ${path} → HTTP ${res.status}: a redirect, not followed (the admin token would travel)`, status: res.status, fix: "set instance.url in the config to the final address so no redirect happens" });
      }
      if (res.ok) {
        let parsed: unknown;
        try {
          parsed = text.trim() ? JSON.parse(text) : {};
        } catch {
          throw fail({ kind: "upstream", code: "UMAMI_NOT_JSON", what: `${method} ${path} → HTTP ${res.status}: the body is not JSON`, status: res.status, fix: "check that instance.url points at an Umami instance" });
        }
        learn(method, path, parsed);
        return parsed;
      }
      if (RETRY_STATUSES.has(res.status) && attempt < tries) {
        const wait = backoffMs(attempt, res.headers?.get?.("retry-after"));
        log(`retry: ${method} ${path} answered ${res.status}; try ${attempt + 1}/${tries} in ${wait} ms`);
        await sleep(wait);
        continue;
      }
      const u = parseUmamiError(text);
      const what = `${method} ${path} → HTTP ${res.status}${u.code ? ` ${u.code}` : ""}: ${u.message || "(no message)"}`;
      if (res.status === 401 && path === "/api/auth/login") {
        throw fail({ kind: "auth", code: "CREDENTIAL_REFUSED", what, status: 401, fix: "the username or password was refused: check provision.adminUsername in the config and the file the admin password variable names" });
      }
      if (res.status === 401 || res.status === 403) {
        throw fail({ kind: "auth", code: "CREDENTIAL_REFUSED", what, status: res.status, fix: "this session may not do that: provision needs an Umami admin (and /api/me/api-keys a session, never an API key)" });
      }
      throw fail({ kind: "upstream", code: "UMAMI_ERROR", what, status: res.status, ...(method !== "GET" ? { fix: "nothing after this step was written: run the dry run again to see where things stand" } : {}) });
    }
  }

  async function listAll(path: string, token: string, pageSize = 100): Promise<unknown[]> {
    const out: unknown[] = [];
    for (let page = 1; page <= 1000; page++) {
      const body = (await request("GET", path, { token, query: { page, pageSize } })) as { data?: unknown; count?: unknown } | null;
      const data = Array.isArray(body?.data) ? (body.data as unknown[]) : [];
      out.push(...data);
      const count = Number(body?.count ?? out.length);
      if (!data.length || out.length >= count) return out;
    }
    throw new Error(`${path}: more than 1000 pages (a bug)`);
  }

  async function login(username: string, password: string, who: string): Promise<AdminSession> {
    const body = (await request("POST", "/api/auth/login", { body: { username, password } })) as { requiresTwoFactor?: unknown; token?: unknown; user?: AdminSession["user"] } | null;
    if (body?.requiresTwoFactor) {
      throw new HarnessError({ kind: "auth", code: "TWO_FACTOR_REQUIRED", message: `Umami asks a second factor (2FA) for ${who} "${username}": provision cannot answer it`, fix: `run provision as an admin without 2FA, or set the agent up by hand in the Umami UI (${docsUrl("README.md", "least-privilege-credential")})` });
    }
    if (typeof body?.token !== "string" || !body.token) throw new HarnessError({ kind: "upstream", code: "UMAMI_CONTRACT", message: "POST /api/auth/login answered without a token" });
    return { token: body.token, user: body.user ?? {} };
  }

  return { request, listAll, login, writes, bound };
}
