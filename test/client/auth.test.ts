import { describe, expect, it } from "vitest";
import { createAuth, tokenCache, type AuthOptions } from "../../src/client/auth.js";
import { createUmamiClient } from "../../src/client/http.js";
import { HarnessError } from "../../src/errors.js";
import { W } from "../guard/reproductions.js";
import { memFs, response, scripted, type Scripted } from "../helpers.js";

const BASE = "http://lab.invalid";
const CACHE = "/home/x/.cache/umami-harness/tokens.json";
const PASSWORD = "SENTINEL-pass-word-42";
const KEY = `umami_${"A1b2C3d4".repeat(4)}`;
const NAMES = { apiKeyEnv: "UMAMI_API_KEY", usernameEnv: "UMAMI_USERNAME", passwordEnv: "UMAMI_PASSWORD" };
const LOGIN: Scripted = { status: 200, body: { token: "LAB-LOGIN-TOKEN", user: { id: "u", username: "agent-viewer", role: "view-only" } } };
const quiet = { sleep: async () => {}, log: () => {} };
const pw = { UMAMI_USERNAME: "agent-viewer", UMAMI_PASSWORD: PASSWORD };

const auth = (values: Record<string, string>, o: Partial<AuthOptions> = {}) =>
  createAuth({ values, names: NAMES, baseUrl: BASE, cacheFile: () => CACHE, fs: memFs(), now: () => Date.parse("2026-12-08T12:00:00Z"), ...o });
const setup = (responses: Scripted[], { fs = memFs(), values = pw as Record<string, string> } = {}) => {
  const a = auth(values, { fs });
  const f = scripted(responses);
  const client = createUmamiClient({ baseUrl: BASE, websiteId: W, auth: a, fetch: f.fetch, ...quiet });
  return { auth: a, client, f, fs };
};
const thrown = (fn: () => unknown): HarnessError => {
  try {
    fn();
  } catch (e) {
    return e as HarnessError;
  }
  throw new Error("expected a throw");
};

describe("which credential", () => {
  it("prefers the API key; otherwise username + password; otherwise names what to set", () => {
    expect(auth({ UMAMI_API_KEY: KEY, ...pw }).kind).toBe("api_key");
    expect(auth(pw).kind).toBe("password");
    const none = thrown(() => auth({}));
    expect(none).toMatchObject({ kind: "auth", code: "CREDENTIAL_MISSING" });
    expect(none.message).toBe("no Umami credential: UMAMI_API_KEY (or UMAMI_USERNAME + UMAMI_PASSWORD) is not set (environment or .env)");
    expect(none.fix).toContain("umami-harness provision agent");
    expect(thrown(() => auth({ UMAMI_USERNAME: "u" })).message).toContain("UMAMI_PASSWORD is not set");
    expect(thrown(() => auth({ UMAMI_PASSWORD: "p" })).message).toContain("UMAMI_USERNAME is not set");
  });

  it("refuses something that is not an API key (e.g. the 14-character keyPrefix) without echoing it", () => {
    const prefix = KEY.slice(0, 14);
    const e = thrown(() => auth({ UMAMI_API_KEY: prefix }));
    expect(e).toMatchObject({ kind: "auth", code: "CREDENTIAL_MALFORMED" });
    expect(e.message).toContain("the 14-character keyPrefix is not the key");
    expect(`${e.message} ${e.fix}`).not.toContain(prefix);
  });

  it("an API key is sent as a bearer and never logs in; it is the only secret", async () => {
    const { client, f, auth: a } = setup([{ status: 200, body: { visitors: 0 } }], { values: { UMAMI_API_KEY: KEY } });
    await client.website("/active");
    expect(f.calls.map((c) => c.url)).toEqual([`${BASE}/api/websites/${W}/active`]);
    expect(f.calls[0]?.init.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(a.secrets()).toEqual([KEY]);
    expect(await a.refresh(async () => ({}), KEY)).toBe(false);
  });

  it("variable names come from the config", () => {
    const a = createAuth({ values: { MY_KEY: KEY }, names: { ...NAMES, apiKeyEnv: "MY_KEY" }, baseUrl: BASE });
    expect(a.kind).toBe("api_key");
    expect(thrown(() => createAuth({ values: {}, names: { ...NAMES, apiKeyEnv: "MY_KEY" }, baseUrl: BASE })).message).toContain("MY_KEY");
  });
});

describe("Umami Cloud", () => {
  it("takes an api_ key only; password variables are ignored with a warning", async () => {
    const warns: string[] = [];
    const a = auth({ UMAMI_API_KEY: "api_SENTINELcloud1", ...pw }, { cloud: true, warn: (l) => void warns.push(l) });
    expect(a.kind).toBe("cloud_key");
    expect(warns).toEqual(["warning: UMAMI_USERNAME and UMAMI_PASSWORD ignored: Umami Cloud has no password login, only API keys"]);
    expect(await a.token(async () => ({}))).toBe("api_SENTINELcloud1");
    expect(await a.refresh(async () => ({}), "x")).toBe(false);
    expect(a.secrets()).toEqual(["api_SENTINELcloud1"]);
  });

  it("a self-hosted key or a short value is malformed for Cloud; a missing key says where to make one", () => {
    expect(thrown(() => auth({ UMAMI_API_KEY: KEY }, { cloud: true }))).toMatchObject({ code: "CREDENTIAL_MALFORMED" });
    expect(thrown(() => auth({ UMAMI_API_KEY: "api_short" }, { cloud: true }))).toMatchObject({ code: "CREDENTIAL_MALFORMED" });
    const e = thrown(() => auth(pw, { cloud: true }));
    expect(e).toMatchObject({ code: "CREDENTIAL_MISSING" });
    expect(e.fix).toContain("Umami Cloud");
  });
});

describe("username + password", () => {
  it("logs in once, caches the token 0600 in a 0700 dir keyed by instance + user, reuses it next run", async () => {
    const run1 = setup([LOGIN, { status: 200, body: { visitors: 1 } }, { status: 200, body: { visitors: 2 } }]);
    await run1.client.website("/active");
    await run1.client.website("/active");
    expect(run1.f.calls.map((c) => `${c.init.method} ${new URL(c.url).pathname}`)).toEqual(["POST /api/auth/login", `GET /api/websites/${W}/active`, `GET /api/websites/${W}/active`]);
    expect(JSON.parse(String(run1.f.calls[0]?.init.body))).toEqual({ username: "agent-viewer", password: PASSWORD });
    expect(run1.f.calls[1]?.init.headers.authorization).toBe("Bearer LAB-LOGIN-TOKEN");
    expect(run1.fs.modes.get(CACHE)).toBe(0o600);
    expect(run1.fs.modes.get("/home/x/.cache/umami-harness")).toBe(0o700);
    const stored = JSON.parse(run1.fs.files.get(CACHE) ?? "{}") as { version: number; tokens: Record<string, { token: string; savedAt: string }> };
    expect(stored.version).toBe(1);
    expect(stored.tokens).toEqual({ [`${BASE}|agent-viewer`]: { token: "LAB-LOGIN-TOKEN", savedAt: "2026-12-08T12:00:00.000Z" } });
    expect(run1.fs.files.get(CACHE)).not.toContain(PASSWORD);
    expect(run1.auth.secrets()).toEqual([PASSWORD, "LAB-LOGIN-TOKEN"]);

    const run2 = setup([{ status: 200, body: { visitors: 3 } }], { fs: run1.fs });
    await run2.client.website("/active");
    expect(run2.f.calls.map((c) => c.init.method)).toEqual(["GET"]);
  });

  it("an API-key user never needs (or resolves) a token cache", async () => {
    let asked = 0;
    const a = createAuth({ values: { UMAMI_API_KEY: KEY }, names: NAMES, baseUrl: BASE, cacheFile: () => { asked++; return CACHE; } });
    await a.token(async () => ({}));
    expect(asked).toBe(0);
  });

  it("a cached token answered 401 is dropped, the client logs in again ONCE and retries", async () => {
    const fs = memFs();
    tokenCache(CACHE, fs).set(`${BASE}|agent-viewer`, "stale");
    const { client, f } = setup([{ status: 401, body: { error: { message: "Unauthorized" } } }, LOGIN, { status: 200, body: { visitors: 4 } }], { fs });
    expect(await client.website("/active")).toEqual({ visitors: 4 });
    expect(f.calls.map((c) => c.init.headers.authorization ?? "none")).toEqual(["Bearer stale", "none", "Bearer LAB-LOGIN-TOKEN"]);
    expect((JSON.parse(fs.files.get(CACHE) ?? "{}") as { tokens: Record<string, { token: string }> }).tokens[`${BASE}|agent-viewer`]?.token).toBe("LAB-LOGIN-TOKEN");
  });

  it("a refused password is a clean error that never contains it", async () => {
    const { client } = setup([{ status: 401, body: { error: { message: "Unauthorized", code: "incorrect-username-password", status: 401 } } }]);
    const e = (await client.website("/active").catch((x: unknown) => x)) as HarnessError;
    expect(e).toMatchObject({ kind: "auth", code: "CREDENTIAL_REFUSED" });
    expect(e.message).toContain("POST /api/auth/login → HTTP 401 incorrect-username-password");
    expect(`${e.message} ${e.fix}`).not.toContain(PASSWORD);
  });

  it("a login asking for 2FA is TWO_FACTOR_REQUIRED, pointing at an API key", async () => {
    const { client } = setup([{ status: 200, body: { requiresTwoFactor: true, partialToken: "pt" } }]);
    const e = (await client.website("/active").catch((x: unknown) => x)) as HarnessError;
    expect(e).toMatchObject({ kind: "auth", code: "TWO_FACTOR_REQUIRED" });
    expect(e.fix).toContain("use an API key of a view-only user");
  });

  it("a login answer without a token is an upstream contract error", async () => {
    const { client } = setup([{ status: 200, body: { user: {} } }]);
    await expect(client.website("/active")).rejects.toMatchObject({ kind: "upstream", code: "UMAMI_CONTRACT" });
  });

  it("a cache that cannot be written only costs a login next run (a note, no failure)", async () => {
    const warns: string[] = [];
    const fs = { ...memFs(), writeFileSync: (() => { throw Object.assign(new Error("ro"), { code: "EROFS" }); }) as never };
    const a = auth(pw, { fs, warn: (l) => void warns.push(l) });
    expect(await a.token(async () => ({ token: "t" }))).toBe("t");
    expect(warns).toEqual(["note: could not write the Umami token cache (EROFS)"]);
  });

  it("parallel requests with an empty cache share ONE login", async () => {
    let logins = 0;
    const fetchImpl = (async (url: string) => {
      if (new URL(url).pathname === "/api/auth/login") {
        logins++;
        await new Promise((r) => setTimeout(r, 10));
        return response(200, { token: `tok-${logins}` });
      }
      return response(200, { visitors: 1 });
    }) as unknown as typeof fetch;
    const client = createUmamiClient({ baseUrl: BASE, websiteId: W, auth: auth(pw), fetch: fetchImpl, ...quiet });
    await Promise.all([1, 2, 3, 4].map(() => client.website("/active")));
    expect(logins).toBe(1);
  });

  it("parallel 401s on a stale cached token refresh with ONE login", async () => {
    let logins = 0;
    const fetchImpl = (async (url: string, init: { headers: Record<string, string> }) => {
      if (new URL(url).pathname === "/api/auth/login") {
        logins++;
        await new Promise((r) => setTimeout(r, 10));
        return response(200, { token: "fresh" });
      }
      return init.headers.authorization === "Bearer fresh" ? response(200, { visitors: 1 }) : response(401, { error: { message: "Unauthorized" } });
    }) as unknown as typeof fetch;
    const fs = memFs();
    tokenCache(CACHE, fs).set(`${BASE}|agent-viewer`, "stale");
    const client = createUmamiClient({ baseUrl: BASE, websiteId: W, auth: auth(pw, { fs }), fetch: fetchImpl, ...quiet });
    await Promise.all([1, 2, 3].map(() => client.website("/active")));
    expect(logins).toBe(1);
  });

  it("the cache keeps other instances' tokens and survives a corrupt file", () => {
    const fs = memFs({ [CACHE]: "not json" });
    const c = tokenCache(CACHE, fs);
    expect(c.get("a|u")).toBeNull();
    c.set("a|u", "t1");
    c.set("b|u", "t2");
    c.drop("a|u");
    c.drop("never|there");
    expect(c.get("a|u")).toBeNull();
    expect(c.get("b|u")).toBe("t2");
    expect(tokenCache(CACHE, memFs({ [CACHE]: "null" })).get("a|u")).toBeNull();
  });

  it("chmods only a directory it created itself, never one that was already there", () => {
    const fresh = memFs();
    tokenCache(CACHE, fresh).set("k", "t");
    expect(fresh.modes.get("/home/x/.cache/umami-harness")).toBe(0o700);
    const existing = memFs({}, { existingDirs: ["/home/x/.cache/umami-harness"] });
    tokenCache(CACHE, existing).set("k", "t");
    expect(existing.modes.has("/home/x/.cache/umami-harness")).toBe(false);
    expect(existing.modes.get(CACHE)).toBe(0o600);
  });
});
