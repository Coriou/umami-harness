import { describe, expect, it } from "vitest";
import { HarnessError } from "../../src/errors.js";
import { backoffMs, createUmamiClient, defaultFetch, parseUmamiError, scrub, type ClientAuth, type ClientOptions } from "../../src/client/http.js";
import { authHeaders, baseUrlOf, urlPath } from "../../src/client/flavor.js";
import { scripted } from "../helpers.js";
import { W, OTHER } from "../guard/reproductions.js";

const BASE = "http://lab.invalid";
const KEY = `umami_SENTINEL${"k".repeat(24)}`;
const apiKeyAuth: ClientAuth = { kind: "api_key", token: async () => KEY, refresh: async () => false, secrets: () => [KEY] };
const quiet = { sleep: async () => {}, log: () => {} };
const client = (f: typeof fetch, o: Partial<ClientOptions> = {}) => createUmamiClient({ baseUrl: BASE, websiteId: W, auth: apiKeyAuth, fetch: f, ...quiet, ...o });
const range = { startAt: 1, endAt: 2 };
const err = (p: Promise<unknown>) => p.then(() => { throw new Error("expected a rejection"); }, (e: unknown) => e as HarnessError);

describe("every request goes through the guard", () => {
  it("a refused request never reaches the network", async () => {
    const f = scripted([]);
    const c = client(f.fetch);
    await expect(c.website("/sessions", range)).rejects.toMatchObject({ kind: "privacy_guard" });
    await expect(c.get(`/api/websites/${W}/event-data/values`, range)).rejects.toMatchObject({ kind: "privacy_guard" });
    await expect(c.website("/metrics", { ...range, type: "distinctId" })).rejects.toThrow(/COUNTED|count/i);
    await expect(c.website("/metrics", { ...range, type: "referrer", event: "signup" })).rejects.toMatchObject({ code: "EVENTS_WITH_ACQUISITION" });
    await expect(c.get(`/api/websites/${OTHER}/stats`, range)).rejects.toMatchObject({ kind: "privacy_guard" });
    expect(f.calls).toEqual([]);
  });

  it("the client has no write method, and its public methods cannot pass the count capability", () => {
    const c = client(scripted([]).fetch);
    expect(Object.keys(c).sort()).toEqual(["baseUrl", "countIdentifiedSessions", "flavor", "get", "heartbeat", "login", "probe", "website", "websiteId"]);
    expect(c.get.length).toBe(2);
    expect(c.website.length).toBe(2);
    expect(c.probe.length).toBe(2);
  });

  it("counts identified sessions from distinctId rows; the ids never leave the client", async () => {
    const raw = [{ x: "visitor-a", y: 3 }, { x: "visitor-b", y: 1 }];
    const f = scripted([{ status: 200, body: raw }]);
    const out = await client(f.fetch).countIdentifiedSessions(range);
    expect(out).toEqual({ count: 2, capped: false });
    expect(JSON.stringify(out)).not.toContain("visitor-");
    expect(f.calls[0]?.url).toBe(`${BASE}/api/websites/${W}/metrics?type=distinctId&startAt=1&endAt=2&limit=10000`);
    const many = scripted([{ status: 200, body: Array.from({ length: 10000 }, (_, i) => ({ x: `v${i}`, y: 1 })) }]);
    expect(await client(many.fetch).countIdentifiedSessions(range)).toEqual({ count: 10000, capped: true });
  });

  it("strips realtime's per-visitor events before returning", async () => {
    const f = scripted([{ status: 200, body: { events: [{ sessionId: "s1" }], totals: { views: 3, visitors: 1, events: 0, countries: 1 }, series: {} } }]);
    const body = (await client(f.fetch).get(`/api/realtime/${W}`, { timezone: "UTC" })) as Record<string, unknown>;
    expect(body.events).toBeUndefined();
    expect(body.totals).toEqual({ views: 3, visitors: 1, events: 0, countries: 1 });
  });
});

describe("transport", () => {
  it("sends the key only in the Authorization header; public endpoints carry none; never follows redirects", async () => {
    const f = scripted([{ status: 200, body: { ok: true } }, { status: 200, body: { enabled: false } }, { status: 200, body: [] }]);
    const c = client(f.fetch);
    await c.heartbeat();
    await c.website("/recorder");
    await c.website("/metrics", { ...range, type: "path", hostname: "www.example.com" });
    expect(f.calls[0]?.init.headers.authorization).toBeUndefined();
    expect(f.calls[1]?.init.headers.authorization).toBeUndefined();
    expect(f.calls[2]?.init.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(f.calls[2]?.url).toBe(`${BASE}/api/websites/${W}/metrics?startAt=1&endAt=2&type=path&hostname=www.example.com`);
    expect(f.calls.every((x) => !x.url.includes(KEY) && x.init.redirect === "manual")).toBe(true);
    expect(f.calls[0]?.init.headers["user-agent"]).toMatch(/^umami-harness\//);
  });

  it("a redirect is refused, not followed (the credential would travel)", async () => {
    const f = scripted([{ status: 301, headers: { location: "https://elsewhere.example/api/me" } }]);
    const e = await err(client(f.fetch).get("/api/me"));
    expect(e).toMatchObject({ kind: "network", code: "REDIRECT_REFUSED", status: 301 });
    expect(e.message).toContain("https://elsewhere.example");
    expect(e.message).not.toContain("/api/me?");
    expect(f.calls).toHaveLength(1);
  });

  it("retries 429 / 5xx (honouring Retry-After) and network failures, then succeeds", async () => {
    const waits: number[] = [];
    const logs: string[] = [];
    const f = scripted([{ status: 503 }, { status: 429, headers: { "retry-after": "2" } }, new TypeError("fetch failed"), { status: 200, body: { visitors: 1 } }]);
    const c = client(f.fetch, { sleep: async (ms) => void waits.push(ms), log: (l) => void logs.push(l) });
    expect(await c.website("/active")).toEqual({ visitors: 1 });
    expect(waits).toEqual([1000, 2000, 4000]);
    expect(logs).toHaveLength(3);
  });

  it("bounds each request by one total deadline, retries included, and honours a caller's AbortSignal (GLOBAL-B S6)", async () => {
    // An instance that accepts the connection and never answers: the fetch only ends when its signal aborts.
    const hang: typeof fetch = (_u, init) => new Promise((_, reject) => {
      if (init?.signal?.aborted) reject(init.signal.reason);
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
    let calls = 0;
    const counting: typeof fetch = (u, init) => (calls++, hang(u, init));
    const t0 = Date.now();
    const e = await err(client(counting, { timeoutMs: 300 }).heartbeat());
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(e).toMatchObject({ kind: "network", code: "TIMEOUT" });
    expect(e.message).toMatch(/timed out after 300 ms/);
    expect(calls).toBe(1); // a timeout spent the whole budget: never retried
    // A 503 then silence: the retry gets only what is left of the budget.
    let n = 0;
    const slow: typeof fetch = (u, init) => (n++ === 0 ? Promise.resolve(new Response("{}", { status: 503 })) : hang(u, init));
    const t1 = Date.now();
    expect(await err(client(slow, { timeoutMs: 400 }).heartbeat())).toMatchObject({ code: "TIMEOUT" });
    expect(Date.now() - t1).toBeLessThan(2000);
    const ac = new AbortController();
    const pending = err(client(hang, { signal: ac.signal }).heartbeat());
    ac.abort();
    expect(await pending).toMatchObject({ kind: "network", code: "ABORTED" });
  });

  it("gives up after MAX_TRIES with the count, and names a timeout, a refused TLS certificate and an unreachable host", async () => {
    const o = scripted([1, 2, 3, 4].map(() => ({ status: 503 })));
    const oe = await err(client(o.fetch).website("/active"));
    expect(oe.message).toMatch(/HTTP 503.*\(after 4 tries\)/);
    expect(oe.fix).toMatch(/overloaded/);
    // A 500 is usually the request's fault: tried twice, and not blamed on load.
    const f = scripted([{ status: 500 }, { status: 500, body: { error: { message: "boom", code: "internal", status: 500 } } }, { status: 200, body: {} }]);
    const e = await err(client(f.fetch).website("/active"));
    expect(e.message).toBe(`GET /api/websites/${W}/active → HTTP 500 internal: boom (after 2 tries)`);
    expect(f.calls).toHaveLength(2);
    expect(e).toMatchObject({ kind: "upstream", code: "UMAMI_ERROR", status: 500 });
    expect(e.fix).not.toMatch(/overloaded/);
    expect(e.fix).toMatch(/failed on this request \(HTTP 500\) 2 times.*the request is the cause.*UMAMI_HARNESS_DEBUG=1/);
    const t = scripted([1, 2].map(() => Object.assign(new Error("t"), { name: "TimeoutError" })));
    const te = await err(client(t.fetch, { maxTries: 2, timeoutMs: 50 }).heartbeat());
    expect(te).toMatchObject({ kind: "network", code: "TIMEOUT" });
    expect(te.message).toMatch(/timed out after 50 ms/);
    expect(te.fix).toMatch(/http:\/\/lab.invalid did not answer in time.*--timeout SECONDS/);
    const tls = scripted([Object.assign(new TypeError("fetch failed"), { cause: { code: "CERT_HAS_EXPIRED" } })]);
    const tlse = await err(client(tls.fetch).heartbeat());
    expect(tlse).toMatchObject({ kind: "network", code: "TLS" });
    expect(tls.calls).toHaveLength(1); // a certificate problem is not retried
    const down = scripted([1, 2, 3, 4].map(() => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } })));
    expect(await err(client(down.fetch).heartbeat())).toMatchObject({ kind: "network", code: "UNREACHABLE" });
    expect(down.calls).toHaveLength(1); // nothing listening, or a mistyped host: retrying cannot help
    const dns = scripted([Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } })]);
    expect(await err(client(dns.fetch).heartbeat())).toMatchObject({ kind: "network", code: "UNREACHABLE" });
    expect(dns.calls).toHaveLength(1);
    const reset = scripted([Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }), { status: 200, body: { ok: true } }]);
    expect(await client(reset.fetch).heartbeat()).toEqual({ ok: true });
  });

  it("an HTML 4xx is not Umami: instance.url points at something else (a site, a proxy, a login page)", async () => {
    const html = scripted([{ status: 404, body: "<!doctype html><title>Example Domain</title>" }]);
    const e = await err(client(html.fetch).website("/stats", range));
    expect(e).toMatchObject({ kind: "upstream", code: "UMAMI_NOT_JSON", status: 404 });
    expect(e.message).not.toContain("Example Domain");
    expect(e.fix).toContain("instance.url");
    expect(e.fix).toContain('must print {"ok":true}');
  });

  it("Umami's error envelope becomes a clean error with a fix, without the query string", async () => {
    const unauthorized = { status: 401, body: { error: { message: "Unauthorized", code: "unauthorized", status: 401 } } };
    const e1 = await err(client(scripted([unauthorized]).fetch).website("/stats", range));
    expect(e1).toMatchObject({ kind: "auth", code: "WEBSITE_NOT_READABLE", status: 401 });
    expect(e1.message).toBe(`GET /api/websites/${W}/stats → HTTP 401 unauthorized: Unauthorized`);
    expect(e1.fix).toContain("Umami answers 401 both for a refused credential and for a user who cannot view website");
    expect(e1.fix).toContain("umami-harness status");
    const e2 = await err(client(scripted([unauthorized]).fetch).get("/api/me"));
    expect(e2).toMatchObject({ kind: "auth", code: "CREDENTIAL_REFUSED" });
    expect(e2.fix).toContain("umami-harness doctor");
    const e3 = await err(client(scripted([{ status: 404, body: { error: { message: "Not found", code: "not-found", status: 404 } } }]).fetch).website("/daterange"));
    expect(e3).toMatchObject({ code: "WEBSITE_NOT_READABLE" });
    expect(e3.fix).toContain("if it belongs to the admin user, transfer it to one");
    const e4 = await err(client(scripted([{ status: 400, body: { error: "Bad request" } }]).fetch).get("/api/me"));
    expect(e4).toMatchObject({ kind: "upstream", code: "UMAMI_ERROR", status: 400 });
    expect(e4.message).toBe("GET /api/me → HTTP 400: Bad request");
    expect(e4.fix).toBeUndefined();
  });

  it("on a 401 asks the auth to refresh ONCE, then retries; a second 401 is an error (no loop)", async () => {
    let refreshes = 0;
    const auth: ClientAuth = { kind: "password", token: async () => "tok", refresh: async () => { refreshes++; return true; }, secrets: () => [] };
    const ok = scripted([{ status: 401, body: { error: { message: "Unauthorized" } } }, { status: 200, body: { visitors: 3 } }]);
    expect(await client(ok.fetch, { auth }).website("/active")).toEqual({ visitors: 3 });
    const ko = scripted([{ status: 401 }, { status: 401 }, { status: 401 }]);
    await expect(client(ko.fetch, { auth }).website("/active")).rejects.toThrow(/HTTP 401/);
    expect(refreshes).toBe(2);
    expect(ko.calls).toHaveLength(2);
  });

  it("never lets a credential into an error message (sentinel secret echoed by the server)", async () => {
    const f = scripted([{ status: 400, body: { error: { message: `bad token ${KEY}` } } }]);
    const e = await err(client(f.fetch).website("/active"));
    expect(e.message).toContain("bad token [redacted]");
    expect(e.message).not.toContain("SENTINEL");
    const n = scripted([new Error(`connect failed for ${KEY}`)]);
    const e2 = await err(client(n.fetch, { maxTries: 1 }).website("/active"));
    expect(e2.message).not.toContain("SENTINEL");
  });

  it("a body that is not JSON (not an Umami instance) is a clean error; the telemetry script is text", async () => {
    await expect(client(scripted([{ status: 200, body: "<html>hi</html>" }]).fetch).heartbeat()).rejects.toMatchObject({ code: "UMAMI_NOT_JSON" });
    const t = scripted([{ status: 200, body: "(function(){var u='https://x/?v=3.4.1&t=1'})()" }]);
    expect(await client(t.fetch).get("/api/scripts/telemetry")).toEqual({ version: "3.4.1" });
    expect(await client(scripted([{ status: 200, body: "" }]).fetch).heartbeat()).toEqual({});
  });

  it("a website call needs a credential; without one it is CREDENTIAL_MISSING before any request", async () => {
    const f = scripted([{ status: 200, body: { ok: true } }]);
    const c = client(f.fetch, { auth: null });
    await expect(c.website("/active")).rejects.toMatchObject({ kind: "auth", code: "CREDENTIAL_MISSING" });
    await c.heartbeat();
    expect(f.calls).toHaveLength(1);
  });

  it("probe returns 4xx answers instead of throwing, and says whether the body was JSON", async () => {
    const f = scripted([{ status: 404, body: "<html>404</html>" }, { status: 404, body: { error: "Not found" } }, { status: 200, body: "<html/>" }, { status: 200, body: { a: 1 } }]);
    const c = client(f.fetch);
    expect(await c.probe("/api/config")).toEqual({ status: 404, body: null, json: false });
    expect(await c.probe("/api/config")).toEqual({ status: 404, body: null, json: true });
    expect(await c.probe("/api/config")).toEqual({ status: 200, body: null, json: false });
    expect(await c.probe("/api/config")).toEqual({ status: 200, body: { present: true }, json: true });
  });

  it("helpers", () => {
    expect(parseUmamiError('{"error":{"message":"Bad request","code":"bad-request","status":400}}')).toEqual({ message: "Bad request", code: "bad-request" });
    expect(parseUmamiError('{"message":"top"}')).toEqual({ message: "top", code: undefined });
    expect(parseUmamiError("<h1>502 Bad Gateway</h1>").message).toBe("502 Bad Gateway");
    expect(parseUmamiError("").message).toBeUndefined();
    expect(scrub("a umami_x123 b", ["umami_x123"])).toBe("a [redacted] b");
    expect([1, 2, 3, 6].map((a) => backoffMs(a))).toEqual([1000, 2000, 4000, 16000]);
    expect(backoffMs(1, "3")).toBe(3000);
    expect(backoffMs(1, "junk")).toBe(1000);
    const now = Date.parse("2026-12-11T12:00:00Z");
    expect(backoffMs(1, "Fri, 11 Dec 2026 12:00:05 GMT", now)).toBe(5000);
    expect(backoffMs(1, "Fri, 11 Dec 2026 11:59:00 GMT", now)).toBe(1000);
  });

  it("a short secret is redacted only as a whole token, never inside another one (that would reveal it)", () => {
    const pw = "umami";
    expect(scrub("key umami_Qcs0abcdefgh… on https://umami.example.com/api", [pw])).toBe("key umami_Qcs0abcdefgh… on https://umami.example.com/api");
    expect(scrub("password: umami", [pw])).toBe("password: [redacted]");
    expect(scrub('{"password":"umami"}', [pw])).toBe('{"password":"[redacted]"}');
    expect(scrub("(umami)", [pw])).toBe("([redacted])");
    expect(scrub("abcd", ["abcd"])).toBe("[redacted]");
    expect(scrub("a abc b", ["abc"])).toBe("a abc b");
    expect(scrub("xxSECRET-VALUE-99yy and SECRET-VALUE-99", ["SECRET-VALUE-99"])).toBe("xx[redacted]yy and [redacted]");
    expect(scrub("pw hunter22", ["hunter22"])).toBe("pw [redacted]");
  });

  it("a short secret next to = : & ? ! / \\ or a sentence's final period is redacted; inside a host name it is not", () => {
    const pw = "abcde";
    expect(scrub("pw=abcde.", [pw])).toBe("pw=[redacted].");
    expect(scrub("user:abcde:x", [pw])).toBe("user:[redacted]:x");
    expect(scrub('{"password":"abcde\\n"}', [pw])).toBe('{"password":"[redacted]\\n"}');
    expect(scrub("?pw=abcde&next=1", [pw])).toBe("?pw=[redacted]&next=1");
    expect(scrub("no abcde! and /abcde/ and \\abcde", [pw])).toBe("no [redacted]! and /[redacted]/ and \\[redacted]");
    expect(scrub("it was abcde. Then", [pw])).toBe("it was [redacted]. Then");
    expect(scrub("https://abcde.example.com/x and abcde_Qcs0 and xabcde", [pw])).toBe("https://abcde.example.com/x and abcde_Qcs0 and xabcde");
  });

  it("overlapping secrets are redacted longest first (no trailing character left over)", () => {
    expect(scrub("token SECRET-VALUE-99X here", ["SECRET-VALUE-99", "SECRET-VALUE-99X"])).toBe("token [redacted] here");
    expect(scrub("pw abcdef here", ["abcde", "abcdef"])).toBe("pw [redacted] here");
  });
});

describe("Umami Cloud", () => {
  it("base URL with the optional region after /v1; paths drop /api; the key goes as bearer and x-umami-api-key", async () => {
    expect(baseUrlOf({ cloud: true })).toBe("https://api.umami.is/v1");
    expect(baseUrlOf({ cloud: true, region: "eu" })).toBe("https://api.umami.is/v1/eu");
    expect(baseUrlOf({ url: "https://stats.example.com/umami/" })).toBe("https://stats.example.com/umami");
    expect(urlPath("cloud", "/api/websites/x/stats")).toBe("/websites/x/stats");
    expect(urlPath("self-hosted", "/api/websites/x/stats")).toBe("/api/websites/x/stats");
    expect(authHeaders("cloud", "api_k")).toEqual({ authorization: "Bearer api_k", "x-umami-api-key": "api_k" });
    expect(authHeaders("cloud", null)).toEqual({});
    const cloudKey = "api_SENTINELcloudkey";
    const auth: ClientAuth = { kind: "cloud_key", token: async () => cloudKey, refresh: async () => false, secrets: () => [cloudKey] };
    const f = scripted([{ status: 200, body: { visitors: 1 } }]);
    const c = client(f.fetch, { auth, flavor: "cloud", baseUrl: "https://api.umami.is/v1/eu" });
    await c.website("/active");
    expect(f.calls[0]?.url).toBe(`https://api.umami.is/v1/eu/websites/${W}/active`);
    expect(f.calls[0]?.init.headers["x-umami-api-key"]).toBe(cloudKey);
  });

  it("Cloud requests are spaced to at most 3 per second, 2 in flight (real clock)", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const starts: number[] = [];
    const fetchImpl = (async () => {
      starts.push(performance.now());
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 400));
      inFlight--;
      return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ visitors: 1 }) };
    }) as unknown as typeof fetch;
    const c = createUmamiClient({ baseUrl: BASE, websiteId: W, auth: apiKeyAuth, fetch: fetchImpl, flavor: "cloud", log: () => {} });
    await Promise.all([1, 2, 3, 4].map(() => c.website("/active")));
    expect(maxInFlight).toBe(2);
    // starts are scheduled on the clock from the first one (a late timer must not let the next start early)
    const first = starts[0] ?? 0;
    for (let i = 1; i < starts.length; i++) expect((starts[i] ?? 0) - first).toBeGreaterThanOrEqual(i * 334 - 15);
  });

  it("self-hosted runs at most 4 requests in flight", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchImpl = (async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 2));
      inFlight--;
      return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ visitors: 1 }) };
    }) as unknown as typeof fetch;
    const c = client(fetchImpl);
    await Promise.all(Array.from({ length: 10 }, () => c.website("/active")));
    expect(maxInFlight).toBe(4);
  });
});

describe("no network in tests", () => {
  it("the default fetch refuses under vitest, and is the global one otherwise", async () => {
    await expect(defaultFetch({ VITEST: "true" })("https://umami.example.com/api/me?x=1")).rejects.toThrow("no network in tests: inject a fetch (refused https://umami.example.com/api/me)");
    expect(defaultFetch({})).toBe(globalThis.fetch);
  });

  it("a client built without a fetch, under vitest, cannot reach the network", async () => {
    const c = createUmamiClient({ baseUrl: BASE, websiteId: W, auth: apiKeyAuth, env: { VITEST: "true" }, ...quiet, maxTries: 1 });
    await expect(c.heartbeat()).rejects.toMatchObject({ kind: "network" });
  });
});
