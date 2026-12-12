import { describe, expect, it } from "vitest";
import { HarnessError } from "../../src/errors.js";
import { checkRequest, sanitizeJourneys, sanitizeResponse, sanitizeSegment, telemetryVersion, type CheckContext } from "../../src/privacy/guard.js";
import { isAcquisitionLike, isIdentifierLike, nameFamilies } from "../../src/privacy/names.js";
import { METRIC_TYPES, STRICT, STRICT_ENDPOINTS } from "../../src/privacy/profiles.js";
import { RULES } from "../../src/privacy/rules.js";
import { VALUE_PROPERTIES, W } from "../guard/reproductions.js";

const ctx: CheckContext = { websiteId: W, valueProperties: VALUE_PROPERTIES };
const range = { startAt: 1, endAt: 2 };
const site = (sub: string) => `/api/websites/${W}${sub}`;
const metrics = site("/metrics");

const refused = (method: string, path: string, query: Record<string, unknown> = {}, c: CheckContext = ctx): string => {
  try {
    checkRequest(method, path, query, c);
  } catch (e) {
    expect(e).toBeInstanceOf(HarnessError);
    const h = e as HarnessError;
    expect(h.kind).toBe("privacy_guard");
    expect(h.exitCode).toBe(5);
    expect(h.message).toContain("refused by the privacy guard, strict profile");
    expect(h.message).not.toMatch(/startAt=|\?.*=/); // never a query string
    return h.message;
  }
  throw new Error(`not refused: ${method} ${path} ${JSON.stringify(query)}`);
};
const allowed = (method: string, path: string, query: Record<string, unknown> = {}, c: CheckContext = ctx) =>
  expect(() => checkRequest(method, path, query, c), `${path} ${JSON.stringify(query)}`).not.toThrow();

describe("the allow-list", () => {
  it("says which endpoints need the credential", () => {
    expect(checkRequest("GET", "/api/heartbeat", {}, ctx).auth).toBe(false);
    expect(checkRequest("GET", site("/recorder"), {}, ctx).auth).toBe(false);
    expect(checkRequest("POST", "/api/auth/login", {}, ctx).auth).toBe(false);
    expect(checkRequest("GET", "/api/config", {}, ctx).auth).toBe(false);
    expect(checkRequest("GET", "/api/scripts/telemetry", {}, ctx).auth).toBe(false);
    expect(checkRequest("GET", "/api/me", {}, ctx).auth).toBe(true);
  });

  it.each([
    "/sessions", "/sessions/abc", "/sessions/abc/activity", "/sessions/abc/properties", "/sessions/abc/replays", "/sessions/stats", "/sessions/weekly",
    "/session-data/values", "/session-data/stats", "/session-data/property-series", "/session-data-pivot",
    "/events", "/event-data", "/event-data/abc", "/event-data/properties", "/event-data/fields", "/event-data-pivot",
    "/values", "/replays", "/replays/saved", "/heatmaps", "/reports/attribution", "/attribution", "/revenue/stats", "/revenue/sessions",
    "/errors", "/errors/stats", "/export", "/breakdown", "/retention", "/performance", "/performance/stats", "/utm/metrics", "/boards", "/pixels", "/links",
    "/journeys", "/shares",
  ])("refuses /api/websites/:id%s", (sub) => {
    refused("GET", site(sub), range);
  });

  it("names the reason for a refused surface; not-personal ones say they are not offered", () => {
    expect(refused("GET", site("/sessions"), range)).toContain("per-visitor session rows: never read by this tool");
    expect(refused("GET", site("/performance"), range)).toContain("not offered by this version");
    expect(refused("POST", "/api/batch", {})).toContain("a write");
  });

  it("refuses writes, other websites, other surfaces and odd paths", () => {
    expect(refused("POST", site(""), {})).toContain("read-only");
    expect(refused("DELETE", site(""), {})).toContain("read-only");
    expect(refused("POST", "/api/send", {})).toContain("read-only");
    expect(refused("POST", "/api/me/api-keys", {})).toContain("read-only");
    expect(refused("GET", "/api/websites/00000000-0000-4000-8000-000000000000/stats", range)).toContain("only the selected website");
    refused("GET", "/api/users", {});
    refused("GET", "/api/admin/websites", {});
    refused("GET", site("/stats/../sessions"), {});
    refused("GET", site("/STATS"), {});
    refused("GET", `${site("/stats")}?x=1`, {});
    refused("GET", site("/%73essions"), {});
    refused("GET", "heartbeat", {});
  });

  it("allow-list sanity: every endpoint is a GET except the login", () => {
    expect(STRICT_ENDPOINTS.filter((e) => e.method !== "GET").map((e) => e.path)).toEqual(["/api/auth/login"]);
  });

  it("the website id is matched case-insensitively", () => {
    allowed("GET", `/api/websites/${W.toUpperCase()}/active`);
  });
});

describe("query parameters", () => {
  it("refuses identifying filters and unknown parameters", () => {
    for (const k of ["distinctId", "city", "region", "segment", "cohort", "search", "compare", "propertyName", "sessionId"]) {
      expect(refused("GET", site("/stats"), { ...range, [k]: "x" })).toContain(`"${k}" is not allowed`);
    }
  });

  it("offers only the aggregate breakdowns; never city, region, query, or a distinctId listing", () => {
    for (const t of METRIC_TYPES) allowed("GET", metrics, { ...range, type: t });
    for (const t of ["city", "region", "query", "fullPath", "title", "tag", "screen", "url"]) expect(refused("GET", metrics, { ...range, type: t })).toContain("not an offered breakdown");
    expect(refused("GET", metrics, { ...range, type: "distinctId" })).toContain("may only be COUNTED");
    expect(refused("GET", metrics, range)).toContain("needs a type");
    expect(refused("GET", site("/stats"), { ...range, type: "path" })).toContain("metrics, segments and goal endpoints only");
  });

  it("the identified-session count: metrics type=distinctId with dates and limit only, never expanded, never filtered", () => {
    const count = { ...ctx, countIdentified: true };
    allowed("GET", metrics, { ...range, type: "distinctId", limit: 10000 }, count);
    expect(refused("GET", `${metrics}/expanded`, { ...range, type: "distinctId" }, count)).toContain("COUNTED");
    expect(refused("GET", metrics, { ...range, type: "distinctId", hostname: "x" }, count)).toContain("COUNTED");
    expect(refused("GET", metrics, { ...range, type: "path" }, count)).toContain("distinctId request only");
  });

  it("refuses events combined with acquisition (conversion attribution)", () => {
    expect(refused("GET", metrics, { ...range, type: "referrer", event: "signup_done" })).toMatch(/conversion attribution|"event" is not allowed/);
    expect(refused("GET", metrics, { ...range, type: "event", utmCampaign: "dec" })).toContain("utmCampaign");
    expect(refused("GET", metrics, { ...range, type: "event", referrer: "search.example" })).toContain("referrer");
    expect(refused("GET", site("/stats"), { ...range, event: "x", utmMedium: "email" })).toContain("utmMedium");
    allowed("GET", metrics, { ...range, type: "referrer" });
    allowed("GET", metrics, { ...range, type: "event" });
    allowed("GET", site("/stats"), { ...range, utmSource: "newsletter" });
  });

  it("event-scoped endpoints never take an acquisition filter (two real 3.5.1 leaks)", () => {
    expect(refused("GET", site("/event-data/events"), { ...range, utmSource: "newsletter" })).toMatch(/utmSource.*conversion attribution/);
    expect(refused("GET", `/api/realtime/${W}`, { referrer: "search.example" })).toMatch(/referrer.*conversion attribution/);
    for (const k of ["referrer", "domain", "channel", "utmSource", "utmMedium", "utmCampaign", "utmContent", "utmTerm"]) {
      expect(refused("GET", site("/event-data/events"), { ...range, [k]: "x" })).toContain("conversion attribution");
      expect(refused("GET", `/api/realtime/${W}`, { timezone: "UTC", [k]: "x" })).toContain("conversion attribution");
      expect(refused("GET", site("/session-data/properties"), { ...range, [k]: "x" })).toContain("conversion attribution");
    }
  });

  it("acquisition only on stats / pageviews / metrics, never with an event type or an event filter", () => {
    allowed("GET", site("/pageviews"), { ...range, unit: "day", timezone: "UTC", utmSource: "x" });
    allowed("GET", `${metrics}/expanded`, { ...range, type: "path", referrer: "search.example" });
    allowed("GET", metrics, { ...range, type: "channel", path: "/pricing" });
    expect(refused("GET", `${metrics}/expanded`, { ...range, type: "event", referrer: "search.example" })).toContain("conversion attribution");
    expect(refused("GET", site("/pageviews"), { ...range, event: "x", utmSource: "x" })).toContain("conversion attribution");
    expect(refused("GET", metrics, { ...range, type: "path", event: "x" })).toContain('"event" is not allowed');
    expect(refused("GET", site("/stats"), { ...range, event: "x" })).toContain('"event" is not allowed');
  });

  it("parameters are allowed PER ENDPOINT (every endpoint × every parameter the client knows)", () => {
    const FILTERS = ["hostname", "path", "referrer", "utmSource", "utmMedium", "utmCampaign", "utmContent", "utmTerm", "title", "country", "device", "browser", "os", "language", "match"];
    const expected: Record<string, string[]> = {
      "/api/heartbeat": [],
      "/api/config": [],
      "/api/scripts/telemetry": [],
      "/api/me": [],
      "/api/websites": ["includeTeams", "page", "pageSize"],
      [site("/stats")]: ["startAt", "endAt", ...FILTERS],
      [site("/pageviews")]: ["startAt", "endAt", "unit", "timezone", ...FILTERS],
      [site("/metrics")]: ["startAt", "endAt", "type", "limit", ...FILTERS],
      [site("/metrics/expanded")]: ["startAt", "endAt", "type", "limit", ...FILTERS],
      [site("/segments")]: ["type", "search"],
      [site("/event-data/events")]: ["startAt", "endAt", "hostname"],
      [site("/event-data/values")]: ["startAt", "endAt", "hostname"], // + eventName and propertyName, always (below)
      [site("/events/series")]: ["startAt", "endAt", "unit", "timezone", "hostname", "path"],
      [site("/session-data/properties")]: ["startAt", "endAt"],
      [site("/goals/stats")]: ["startAt", "endAt", "hostname"],
      [site("/funnels/stats")]: ["startAt", "endAt", "hostname"],
      [site("/journeys")]: ["startAt", "endAt", "hostname"],
      [site("/active")]: [],
      [site("/daterange")]: [],
      [site("/recorder")]: [],
      [`/api/realtime/${W}`]: ["timezone", "hostname"],
    };
    const universe = ["startAt", "endAt", "unit", "timezone", "type", "limit", "offset", "includeTeams", "page", "pageSize", "hostname", "path", "event",
      "referrer", "domain", "channel", "utmSource", "utmMedium", "utmCampaign", "utmContent", "utmTerm", "distinctId", "city", "region", "segment", "cohort",
      "search", "compare", "propertyName", "sessionId", "query", "url", "title", "tag", "country", "device", "browser", "os", "language", "screen", "match"];
    const value = (k: string): unknown => ({ startAt: 1, endAt: 2, type: "path", limit: 5, unit: "day", timezone: "UTC", includeTeams: 1, page: 1, pageSize: 10, match: "any" } as Record<string, unknown>)[k] ?? "x";
    expect(Object.keys(expected).length).toBe(STRICT_ENDPOINTS.length - 1); // all but the login POST
    const ok = (path: string, q: Record<string, unknown>) => {
      try {
        checkRequest("GET", path, q, ctx);
        return true;
      } catch (e) {
        expect(e).toBeInstanceOf(HarnessError);
        return false;
      }
    };
    for (const [path, allowedKeys] of Object.entries(expected)) {
      const base: Record<string, unknown> = /\/metrics/.test(path) ? { type: "path" } : /\/segments$/.test(path) ? { type: "segment" } : /\/event-data\/values$/.test(path) ? { eventName: "plan_select", propertyName: "size" }
        : /\/goals\/stats$/.test(path) ? { type: "event", value: "signup_click" } : /\/funnels\/stats$/.test(path) ? { steps: JSON.stringify([{ type: "path", value: "/a" }, { type: "event", value: "signup_click" }]), window: 60 }
        : /\/journeys$/.test(path) ? { steps: 3 } : {};
      const baseAllowed = (k: string) => k === "type" && (/\/metrics/.test(path) || /\/segments$/.test(path) || /\/goals\/stats$/.test(path));
      for (const k of universe) {
        const q = { ...base, [k]: k === "type" ? (base.type ?? "path") : value(k) };
        expect(ok(path, q), `${path} ${k}`).toBe(allowedKeys.includes(k) || baseAllowed(k));
        expect(ok(path, { ...base, [`${k}1`]: "x" }), `${path} ${k}1`).toBe(allowedKeys.includes(k) && k !== "match" && FILTERS.includes(k));
      }
    }
  });

  it("a suffixed filter (referrer1, event1…) is judged by its base name, as Umami reads it", () => {
    expect(refused("GET", metrics, { ...range, type: "event", referrer1: "eq.search.example" })).toMatch(/referrer.*conversion attribution/);
    expect(refused("GET", metrics, { ...range, type: "event", utmSource12: "eq.nl" })).toMatch(/utmSource.*conversion attribution/);
    expect(refused("GET", site("/stats"), { ...range, referrer: "eq.a.example", event1: "eq.signup_done" })).toContain("conversion attribution");
    expect(refused("GET", site("/stats"), { ...range, event1: "eq.x" })).toContain('"event1" is not allowed');
    expect(refused("GET", site("/stats"), { ...range, distinctId1: "s." })).toContain('"distinctId1" is not allowed');
    expect(refused("GET", site("/stats"), { ...range, city2: "eq.Lyon" })).toContain('"city2" is not allowed');
    expect(refused("GET", site("/stats"), { ...range, startAt1: 5 })).toContain('"startAt1" is not allowed');
    expect(refused("GET", site("/stats"), { ...range, referrer100: "eq.a.example" })).toContain('"referrer100" is not allowed');
    expect(refused("GET", site("/stats"), { ...range, referrer0: "eq.a.example" })).toContain('"referrer0" is not allowed');
    expect(refused("GET", `/api/realtime/${W}`, { referrer1: "eq.a.example" })).toContain("conversion attribution");
    expect(refused("GET", site("/event-data/events"), { ...range, utmCampaign3: "x" })).toContain("conversion attribution");
    allowed("GET", site("/stats"), { ...range, hostname: "www.example.com", referrer: "eq.a.example", referrer1: "eq.b.example", referrer2: "eq.c.example" });
    expect(refused("GET", site("/stats"), { ...range, match: "some" })).toContain("match must be all or any");
  });

  it("the segments listing: type segment or cohort only, nothing else", () => {
    const segs = site("/segments");
    allowed("GET", segs, { type: "segment" });
    allowed("GET", segs, { type: "cohort" });
    expect(refused("GET", segs, { type: "segment", page: 2 })).toContain('"page" is not allowed');
    expect(refused("GET", segs, {})).toContain("type=segment or type=cohort");
    expect(refused("GET", segs, { type: "path" })).toContain("type=segment or type=cohort");
    allowed("GET", segs, { type: "segment", search: "France" }); // a name lookup past the 20-row listing
    expect(refused("GET", site("/stats"), { ...range, search: "x" })).toContain('"search" is not allowed');
    expect(refused("GET", `${segs}/bdf8b620-19e6-4ef7-837c-699463f45532`, {})).toContain("not on the allow-list");
    expect(refused("POST", segs, {})).toContain("read-only");
  });

  it("never asks event-data for one event (Umami then answers property VALUES)", () => {
    expect(refused("GET", site("/event-data/events"), { ...range, event: "signup_click" })).toContain("VALUES");
  });

  it("refuses a non-scalar parameter", () => {
    expect(refused("GET", site("/stats"), { ...range, hostname: ["a", "b"] })).toContain("must be a scalar");
  });

  it("drops undefined, null and empty values before judging", () => {
    allowed("GET", site("/stats"), { ...range, city: undefined, region: null, segment: "" });
  });
});

describe("the report engines", () => {
  it("goals: one path or one event", () => {
    allowed("GET", site("/goals/stats"), { ...range, type: "path", value: "/blog/*" });
    expect(refused("GET", site("/goals/stats"), { ...range, type: "path", value: "/blog*" })).toContain("a site path or an event name");
    allowed("GET", site("/goals/stats"), { ...range, type: "event", value: "signup_done" });
    // Event names as Umami accepts them: spaces, case, punctuation; paths with RFC 3986 characters and %XX.
    allowed("GET", site("/goals/stats"), { ...range, type: "event", value: "Signup button" });
    allowed("GET", site("/goals/stats"), { ...range, type: "event", value: "signup-click" });
    allowed("GET", site("/goals/stats"), { ...range, type: "path", value: "/caf%C3%A9/a+b:c@d" });
    for (const value of ["a,b", "x?y=1", " padded", "x".repeat(51), "a\u0007b"]) {
      expect(refused("GET", site("/goals/stats"), { ...range, type: "event", value }), value).toContain("site path or an event name");
    }
    expect(refused("GET", site("/goals/stats"), { ...range, type: "path", value: "/a,b" })).toContain("site path or an event name");
    expect(refused("GET", site("/goals/stats"), { ...range, type: "path", value: "https://x.example/a" })).toContain("site path or an event name");
    expect(refused("GET", site("/goals/stats"), { ...range, type: "url", value: "/a" })).toContain("type=path|event");
  });

  it("funnels: 2..8 steps, a window, property filters only on allowed, non-identifying properties with non-personal values", () => {
    const s = (...steps: unknown[]) => JSON.stringify(steps);
    const f = (steps: string, window: unknown = 60) => ({ ...range, steps, window });
    allowed("GET", site("/funnels/stats"), f(s({ type: "path", value: "/a" }, { type: "event", value: "signup_click" })));
    expect(refused("GET", site("/funnels/stats"), f("not json"))).toContain("JSON array");
    expect(refused("GET", site("/funnels/stats"), f(s({ type: "path", value: "/a" })))).toContain("2 to 8 steps");
    expect(refused("GET", site("/funnels/stats"), f(s(...Array.from({ length: 9 }, () => ({ type: "path", value: "/a" })))))).toContain("2 to 8 steps");
    expect(refused("GET", site("/funnels/stats"), f(s({ type: "path", value: "/a" }, { type: "path", value: "/b", extra: 1 })))).toContain("{ type, value, filters? }");
    expect(refused("GET", site("/funnels/stats"), f(s({ type: "path", value: "/a" }, { type: "path", value: "/b" }), 99999))).toContain("1 to 10080 minutes");
    const filt = (filters: unknown, type = "event") => f(s({ type: "path", value: "/a" }, { type, value: type === "event" ? "plan_select" : "/b", filters }));
    expect(refused("GET", site("/funnels/stats"), filt([{ property: "size", operator: "eq", value: "M" }], "path"))).toContain("event step only");
    expect(refused("GET", site("/funnels/stats"), filt([1, 2, 3, 4].map(() => ({ property: "size", operator: "eq", value: "M" }))))).toContain("at most 3");
    expect(refused("GET", site("/funnels/stats"), filt([{ property: "size", operator: "eq", value: "M", x: 1 }]))).toContain("{ property, operator, value }");
    expect(refused("GET", site("/funnels/stats"), filt([{ property: "userId", operator: "eq", value: "M" }]))).toContain("identifier");
    expect(refused("GET", site("/funnels/stats"), filt([{ property: "price", operator: "eq", value: "M" }]))).toContain("allow-list");
    expect(refused("GET", site("/funnels/stats"), filt([{ property: "size", operator: "re", value: "M" }]))).toContain("operator re");
    expect(refused("GET", site("/funnels/stats"), filt([{ property: "size", operator: "eq", value: "+33 6 12 34 56 78" }]))).toContain("never personal-looking");
  });

  it("journeys: 2..7 steps, start/end a path or an event", () => {
    allowed("GET", site("/journeys"), { ...range, steps: 4, startStep: "/", endStep: "signup_done" });
    expect(refused("GET", site("/journeys"), { ...range, steps: 1 })).toContain("2 to 7 steps");
    allowed("GET", site("/journeys"), { ...range, steps: 3, endStep: "Signup button" });
    expect(refused("GET", site("/journeys"), { ...range, steps: 3, endStep: "a?b" })).toContain("endStep");
  });
});

describe("event property values", () => {
  const values = site("/event-data/values");
  it("reads the values of an allow-listed property of one named event", () => {
    allowed("GET", values, { ...range, eventName: "plan_select", propertyName: "size", hostname: "www.example.com" });
  });
  it("refuses a property that is not on the project's allow-list; the package default allows none", () => {
    expect(refused("GET", values, { ...range, eventName: "plan_select", propertyName: "price" })).toContain("events.valueProperties");
    expect(refused("GET", values, { ...range, eventName: "plan_select", propertyName: "size" }, { websiteId: W })).toContain("events.valueProperties");
  });
  it("refuses identifier-like and acquisition-like names even if someone allow-lists them", () => {
    for (const prop of ["email", "userId", "cart_token", "utm_source", "referrer", "fbclid"]) {
      expect(refused("GET", values, { ...range, eventName: "plan_select", propertyName: prop }, { ...ctx, valueProperties: [prop] })).toMatch(/identifier or as how the visitor arrived/);
    }
  });
  it("a project's extra names narrow the families", () => {
    const names = nameFamilies({ extraIdentifierNames: ["memberNo"], extraAcquisitionNames: ["promoCode"] });
    for (const prop of ["memberNo", "member_no", "promo-code"]) {
      expect(refused("GET", values, { ...range, eventName: "plan_select", propertyName: prop }, { ...ctx, valueProperties: [prop], names })).toMatch(/identifier or as how the visitor arrived/);
    }
  });
  it("refuses values without one named event", () => {
    expect(refused("GET", values, { ...range, propertyName: "size" })).toContain("ONE named event");
    expect(refused("GET", values, { ...range, eventName: "a,b", propertyName: "size" })).toContain("ONE named event");
  });
  it("refuses values joined to acquisition", () => {
    for (const k of ["referrer", "utmSource", "channel", "referrer1"]) refused("GET", values, { ...range, eventName: "plan_select", propertyName: "source", [k]: "x" });
  });
});

describe("the daily event series and events per page", () => {
  const series = site("/events/series");
  it("reads counts per event per day, on one page if asked", () => {
    allowed("GET", series, { ...range, unit: "day", timezone: "UTC", hostname: "www.example.com", path: "/pricing" });
  });
  it("refuses it joined to acquisition, or narrowed to an event or a visitor", () => {
    for (const k of ["referrer", "utmSource", "utmCampaign", "channel", "domain", "event", "distinctId", "segment", "cohort"]) refused("GET", series, { ...range, [k]: "x" });
  });
  it("events per page (metrics type=event with a path filter) stays allowed, never with acquisition", () => {
    allowed("GET", metrics, { ...range, type: "event", path: "/pricing" });
    expect(refused("GET", metrics, { ...range, type: "event", path: "/pricing", referrer: "video.example" })).toContain("conversion attribution");
  });
});

describe("sanitizeResponse", () => {
  it("drops realtime's per-visitor events[] and keeps the aggregates", () => {
    const s = sanitizeResponse(`/api/realtime/${W}`, { events: [{ sessionId: "s1", __type: "pageview" }], countries: { FR: 1 }, urls: {}, referrers: {}, series: {}, totals: { views: 1 }, timestamp: 1 }) as object;
    expect(Object.keys(s).sort()).toEqual(["countries", "referrers", "series", "timestamp", "totals", "urls"]);
    expect(JSON.stringify(s)).not.toContain("sessionId");
  });

  it("withholds personal-looking dimension values: metrics rows, expanded rows, realtime URLs and referrers, segment filter values", () => {
    const email = "/account/jane.doe@example.com/orders";
    const token = "/reset/9f8e7d6c5b4a39281706f5e4d3c2b1a0";
    const metrics = sanitizeResponse(`/api/websites/${W}/metrics`, [{ x: email, y: 1 }, { x: token, y: 1 }, { x: "/pricing", y: 9 }], { query: { type: "path" } });
    expect(metrics).toEqual([{ x: "(withheld)", y: 1 }, { x: "(withheld)", y: 1 }, { x: "/pricing", y: 9 }]);
    const expanded = sanitizeResponse(`/api/websites/${W}/metrics/expanded`, [{ name: "/u/+33 6 12 34 56 78", pageviews: 2, visitors: 1 }, { name: "/", pageviews: 5, visitors: 4 }], { query: { type: "entry" } });
    expect(expanded).toEqual([{ name: "(withheld)", pageviews: 2, visitors: 1 }, { name: "/", pageviews: 5, visitors: 4 }]);
    const rt = sanitizeResponse(`/api/realtime/${W}`, { urls: { [email]: 1, [token]: 2, "/": 3 }, referrers: { "mail.example.com/?to=jane.doe@example.com": 1, "news.example.org": 2 } }) as { urls: object; referrers: object };
    expect(rt.urls).toEqual({ "(withheld)": 3, "/": 3 });
    expect(rt.referrers).toEqual({ "(withheld)": 1, "news.example.org": 2 });
    const seg = sanitizeSegment({ id: "s", name: "x", type: "segment", parameters: { filters: [{ name: "title", operator: "eq", value: "Invoice for jane.doe@example.com" }, { name: "path", operator: "eq", value: "/pricing" }] } });
    expect(seg?.parameters.filters.map((f) => f.value)).toEqual(["(withheld)", "/pricing"]);
    expect(JSON.stringify([metrics, expanded, rt, seg])).not.toMatch(/jane|9f8e7d|33 6 12/);
  });

  it("projects aggregate replies, even if a future API adds per-visitor fields", () => {
    const extra = { sessionId: "private", events: [{ email: "private@example.org" }] };
    for (const [sub, body] of Object.entries({
      "/stats": { visitors: 1, ...extra }, "/recorder": { enabled: false, ...extra },
      "/active": { visitors: 1, ...extra }, "/daterange": { startDate: null, ...extra },
      "/metrics": [{ x: "/", y: 1, ...extra }], "/metrics/expanded": [{ name: "/", visitors: 1, ...extra }],
      "/events/series": [{ x: "click", t: "2026-12-10", y: 1, ...extra }],
      "/pageviews": { pageviews: [{ x: "2026-12-10", y: 1, ...extra }], ...extra },
      "/event-data/values": [{ value: extra, total: 1 }],
      "/segments": { data: [{ name: "private@example.org", parameters: { sessionPropertyFilters: [{ propertyName: "private@example.org" }] } }] },
      "/unknown": extra,
    })) expect(JSON.stringify(sanitizeResponse(site(sub), body)), sub).not.toContain("private");
    const result = sanitizeResponse(`/api/realtime/${W}`, { totals: { ...extra, views: 1 }, series: { views: [{ x: "a", y: 2, ...extra }] }, urls: { "/": extra } });
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it("drops the bearer token /api/me echoes", () => {
    const s = sanitizeResponse("/api/me", { token: "SENTINEL-TOKEN", authKey: "k", shareToken: null, user: { id: "u", username: "agent", role: "view-only", isAdmin: false, createdAt: "x" }, authType: "api-key" });
    expect(s).toEqual({ user: { id: "u", username: "agent", role: "view-only", isAdmin: false }, authType: "api-key" });
    expect(JSON.stringify(s)).not.toContain("SENTINEL");
    expect(sanitizeResponse("/api/me", null)).toEqual({ user: {}, authType: null });
  });

  it("segments: definitions only, the owner id dropped, values withheld outside the fields it applies", () => {
    const s = sanitizeResponse(site("/segments"), {
      data: [{ id: "s1", name: "V", type: "segment", websiteId: W, userId: "owner", parameters: { match: "any", filters: [{ name: "referrer", operator: "eq", value: "video.example" }, { name: "distinctId", operator: "eq", value: "u-1" }] } }],
      count: 1, page: 1, pageSize: 100,
    });
    expect(s).toEqual({ data: [{ id: "s1", name: "V", type: "segment", parameters: { match: "any", filters: [{ name: "referrer", operator: "eq", value: "video.example" }, { name: "distinctId", operator: "eq", value: "(withheld)" }], sessionPropertyFilters: [] } }], count: 1, page: 1, pageSize: 100 });
    expect((sanitizeResponse(site("/segments"), { data: "x" }) as { data: unknown }).data).toBeNull();
  });

  it("keeps event-data property names and counts, never a value; websites without share ids; login without partial tokens", () => {
    expect(sanitizeResponse(site("/event-data/events"), [{ eventName: "e", propertyName: "p", dataType: 1, propertyValue: "secret@x", total: 2 }])).toEqual([{ eventName: "e", propertyName: "p", dataType: 1, total: 2 }]);
    expect(sanitizeResponse("/api/websites", { data: [{ id: "a", name: "n", shareId: "abc", replayConfig: {}, userId: "owner-id" }], count: 1 })).toEqual({ data: [{ id: "a", name: "n" }], count: 1 });
    expect(sanitizeResponse("/api/websites", { data: [null], count: 1 })).toEqual({ data: [null], count: 1 });
    expect(sanitizeResponse("/api/websites", { data: {} })).toEqual({ data: null, count: null });
    expect(sanitizeResponse("/api/auth/login", { requiresTwoFactor: true, partialToken: "pt" })).toEqual({ requiresTwoFactor: true });
    expect(sanitizeResponse("/api/auth/login", { token: "t", user: { username: "u", role: "view-only", id: "x" } })).toEqual({ token: "t", user: { username: "u", role: "view-only" } });
  });

  it("withholds values that look like an e-mail, a phone number or a token; keeps only value and total (grandTotal dropped)", () => {
    const out = sanitizeResponse(site("/event-data/values"), [
      { value: "M", total: 9, grandTotal: 20, sessionId: "s" },
      { value: "someone@example.com", total: 1 },
      { value: "+33 6 12 34 56 78", total: 1 },
      { value: "fp_9f2c1e0b7a6d5c4b3a2f1e0d", total: 1 },
      { value: "/pricing/annual", total: 3 },
      { value: "SKU-STRAP-18-BLK-ALG", total: 2 },
      null,
    ]);
    expect(out).toEqual([
      { value: "M", total: 9 },
      { value: "(withheld)", total: 1 },
      { value: "(withheld)", total: 1 },
      { value: "(withheld)", total: 1 },
      { value: "/pricing/annual", total: 3 },
      { value: "SKU-STRAP-18-BLK-ALG", total: 2 },
      { value: null, total: 0 },
    ]);
  });

  it("reduces identified-user ids to a count: the ids never leave the sanitizer", () => {
    const out = sanitizeResponse(site("/metrics"), [{ x: "user-1", y: 3 }, { x: "user-2", y: 1 }], { query: { type: "distinctId" } });
    expect(out).toEqual({ count: 2 });
    expect(sanitizeResponse(site("/metrics"), [{ x: "/a", y: 3 }], { query: { type: "path" } })).toEqual([{ x: "/a", y: 3 }]);
  });

  it("version probes: telemetry keeps only the version, config only its presence", () => {
    expect(sanitizeResponse("/api/scripts/telemetry", "(function(){var s='https://i.umami.is/a.png?v=3.4.1&t=1'})()")).toEqual({ version: "3.4.1" });
    expect(sanitizeResponse("/api/scripts/telemetry", "")).toEqual({ version: null });
    expect(sanitizeResponse("/api/config", { cloudMode: false, secret: "x" })).toEqual({ present: true });
    expect(telemetryVersion("?v=10.0.12")).toBe("10.0.12");
  });

  it("goals, funnels, session properties: aggregate fields only", () => {
    expect(sanitizeResponse(site("/goals/stats"), { num: 2, total: 9, extra: "x" })).toEqual({ num: 2, total: 9 });
    expect(sanitizeResponse(site("/funnels/stats"), [{ type: "path", value: "/a", visitors: 3, previous: 0, dropped: 0, dropoff: null, remaining: 1, sessionIds: ["s"] }])).toEqual([{ type: "path", value: "/a", visitors: 3, previous: 0, dropped: 0, dropoff: null, remaining: 1 }]);
    expect(sanitizeResponse(site("/session-data/properties"), [{ propertyName: "plan", total: 2, value: "x" }])).toEqual([{ propertyName: "plan", total: 2 }]);
    expect(sanitizeResponse(site("/stats"), { visitors: 1 })).toEqual({ visitors: 1 });
  });
});

describe("journeys", () => {
  it("keeps sequences followed by at least the minimum, withholds the rest and sums them (unless the sum is small too)", () => {
    const body = [
      { e1: "/", e2: "/pricing", e3: null, count: 12 },
      { items: ["/", "signup_click"], count: 5 },
      { e1: "/", e2: "/a?email=x@y.z", count: 7 },
      { e1: "/rare", count: 2 },
      { e1: "/rarer", count: 1 },
      "junk",
    ];
    expect(sanitizeJourneys(body)).toEqual({
      journeys: [{ items: ["/", "/pricing", null], count: 12 }, { items: ["/", "signup_click"], count: 5 }, { items: ["/", "(withheld)"], count: 7 }],
      withheld: { journeys: 2, visits: null }, // 3 visits in all: under the minimum, a small count itself
      minVisits: 5,
    });
    expect(sanitizeJourneys(body, 10).withheld).toEqual({ journeys: 4, visits: 15 });
    // the project may only raise the minimum
    expect((sanitizeResponse(site("/journeys"), body, { journeyMinVisits: 1 }) as { minVisits: number }).minVisits).toBe(5);
    expect((sanitizeResponse(site("/journeys"), body, { journeyMinVisits: 8 }) as { minVisits: number }).minVisits).toBe(8);
  });
});

describe("segments sanitizer", () => {
  it("keeps the definition, drops owner and website ids, withholds values of fields it never applies", () => {
    const s = sanitizeSegment({ id: "i", name: "n", type: "cohort", userId: "owner-uuid", websiteId: "w", parameters: {
      match: "all", dateRange: "30day", action: { type: "event", value: "signup_done" },
      filters: [{ name: "referrer", operator: "eq", value: "a.example" }, { name: "distinctId", operator: "eq", value: "user-42" }, { name: "city", operator: "eq", value: "Lyon" }],
      sessionPropertyFilters: [{ propertyName: "email", dataType: 1, operator: "eq", value: "x@y.z" }],
    } });
    expect(s).toEqual({
      id: "i", name: "n", type: "cohort",
      parameters: {
        match: "all", dateRange: "30day", action: { type: "event", value: "signup_done" },
        filters: [{ name: "referrer", operator: "eq", value: "a.example" }, { name: "distinctId", operator: "eq", value: "(withheld)" }, { name: "city", operator: "eq", value: "(withheld)" }],
        sessionPropertyFilters: [{ propertyName: "email", operator: "eq", value: "(withheld)" }],
      },
    });
    expect(JSON.stringify(s)).not.toMatch(/user-42|Lyon|x@y\.z|owner-uuid/);
    expect(sanitizeSegment(null)).toBeNull();
    expect(sanitizeSegment({ id: "x", parameters: { action: { type: "segment", value: "secret" } } })?.parameters.action).toEqual({ type: "segment", value: "(withheld)" });
  });
});

describe("the name families", () => {
  it("identifier-like: exact, embedded and suffixed names, normalised; short words stay exact", () => {
    for (const n of ["userId", "user_id", "User-ID", "userEmail", "billingPhone", "visitor_hash", "cart_token", "ip", "distinctId", "storeCustomerId", "crm_customer_id"]) expect(isIdentifierLike(n), n).toBe(true);
    for (const n of ["tooltip", "ship", "hotel", "guide", "size", "section", "source"]) expect(isIdentifierLike(n), n).toBe(false);
  });
  it("acquisition-like: utm prefix, click ids, embedded referrer/channel/campaign; bare source and medium are not", () => {
    for (const n of ["utm_source", "utmCampaign", "gclid", "fbclid", "li_fat_id", "referrerHost", "salesChannel", "campaign_name"]) expect(isAcquisitionLike(n), n).toBe(true);
    for (const n of ["source", "medium", "size", "section"]) expect(isAcquisitionLike(n), n).toBe(false);
  });
});

describe("the rule table", () => {
  it("is ported in BC's checkRequest order (the strict rules)", () => {
    expect(RULES.map((r) => r.id)).toEqual([
      "plain-path", "refused-surface", "endpoint-allowlist", "website-binding", "scalar-params", "personal-filter", "acquisition-on-events", "event-values-one-event",
      "event-values-name-families", "event-values-project-allowlist", "event-data-no-event", "param-allowlist", "suffix-repeat", "match-enum", "segments-type",
      "type-scope", "goal-shape", "funnel-shape", "funnel-filter-properties", "journey-shape", "metric-type", "distinct-id-count-only", "count-identified-scope",
      "attribution-shape",
    ]);
    expect(RULES.filter((r) => !r.profiles.includes("strict")).map((r) => r.id)).toEqual(["attribution-shape"]);
    expect(STRICT.unlocked).toEqual([]);
    expect(Object.isFrozen(STRICT) && Object.isFrozen(STRICT.endpoints) && Object.isFrozen(STRICT.metricTypes)).toBe(true);
  });
});

it("recognises nested identity and marketing keys without hiding product attributes", () => {
  for (const n of ["auth.user_id", "billing:order_id", "accountId", "profile.sessionId", "login.userId"]) expect(isIdentifierLike(n), n).toBe(true);
  for (const n of ["first_utm_source", "lastUtmMedium", "tracking.gclid", "ad:fbclid"]) expect(isAcquisitionLike(n), n).toBe(true);
  for (const n of ["product_id", "iphone_model", "headphoneColor", "microphone", "size"]) expect(isIdentifierLike(n), n).toBe(false);
  for (const n of ["phone", "homePhone", "iphoneUserEmail", "api_phone", "iphone_phone", "contact_phone"]) expect(isIdentifierLike(n), n).toBe(true);
});
