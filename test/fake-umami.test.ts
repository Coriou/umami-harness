import { describe, expect, it } from "vitest";
import { ADMIN_PASSWORD, API_KEY_BLOCKED, SITE, fakeUmami, prodLikeState } from "./fake-umami.js";
import { LAB_WEBSITE, eventDataAnswer, fixtureKey, labFetch, withEventData, type Lab } from "./lab.js";

const BASE = "http://lab.invalid";
const req = async (f: typeof fetch, method: string, path: string, o: { token?: string; body?: unknown } = {}) => {
  const r = await f(`${BASE}${path}`, { method, headers: o.token ? { authorization: `Bearer ${o.token}` } : {}, body: o.body === undefined ? null : JSON.stringify(o.body) });
  return { status: r.status, body: JSON.parse(await r.text()) as Record<string, unknown> & unknown[] };
};

describe("the fake Umami", () => {
  it("answers 401 without a credential, and 401 (not 403) on a website the user cannot view", async () => {
    const fake = fakeUmami(prodLikeState());
    expect((await req(fake.fetch, "GET", "/api/me")).status).toBe(401);
    expect((await req(fake.fetch, "GET", "/api/heartbeat")).status).toBe(200);
    expect((await req(fake.fetch, "GET", `/api/websites/${SITE}/recorder`)).body).toMatchObject({ enabled: true });
    const admin = (await req(fake.fetch, "POST", "/api/auth/login", { body: { username: "admin", password: ADMIN_PASSWORD } })).body.token as string;
    await req(fake.fetch, "POST", "/api/users", { token: admin, body: { username: "viewer", password: "viewer-pass-1", role: "view-only" } });
    const viewer = (await req(fake.fetch, "POST", "/api/auth/login", { body: { username: "viewer", password: "viewer-pass-1" } })).body.token as string;
    expect((await req(fake.fetch, "GET", `/api/websites/${SITE}`, { token: viewer })).status).toBe(401);
    expect((await req(fake.fetch, "GET", `/api/websites/${SITE}`, { token: admin })).status).toBe(200);
    expect((await req(fake.fetch, "POST", "/api/auth/login", { body: { username: "admin", password: "wrong" } })).status).toBe(401);
  });

  it("POST /api/teams answers [team, teamUser]; a team member can then view the team's website", async () => {
    const fake = fakeUmami(prodLikeState());
    const admin = (await req(fake.fetch, "POST", "/api/auth/login", { body: { username: "admin", password: ADMIN_PASSWORD } })).body.token as string;
    const team = await req(fake.fetch, "POST", "/api/teams", { token: admin, body: { name: "Agents" } });
    expect(Array.isArray(team.body)).toBe(true);
    expect(team.body).toHaveLength(2);
    const [t, tu] = team.body as unknown as [{ id: string; name: string }, { role: string; teamId: string }];
    expect(t.name).toBe("Agents");
    expect(tu).toMatchObject({ role: "team-owner", teamId: t.id });
    const user = (await req(fake.fetch, "POST", "/api/users", { token: admin, body: { username: "agent", password: "agent-pass-1", role: "view-only" } })).body as unknown as { id: string };
    await req(fake.fetch, "POST", `/api/teams/${t.id}/users`, { token: admin, body: { userId: user.id, role: "team-view-only" } });
    await req(fake.fetch, "POST", `/api/websites/${SITE}/transfer`, { token: admin, body: { teamId: t.id } });
    const agent = (await req(fake.fetch, "POST", "/api/auth/login", { body: { username: "agent", password: "agent-pass-1" } })).body.token as string;
    expect((await req(fake.fetch, "GET", `/api/websites/${SITE}/daterange`, { token: agent })).status).toBe(200);
    expect(fake.writes().map((c) => c.path)).toEqual(["/api/teams", "/api/users", `/api/teams/${t.id}/users`, `/api/websites/${SITE}/transfer`]);
  });

  it("an API key is returned once with a 14-character prefix, and refused on the blocked paths", async () => {
    const fake = fakeUmami(prodLikeState());
    const admin = (await req(fake.fetch, "POST", "/api/auth/login", { body: { username: "admin", password: ADMIN_PASSWORD } })).body.token as string;
    const created = (await req(fake.fetch, "POST", "/api/me/api-keys", { token: admin, body: { name: "k" } })).body as unknown as { key: string; keyPrefix: string };
    expect(created.key).toMatch(/^umami_[0-9A-Za-z]{32}$/);
    expect(created.keyPrefix).toBe(created.key.slice(0, 14));
    const listed = (await req(fake.fetch, "GET", "/api/me/api-keys", { token: admin })).body as unknown as Record<string, unknown>[];
    expect(listed.every((k) => !("key" in k))).toBe(true);
    const key = created.key;
    expect((await req(fake.fetch, "GET", "/api/me", { token: key })).body).toMatchObject({ authType: "api_key" });
    for (const p of ["/api/me/api-keys", "/api/users", "/api/admin/users", "/api/me/password", "/api/2fa"]) {
      expect(API_KEY_BLOCKED.test(p)).toBe(true);
      expect((await req(fake.fetch, "GET", p, { token: key })).status).toBe(401);
    }
    expect((await req(fake.fetch, "POST", "/api/auth/login", { token: key, body: { username: "admin", password: ADMIN_PASSWORD } })).status).toBe(401);
    expect(API_KEY_BLOCKED.test("/api/usersx")).toBe(false);
  });

  it("a user with 2FA gets a partial token, never a session", async () => {
    const fake = fakeUmami(prodLikeState({ twoFactor: ["admin"] }));
    const r = await req(fake.fetch, "POST", "/api/auth/login", { body: { username: "admin", password: ADMIN_PASSWORD } });
    expect(r.body).toMatchObject({ requiresTwoFactor: true });
    expect(r.body.token).toBeUndefined();
  });
});

describe("recorded labs", () => {
  const NOW = Date.parse("2026-12-11T18:00:00Z");
  it("fixtureKey normalises the website id, sorts the query and turns dates into hours before now", () => {
    const url = `${BASE}/api/websites/${LAB_WEBSITE}/metrics?type=path&startAt=${NOW - 28 * 86_400_000}&endAt=${NOW}&hostname=www.example.com&limit=20`;
    expect(fixtureKey("GET", url, NOW)).toBe("GET /api/websites/:id/metrics?hostname=www.example.com&limit=20&type=path [672h..0h]");
    expect(fixtureKey("GET", `${BASE}/api/heartbeat`, NOW)).toBe("GET /api/heartbeat");
    expect(fixtureKey("GET", `${BASE}/api/websites/other/stats`, NOW, "other")).toBe("GET /api/websites/:id/stats");
  });

  it("labFetch replays recorded answers, honours overrides, and throws on an unrecorded request", async () => {
    const lab: Lab = { version: "x", now: NOW, responses: { "GET /api/heartbeat": { status: 200, body: { ok: true } } } };
    const { fetch: f, calls } = labFetch(lab, { override: { "GET /api/me": { status: 401, body: { error: "Unauthorized" } } } });
    expect((await f(`${BASE}/api/heartbeat`)).status).toBe(200);
    expect((await f(`${BASE}/api/me`)).status).toBe(401);
    await expect(f(`${BASE}/api/websites/${LAB_WEBSITE}/stats`)).rejects.toThrow("no lab response recorded for GET /api/websites/:id/stats");
    expect(calls.map((c) => c.key)).toEqual(["GET /api/heartbeat", "GET /api/me", "GET /api/websites/:id/stats"]);
  });

  it("eventDataAnswer groups, orders and caps like Umami; withEventData falls through for other paths", async () => {
    const points = [
      { t: 5, eventName: "b", propertyName: "x" },
      { t: 6, eventName: "a", propertyName: "y" },
      { t: 7, eventName: "a", propertyName: "y" },
      { t: 50, eventName: "a", propertyName: "z" },
    ];
    const answer = eventDataAnswer(points, 2);
    expect(answer(`${BASE}/api/websites/w/event-data/events?startAt=0&endAt=10`)?.body).toEqual([
      { eventName: "a", propertyName: "y", dataType: 1, total: 2 },
      { eventName: "b", propertyName: "x", dataType: 1, total: 1 },
    ]);
    expect(answer(`${BASE}/api/websites/w/stats`)).toBeNull();
    const inner = (async () => new Response("{}", { status: 299 })) as unknown as typeof fetch;
    const f = withEventData(inner, answer);
    expect((await f(`${BASE}/api/websites/w/event-data/events?startAt=0&endAt=100`)).status).toBe(200);
    expect((await f(`${BASE}/api/websites/w/stats`)).status).toBe(299);
  });
});
