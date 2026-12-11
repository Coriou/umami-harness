import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hasEnvLine, keyNameFor, randomPassword, readAdminPassword, writeEnvValue } from "../../src/admin/dotenv-write.js";
import { adminEndpoints, checkAdminRequest, type AdminContext } from "../../src/admin/guard.js";
import { createAdminHttp } from "../../src/admin/http.js";
import { readDotenv } from "../../src/config/dotenv.js";
import { HarnessError } from "../../src/errors.js";
import { scripted, type Scripted } from "../helpers.js";

const SITE = "11111111-2222-4333-8444-555555555555";
const SITE2 = "22222222-3333-4444-8555-666666666666";
const OTHER = "4e35519b-a82a-4e25-b376-e569ac594af9";
const U = "00000000-0000-4000-8000-000000000001";
const ADMIN = "41e2b680-648e-4b09-bcd7-3e2b10c06264";
const TEAM = "00000000-0000-4000-8000-0000000000aa";
const ANY_TEAM = "aaaaaaaa-0000-4000-8000-000000000001";
const NAMES = { agentUsername: "site-agent", teamName: "Site (agents)", keyNamePrefix: "site-agents-" };
const ENDPOINTS = adminEndpoints(NAMES);
const ok = (m: string, p: string, o: { query?: Record<string, unknown>; body?: unknown; ctx?: Partial<AdminContext> } = {}) =>
  checkAdminRequest(ENDPOINTS, NAMES, m, p, { ...(o.query ? { query: o.query } : {}), body: o.body, ctx: { websiteIds: [SITE, SITE2], agentUserId: U, agentsTeamId: TEAM, ...o.ctx } });
const refused = (m: string, p: string, o: Parameters<typeof ok>[2] = {}): void => {
  let e: unknown;
  try {
    ok(m, p, o);
  } catch (x) {
    e = x;
  }
  expect(e, `${m} ${p} was let through`).toBeInstanceOf(HarnessError);
  expect((e as HarnessError).code).toBe("ADMIN_REFUSED");
  expect((e as HarnessError).kind).toBe("privacy_guard");
};

const make = (responses: Scripted[], secrets: string[] = []) => {
  const f = scripted(responses);
  const http = createAdminHttp({ baseUrl: "http://lab.invalid", websiteIds: [SITE], names: NAMES, fetch: f.fetch, secrets: () => secrets, sleep: async () => {} });
  return { http, calls: f.calls };
};

describe("the admin allow-list binds the ids to the agent user and the agents' team", () => {
  it("refuses id-bearing calls with any other id", () => {
    expect(() => ok("POST", `/api/users/${ADMIN}`, { body: { password: "longenough" } })).toThrow(/only the agent user/);
    expect(() => ok("POST", `/api/teams/${ANY_TEAM}/users`, { body: { userId: U, role: "team-view-only" } })).toThrow(/only the agents' team/);
    refused("POST", `/api/websites/${SITE}/transfer`, { body: { teamId: ANY_TEAM } });
    refused("POST", `/api/teams/${TEAM}/users`, { body: { userId: ADMIN, role: "team-view-only" } });
    refused("POST", `/api/teams/${ANY_TEAM}/users/${U}`, { body: { role: "team-view-only" } });
    refused("POST", `/api/teams/${TEAM}/users/${ADMIN}`, { body: { role: "team-view-only" } });
  });

  it("refuses them all before the ids are known", () => {
    const ctx = { agentUserId: null, agentsTeamId: null };
    refused("POST", `/api/users/${U}`, { body: { password: "longenough" }, ctx });
    refused("POST", `/api/teams/${TEAM}/users`, { body: { userId: U, role: "team-view-only" }, ctx });
    refused("POST", `/api/websites/${SITE}/transfer`, { body: { teamId: TEAM }, ctx });
  });

  it("the HTTP client learns the two ids from its own listings and create answers, and refuses before sending", async () => {
    const users = { status: 200, body: { data: [{ id: ADMIN, username: "admin" }, { id: U, username: "site-agent" }], count: 2 } };
    const teams = { status: 200, body: { data: [{ id: ANY_TEAM, name: "Org" }, { id: TEAM, name: "Site (agents)" }], count: 2 } };
    const { http, calls } = make([users, teams, { status: 200, body: {} }, { status: 200, body: {} }]);
    await expect(http.request("POST", `/api/users/${U}`, { token: "t", body: { password: "longenough" } })).rejects.toThrow(/ADMIN|admin allow-list/);
    await http.listAll("/api/admin/users", "t");
    await http.listAll("/api/admin/teams", "t");
    expect(http.bound()).toEqual({ agentUserId: U, agentsTeamId: TEAM });
    await expect(http.request("POST", `/api/users/${ADMIN}`, { token: "t", body: { password: "longenough" } })).rejects.toThrow(/admin allow-list/);
    await expect(http.request("POST", `/api/websites/${SITE}/transfer`, { token: "t", body: { teamId: ANY_TEAM } })).rejects.toThrow(/admin allow-list/);
    expect(calls).toHaveLength(2);
    await http.request("POST", `/api/users/${U}`, { token: "t", body: { password: "longenough" } });
    await http.request("POST", `/api/websites/${SITE}/transfer`, { token: "t", body: { teamId: TEAM } });
    expect(calls).toHaveLength(4);
  });

  it("learns from create answers (POST /api/users, POST /api/teams answering [team, teamUser])", async () => {
    const { http } = make([{ status: 200, body: { id: U, username: "site-agent", role: "view-only" } }, { status: 200, body: [{ id: TEAM, name: "Site (agents)" }, { id: "m", userId: ADMIN, role: "team-owner" }] }]);
    await http.request("POST", "/api/users", { token: "t", body: { username: "site-agent", password: "longenough", role: "view-only" } });
    await http.request("POST", "/api/teams", { token: "t", body: { name: "Site (agents)" } });
    expect(http.bound()).toEqual({ agentUserId: U, agentsTeamId: TEAM });
  });

  it("two teams with the agents' name bind nothing", async () => {
    const { http } = make([{ status: 200, body: { data: [{ id: TEAM, name: "Site (agents)" }, { id: ANY_TEAM, name: "Site (agents)" }], count: 2 } }]);
    await http.listAll("/api/admin/teams", "t");
    expect(http.bound().agentsTeamId).toBeNull();
  });
});

describe("the admin allow-list", () => {
  it("lets through exactly the calls provision makes", () => {
    expect(ok("POST", "/api/auth/login", { body: { username: "admin", password: "x" } })).toEqual({ anonymous: true });
    expect(ok("GET", "/api/admin/users", { query: { page: 1, pageSize: 100 } })).toEqual({ anonymous: false });
    ok("GET", "/api/admin/teams");
    ok("GET", "/api/admin/websites");
    ok("GET", `/api/websites/${SITE}`);
    ok("GET", `/api/websites/${SITE2}`);
    ok("GET", `/api/websites/${SITE}/shares`, { query: { page: 1, pageSize: 100 } });
    ok("POST", "/api/users", { body: { username: "site-agent", password: "longenough", role: "view-only" } });
    ok("POST", `/api/users/${U}`, { body: { password: "longenough" } });
    ok("POST", `/api/users/${U}`, { body: { role: "view-only" } });
    ok("POST", "/api/teams", { body: { name: "Site (agents)" } });
    ok("POST", `/api/teams/${TEAM}/users`, { body: { userId: U, role: "team-view-only" } });
    ok("POST", `/api/teams/${TEAM}/users/${U}`, { body: { role: "team-view-only" } });
    ok("POST", `/api/websites/${SITE}/transfer`, { body: { teamId: TEAM } });
    ok("POST", `/api/websites/${SITE}`, { body: { replayConfig: null } });
    ok("GET", "/api/me/api-keys");
    ok("POST", "/api/me/api-keys", { body: { name: "site-agents-2026-12-08" } });
    expect(ENDPOINTS).toHaveLength(15);
  });

  it("refuses every other path and method", () => {
    for (const [m, p] of [["GET", "/api/users"], ["GET", `/api/users/${U}`], ["DELETE", `/api/users/${U}`], ["DELETE", `/api/websites/${SITE}`], ["GET", `/api/websites/${SITE}/sessions`],
      ["GET", `/api/websites/${SITE}/stats`], ["GET", "/api/me"], ["DELETE", `/api/me/api-keys/${U}`], ["GET", `/api/teams/${U}/users`]] as const) refused(m, p);
    refused("POST", `/api/websites/${SITE}/reset`, { body: { x: 1 } });
    refused("POST", `/api/websites/${SITE}/shares`, { body: { name: "x" } });
    refused("POST", "/api/admin/2fa/global", { body: { x: 1 } });
  });

  it("touches the configured websites only", () => {
    refused("GET", `/api/websites/${OTHER}`);
    refused("POST", `/api/websites/${OTHER}/transfer`, { body: { teamId: TEAM } });
    refused("POST", `/api/websites/${OTHER}`, { body: { replayConfig: null } });
  });

  it("refuses bodies that would widen access or turn recording on", () => {
    refused("POST", "/api/users", { body: { username: "site-agent", password: "longenough", role: "admin" } });
    refused("POST", "/api/users", { body: { username: "someone", password: "longenough", role: "view-only" } });
    refused("POST", "/api/users", { body: { username: "site-agent", password: "short", role: "view-only" } });
    refused("POST", `/api/users/${U}`, { body: { role: "admin" } });
    refused("POST", `/api/users/${U}`, { body: { username: "admin2" } });
    refused("POST", `/api/users/${U}`, { body: {} });
    refused("POST", "/api/teams", { body: { name: "Another team" } });
    refused("POST", "/api/teams", { body: { name: "Site (agents)", ownerId: U } });
    refused("POST", `/api/teams/${TEAM}/users`, { body: { userId: U, role: "team-owner" } });
    refused("POST", `/api/teams/${TEAM}/users/${U}`, { body: { role: "team-manager" } });
    refused("POST", `/api/websites/${SITE}`, { body: { replayConfig: { replayEnabled: true } } });
    refused("POST", `/api/websites/${SITE}`, { body: { replayConfig: null, shareId: "abc" } });
    refused("POST", `/api/websites/${SITE}/transfer`, { body: { userId: U } });
    refused("POST", "/api/me/api-keys", { body: { name: "anything" } });
    refused("POST", "/api/me/api-keys", { body: { name: "site-agents-2026-12-08x" } });
    refused("POST", "/api/auth/login", { body: { username: "admin" } });
    refused("POST", "/api/teams");
    refused("POST", "/api/teams", { body: [] });
  });

  it("an inherited name (constructor, toString) is not an allowed body field", () => {
    refused("POST", `/api/websites/${SITE}`, { body: { replayConfig: null, constructor: "admin" } });
    refused("POST", `/api/users/${U}`, { body: { role: "view-only", hasOwnProperty: "x" } });
    expect(() => ok("POST", `/api/websites/${SITE}`, { body: { replayConfig: null } })).not.toThrow();
  });

  it("refuses odd paths, stray query parameters and GET bodies", () => {
    for (const p of ["/api/admin/users/../teams", "/api/admin//users", "/api/admin/users%2f", "/api/admin/users?x=1", "/other"]) refused("GET", p);
    refused("GET", "/api/admin/users", { query: { search: "x" } });
    refused("GET", `/api/websites/${SITE}`, { query: { page: 1 } });
    refused("GET", "/api/admin/users", { body: { a: 1 } });
  });

  it("never quotes a refused body value (it may be a password)", () => {
    expect(() => ok("POST", "/api/users", { body: { username: "site-agent", password: "PW-SENTINEL-xyz", role: "admin" } })).toThrow(/has a value this tool never sends/);
    try {
      ok("POST", "/api/users", { body: { username: "site-agent", password: "PW-SENTINEL-xyz", role: "admin" } });
    } catch (e) {
      expect((e as Error).message).not.toContain("PW-SENTINEL");
    }
  });
});

describe("the admin HTTP client", () => {
  it("refuses before anything is sent", async () => {
    const { http, calls } = make([]);
    await expect(http.request("GET", "/api/users", { token: "t" })).rejects.toThrow(/admin allow-list/);
    expect(calls).toHaveLength(0);
  });

  it("retries a GET on 5xx, never a write; a 4xx is an upstream error", async () => {
    const a = make([{ status: 502, body: "bad gateway" }, { status: 200, body: { data: [], count: 0 } }]);
    await a.http.request("GET", "/api/admin/users", { token: "t" });
    expect(a.calls).toHaveLength(2);
    const b = make([{ status: 500, body: { error: { message: "boom" } } }, { status: 200, body: {} }]);
    await expect(b.http.request("POST", "/api/teams", { token: "t", body: { name: "Site (agents)" } })).rejects.toMatchObject({ kind: "upstream", status: 500 });
    expect(b.calls).toHaveLength(1);
    expect(b.http.writes).toEqual(["POST /api/teams"]);
    const c = make([{ status: 403, body: { error: "Forbidden" } }]);
    await expect(c.http.request("GET", "/api/admin/users", { token: "t" })).rejects.toMatchObject({ kind: "auth", code: "CREDENTIAL_REFUSED" });
  });

  it("network failures, redirects and non-JSON answers are clean errors", async () => {
    const a = make([new Error("x"), new Error("x"), new Error("x"), Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } })]);
    await expect(a.http.request("GET", "/api/admin/users", { token: "t" })).rejects.toMatchObject({ kind: "network", code: "UNREACHABLE" });
    const b = make([Object.assign(new Error("fetch failed"), { cause: { code: "ECONNRESET" } })]);
    await expect(b.http.request("POST", "/api/teams", { token: "t", body: { name: "Site (agents)" } })).rejects.toThrow(/may or may not have landed|failed/);
    const c = make([{ status: 302, body: "", headers: { location: "https://elsewhere.example/" } }]);
    await expect(c.http.request("GET", "/api/admin/users", { token: "t" })).rejects.toMatchObject({ code: "REDIRECT_REFUSED" });
    const d = make([{ status: 200, body: "<html>" }]);
    await expect(d.http.request("GET", "/api/admin/users", { token: "t" })).rejects.toMatchObject({ code: "UMAMI_NOT_JSON" });
  });

  it("sends the token as a bearer header, never in the URL, and scrubs secrets from errors", async () => {
    const { http, calls } = make([{ status: 400, body: { error: { message: "echo TOKEN-SENTINEL-1 and PW-SENTINEL-2" } } }], ["TOKEN-SENTINEL-1", "PW-SENTINEL-2"]);
    const e = (await http.request("GET", "/api/admin/users", { token: "TOKEN-SENTINEL-1" }).catch((x: unknown) => x)) as Error;
    expect(calls[0]?.init.headers.authorization).toBe("Bearer TOKEN-SENTINEL-1");
    expect(calls[0]?.url).not.toContain("TOKEN-SENTINEL");
    expect(e.message).not.toContain("TOKEN-SENTINEL-1");
    expect(e.message).not.toContain("PW-SENTINEL-2");
    expect(e.message).toContain("[redacted]");
  });

  it("login: a 2FA challenge is a clean error without the partial token; no token is a contract error", async () => {
    const { http } = make([{ status: 200, body: { requiresTwoFactor: true, partialToken: "PARTIAL-SENTINEL" } }, { status: 200, body: {} }]);
    const e = (await http.login("admin", "pw", "the admin").catch((x: unknown) => x)) as HarnessError;
    expect(e.code).toBe("TWO_FACTOR_REQUIRED");
    expect(e.message).not.toContain("PARTIAL-SENTINEL");
    await expect(http.login("admin", "pw", "the admin")).rejects.toMatchObject({ code: "UMAMI_CONTRACT" });
  });

  it("listAll walks the pages", async () => {
    const { http, calls } = make([{ status: 200, body: { data: [1, 2], count: 3 } }, { status: 200, body: { data: [3], count: 3 } }]);
    expect(await http.listAll("/api/admin/users", "t", 2)).toEqual([1, 2, 3]);
    expect(calls.map((c) => new URL(c.url).search)).toEqual(["?page=1&pageSize=2", "?page=2&pageSize=2"]);
  });
});

describe("files", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "umami-harness-admin-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  describe("the admin password file", () => {
    let n = 0;
    const pw = (content: string, mode = 0o600): string => {
      const f = join(dir, `pw${++n}`);
      writeFileSync(f, content);
      chmodSync(f, mode);
      return f;
    };
    const read = (f: string | undefined) => readAdminPassword("ADMIN_PW_FILE", f);
    it("reads it, trimming ONE trailing newline; ~ is the home directory", () => {
      expect(read(pw("s3cret pass\n"))).toBe("s3cret pass");
      expect(read(pw("s3cret\r\n"))).toBe("s3cret");
      expect(read(pw("s3cret", 0o400))).toBe("s3cret");
      expect(read(pw(" padded "))).toBe(" padded ");
      const f = pw("home\n");
      expect(readAdminPassword("V", `~/${f.split("/").pop()}`, undefined, dir)).toBe("home");
    });
    it("refuses a file open to group or others", () => {
      expect(() => read(pw("x\n", 0o644))).toThrow(/open to group or others \(mode 0644\)/);
      expect(() => read(pw("x\n", 0o640))).toThrow(/mode 0640/);
      expect(() => read(pw("x\n", 0o602))).toThrow(/mode 0602/);
    });
    it("refuses unset, missing, a directory, empty, several lines", () => {
      expect(() => read(undefined)).toThrow(/ADMIN_PW_FILE is not set/);
      expect(() => read(join(dir, "nope"))).toThrow(/cannot be read \(ENOENT\)/);
      mkdirSync(join(dir, "d"), { mode: 0o700 });
      expect(() => read(join(dir, "d"))).toThrow(/not a regular file/);
      expect(() => read(pw("\n"))).toThrow(/is empty/);
      expect(() => read(pw("a\nb\n"))).toThrow(/one line/);
    });
    it("never puts the password in an error", () => {
      expect(() => read(pw("PW-SENTINEL\nsecond\n"))).toThrow(/^(?!.*PW-SENTINEL).*one line/);
    });
  });

  describe("the dotenv writer", () => {
    const KEY = `umami_${"A".repeat(32)}`;
    it("replaces the key line (an export prefix too) and touches no other byte", () => {
      const f = join(dir, ".env");
      const before = "# comment\nOTHER_X=1\nexport UMAMI_API_KEY=umami_old\nOTHER=\"q\"\n\nLAST=no-newline";
      writeFileSync(f, before);
      chmodSync(f, 0o640);
      expect(writeEnvValue(f, "UMAMI_API_KEY", KEY)).toMatchObject({ action: "replaced", mode: 0o600, previousMode: 0o640 });
      expect(readFileSync(f, "utf8")).toBe(before.replace("export UMAMI_API_KEY=umami_old", `UMAMI_API_KEY=${KEY}`));
      expect(statSync(f).mode & 0o777).toBe(0o600);
      expect(readDotenv(f)?.UMAMI_API_KEY).toBe(KEY);
      expect(hasEnvLine(f, "UMAMI_API_KEY")).toBe(true);
    });
    it("tightens a world-readable file to 0600 whenever it writes the key, and says from what", () => {
      const f = join(dir, ".env");
      writeFileSync(f, "A=1\n");
      chmodSync(f, 0o644);
      expect(writeEnvValue(f, "UMAMI_API_KEY", KEY)).toMatchObject({ action: "appended", mode: 0o600, previousMode: 0o644 });
      expect(statSync(f).mode & 0o777).toBe(0o600);
    });
    it("does not mistake a longer name for the key's", () => {
      const f = join(dir, ".env");
      writeFileSync(f, "UMAMI_API_KEY_OLD=x\nA=1\n");
      expect(hasEnvLine(f, "UMAMI_API_KEY")).toBe(false);
      expect(writeEnvValue(f, "UMAMI_API_KEY", KEY).action).toBe("appended");
      expect(readFileSync(f, "utf8")).toBe(`UMAMI_API_KEY_OLD=x\nA=1\nUMAMI_API_KEY=${KEY}\n`);
    });
    it("appends, adding the missing newline first; creates a missing file 0600", () => {
      const f = join(dir, ".env");
      writeFileSync(f, "A=1");
      expect(writeEnvValue(f, "UMAMI_API_KEY", KEY).action).toBe("appended");
      expect(readFileSync(f, "utf8")).toBe(`A=1\nUMAMI_API_KEY=${KEY}\n`);
      const g = join(dir, "new.env");
      expect(hasEnvLine(g, "UMAMI_API_KEY")).toBeNull();
      expect(writeEnvValue(g, "UMAMI_API_KEY", KEY)).toMatchObject({ action: "created", mode: 0o600, previousMode: null });
      expect(readFileSync(g, "utf8")).toBe(`UMAMI_API_KEY=${KEY}\n`);
      expect(statSync(g).mode & 0o777).toBe(0o600);
    });
    it("follows a symlink: the link stays a link, the real file gets the key; a dangling one creates its target", () => {
      mkdirSync(join(dir, "main"));
      const real = join(dir, "main", ".env");
      writeFileSync(real, "A=1\nUMAMI_API_KEY=old\n");
      const link = join(dir, ".env");
      symlinkSync(real, link);
      expect(writeEnvValue(link, "UMAMI_API_KEY", KEY)).toMatchObject({ path: real, action: "replaced" });
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      expect(readlinkSync(link)).toBe(real);
      expect(readFileSync(real, "utf8")).toBe(`A=1\nUMAMI_API_KEY=${KEY}\n`);
      const dangling = join(dir, "d.env");
      symlinkSync("target.env", dangling);
      expect(writeEnvValue(dangling, "UMAMI_API_KEY", KEY)).toMatchObject({ path: join(dir, "target.env"), action: "created" });
    });
    it("refuses a bad name or a value with a newline (a bug, never user input)", () => {
      expect(() => writeEnvValue(join(dir, "x"), "1BAD", KEY)).toThrow(/a bug/);
      expect(() => writeEnvValue(join(dir, "x"), "OK", "a\nb")).toThrow(/a bug/);
    });
  });
});

describe("helpers", () => {
  it("random passwords are long and distinct", () => {
    const a = randomPassword();
    expect(a.length).toBeGreaterThanOrEqual(32);
    expect(a).not.toBe(randomPassword());
  });
  it("the key name carries the local day and the configured prefix", () => {
    expect(keyNameFor("site-agents-", new Date(2026, 11, 8, 10).getTime())).toBe("site-agents-2026-12-08");
  });
});
