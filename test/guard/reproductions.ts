/**
 * Reproductions of every guard rule: requests that each rule must refuse (and a few that must pass). The mutation
 * test (mutation.test.ts) removes one rule at a time and proves at least one of its reproductions then gets
 * through, so no rule and no test passes vacuously. Add a reproduction with every guard change.
 */
import type { ProfileName } from "../../src/privacy/profiles.js";

export const W = "11111111-2222-4333-8444-555555555555";
export const OTHER = "99999999-8888-4777-8666-555555555555";
export const VALUE_PROPERTIES = Object.freeze(["size", "section", "source"]);
const range = { startAt: 1, endAt: 2 };
const site = (sub: string) => `/api/websites/${W}${sub}`;

export interface Reproduction {
  ruleId: string;
  profile: ProfileName;
  request: {
    method: string;
    path: string;
    query?: Record<string, unknown>;
    ctx?: { countIdentified?: boolean; valueProperties?: readonly string[] };
  };
  expect: "refused" | "allowed";
  note?: string;
}

const r = (ruleId: string, method: string, path: string, query: Record<string, unknown> = {}, ctx?: Reproduction["request"]["ctx"], note?: string): Reproduction => ({
  ruleId, profile: "strict", request: { method, path, query, ...(ctx ? { ctx } : {}) }, expect: "refused", ...(note ? { note } : {}),
});
const ok = (method: string, path: string, query: Record<string, unknown> = {}, ctx?: Reproduction["request"]["ctx"]): Reproduction => ({
  ruleId: "(none)", profile: "strict", request: { method, path, query, ...(ctx ? { ctx } : {}) }, expect: "allowed",
});

const steps = (...s: unknown[]) => JSON.stringify(s);

/** Under the attribution profile. */
const ra = (ruleId: string, path: string, query: Record<string, unknown> = {}, note?: string): Reproduction => ({
  ruleId, profile: "attribution", request: { method: "GET", path, query }, expect: "refused", ...(note ? { note } : {}),
});
const oka = (path: string, query: Record<string, unknown> = {}): Reproduction => ({
  ruleId: "(none)", profile: "attribution", request: { method: "GET", path, query }, expect: "allowed",
});
const att = (q: Record<string, unknown> = {}) => ({ ...range, model: "last-click", type: "event", step: "signup_done", ...q });

export const REPRODUCTIONS: readonly Reproduction[] = Object.freeze([
  r("plain-path", "GET", `${site("/stats")}?x=1`, range, undefined, "a query string inside the path"),
  r("plain-path", "GET", `${site("/%2e%2e/stats")}`, range),
  r("plain-path", "GET", `/api//websites/${W}/stats`, range),
  r("refused-surface", "GET", site("/sessions"), range),
  r("refused-surface", "GET", site("/event-data/fields"), range),
  r("refused-surface", "GET", site("/export"), range),
  r("endpoint-allowlist", "GET", "/api/users"),
  r("endpoint-allowlist", "POST", site(""), {}, undefined, "a write"),
  r("endpoint-allowlist", "GET", site("/STATS"), range),
  r("website-binding", "GET", `/api/websites/${OTHER}/stats`, range),
  r("website-binding", "GET", `/api/realtime/${OTHER}`, {}),
  r("scalar-params", "GET", site("/stats"), { ...range, hostname: ["a.example", "b.example"] }),
  r("personal-filter", "GET", site("/stats"), { ...range, path: "eq./people/jane%40example.org" }),
  r("personal-filter", "GET", site("/metrics"), { ...range, type: "path", utmSource1: "eq.abc,jane@example.org" }),
  r("personal-filter", "GET", site("/goals/stats"), { ...range, type: "path", value: "/people/123456789012" }),
  r("personal-filter", "GET", site("/journeys"), { ...range, steps: 2, startStep: "/users/123456789012/*" }),
  r("personal-filter", "GET", site("/funnels/stats"), { ...range, steps: steps({ type: "path", value: "/customer/123456789012" }, { type: "event", value: "paid" }), window: 60 }),
  ra("personal-filter", site("/attribution"), att({ type: "path", step: "/people/jane@example.org" })),
  ok("GET", site("/stats"), { ...range, path: "eq./products/4006381333931" }),
  r("scalar-params", "GET", site("/stats"), { ...range, path: { $ne: 1 } }),
  r("acquisition-on-events", "GET", site("/metrics"), { ...range, type: "event", referrer: "search.example" }),
  r("acquisition-on-events", "GET", site("/metrics/expanded"), { ...range, type: "event", utmSource1: "eq.newsletter" }),
  r("acquisition-on-events", "GET", site("/event-data/events"), { ...range, utmSource: "newsletter" }),
  r("acquisition-on-events", "GET", `/api/realtime/${W}`, { referrer: "search.example" }),
  r("event-values-one-event", "GET", site("/event-data/values"), { ...range, propertyName: "size" }),
  r("event-values-one-event", "GET", site("/event-data/values"), { ...range, eventName: "a,b", propertyName: "size" }),
  r("event-values-name-families", "GET", site("/event-data/values"), { ...range, eventName: "plan_select", propertyName: "email" }, { valueProperties: [...VALUE_PROPERTIES, "email"] }, "even when a project allow-lists it"),
  ...["order:user_id", "lastUtmMedium", "tracking.gclid"].map((propertyName) => r("event-values-name-families", "GET", site("/event-data/values"), { ...range, eventName: "signup", propertyName }, { valueProperties: [propertyName] })),
  r("event-values-name-families", "GET", site("/event-data/values"), { ...range, eventName: "plan_select", propertyName: "utm_source" }, { valueProperties: [...VALUE_PROPERTIES, "utm_source"] }),
  r("event-values-project-allowlist", "GET", site("/event-data/values"), { ...range, eventName: "plan_select", propertyName: "price" }),
  r("event-data-no-event", "GET", site("/event-data/events"), { ...range, event: "signup_click" }),
  r("param-allowlist", "GET", site("/stats"), { ...range, city: "Lyon" }),
  r("param-allowlist", "GET", site("/stats"), { ...range, segment: "abc" }),
  r("param-allowlist", "GET", site("/metrics"), { ...range, type: "path", event: "x" }),
  r("suffix-repeat", "GET", site("/stats"), { ...range, city2: "eq.Lyon" }),
  r("suffix-repeat", "GET", site("/stats"), { ...range, referrer100: "eq.a.example" }),
  r("suffix-repeat", "GET", site("/stats"), { ...range, startAt1: 5 }),
  r("match-enum", "GET", site("/stats"), { ...range, match: "some" }),
  r("segments-type", "GET", site("/segments"), { type: "path" }),
  r("segments-type", "GET", site("/segments"), {}),
  r("type-scope", "GET", site("/stats"), { ...range, type: "path" }),
  r("personal-filter", "GET", site("/goals/stats"), { ...range, type: "event", value: "jane.doe@example.com" }),
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "url", value: "/a" }),
  r("funnel-shape", "GET", site("/funnels/stats"), { ...range, steps: steps({ type: "path", value: "/a" }), window: 60 }),
  // A `*` is a whole last segment only: inside a segment it reconstructs withheld values one character at a time (GLOBAL-A B1).
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "path", value: "/account/jane.doe@example.c*" }, undefined, "a prefix of a withheld e-mail"),
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "path", value: "/account/jane.doe*example.com/orders" }),
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "path", value: "/account/*@example.com/orders" }),
  // A `*` that is the whole first or last segment is not an oracle: every literal segment must match a whole segment.
  ok("GET", site("/goals/stats"), { ...range, type: "path", value: "*/thanks" }),
  ok("GET", site("/goals/stats"), { ...range, type: "path", value: "*/products/teapot" }),
  ok("GET", site("/goals/stats"), { ...range, type: "path", value: "*/pricing/*" }),
  // A middle `*` is refused on every version: Umami 3.4 matches it literally (a silent zero).
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "path", value: "/fr/*/pricing" }, undefined, "a middle * (3.4 answers 0)"),
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "path", value: "*/fr/*/pricing/*" }),
  ok("GET", site("/goals/stats"), { ...range, type: "path", value: "*/blog/*" }),
  ok("GET", site("/funnels/stats"), { ...range, steps: steps({ type: "path", value: "*/pricing" }, { type: "path", value: "/thanks/*" }), window: 60 }),
  ok("GET", site("/journeys"), { ...range, steps: 3, startStep: "/blog/*" }),
  r("journey-shape", "GET", site("/journeys"), { ...range, steps: 3, startStep: "/fr/*/pricing" }),
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "path", value: "/acc*" }, undefined, "a * inside a segment"),
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "path", value: "/a*b/c" }),
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "path", value: "*doe/orders" }),
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "path", value: "**/orders" }),
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "path", value: "/fr/*x/pricing" }),
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "path", value: "pricing/*" }, undefined, "neither / nor a whole-segment * first"),
  // Umami 3.4 turns a leading or trailing * into LIKE without escaping, so _ and % in the literal part are wildcards too.
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "path", value: "/account/jane.doe_example.com/*" }, undefined, "_ matches any one character on Umami 3.4"),
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "path", value: "*/account/%61b" }, undefined, "% matches anything on Umami 3.4"),
  r("personal-filter", "GET", site("/goals/stats"), { ...range, type: "path", value: "/account/*/jane.doe@example.com" }, undefined, "every literal segment is checked"),
  r("funnel-shape", "GET", site("/funnels/stats"), { ...range, steps: steps({ type: "path", value: "*/pricing" }, { type: "path", value: "/fr/*x/thanks" }), window: 60 }),
  r("journey-shape", "GET", site("/journeys"), { ...range, steps: 3, startStep: "/fr/*x/pricing" }),
  ra("attribution-shape", site("/attribution"), att({ type: "path", step: "/a*b/thanks" })),
  oka(site("/attribution"), att({ type: "path", step: "*/thanks" })),
  ra("attribution-shape", site("/attribution"), att({ type: "path", step: "/fr/*/thanks" })),
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "path", value: "/account/%2A" }, undefined, "an encoded *"),
  ok("GET", site("/goals/stats"), { ...range, type: "path", value: "/blog/*" }),
  ok("GET", site("/goals/stats"), { ...range, type: "path", value: "/*" }),
  r("personal-filter", "GET", site("/goals/stats"), { ...range, type: "path", value: "/account/jane.doe@example.com/*" }, undefined, "the literal part is checked"),
  r("funnel-shape", "GET", site("/funnels/stats"), { ...range, steps: steps({ type: "path", value: "/account/jane.doe@example.c*" }, { type: "path", value: "/account/*" }), window: 60 }),
  r("journey-shape", "GET", site("/journeys"), { ...range, steps: 3, startStep: "/account/jane.doe*" }),
  ra("attribution-shape", site("/attribution"), att({ type: "path", step: "/account/jane.doe@example.c*" })),
  r("funnel-shape", "GET", site("/funnels/stats"), { ...range, steps: steps({ type: "path", value: "/a" }, { type: "path", value: "https://x.example/" }), window: 60 }),
  r("funnel-shape", "GET", site("/funnels/stats"), { ...range, steps: steps({ type: "path", value: "/a" }, { type: "path", value: "/b" }), window: 0 }),
  r("funnel-filter-properties", "GET", site("/funnels/stats"), { ...range, steps: steps({ type: "path", value: "/a" }, { type: "event", value: "plan_select", filters: [{ property: "email", operator: "eq", value: "x" }] }), window: 60 }, { valueProperties: [...VALUE_PROPERTIES, "email"] }),
  r("funnel-filter-properties", "GET", site("/funnels/stats"), { ...range, steps: steps({ type: "path", value: "/a" }, { type: "event", value: "plan_select", filters: [{ property: "size", operator: "eq", value: "someone@example.org" }] }), window: 60 }),
  r("journey-shape", "GET", site("/journeys"), { ...range, steps: 9 }),
  r("journey-shape", "GET", site("/journeys"), { ...range, steps: 3, startStep: "https://x.example" }),
  r("metric-type", "GET", site("/metrics"), { ...range, type: "city" }),
  r("metric-type", "GET", site("/metrics"), range),
  r("distinct-id-count-only", "GET", site("/metrics"), { ...range, type: "distinctId" }),
  r("distinct-id-count-only", "GET", site("/metrics/expanded"), { ...range, type: "distinctId" }, { countIdentified: true }),
  r("count-identified-scope", "GET", site("/metrics"), { ...range, type: "path" }, { countIdentified: true }),

  ok("GET", "/api/heartbeat"),
  ok("POST", "/api/auth/login"),
  ok("GET", site("/stats"), { ...range, hostname: "www.example.com", referrer: "eq.a.example", referrer1: "eq.b.example" }),
  ok("GET", site("/metrics"), { ...range, type: "event", path: "/pricing" }),
  ok("GET", site("/event-data/values"), { ...range, eventName: "plan_select", propertyName: "size" }),
  ok("GET", site("/metrics"), { ...range, type: "distinctId", limit: 10000 }, { countIdentified: true }),
  ok("GET", site("/funnels/stats"), { ...range, steps: steps({ type: "path", value: "/a" }, { type: "event", value: "plan_select", filters: [{ property: "size", operator: "eq", value: "M" }] }), window: 60 }),
  // attribution profile: what it unlocks, and what stays refused
  oka(site("/attribution"), att()),
  oka(site("/attribution"), att({ model: "first-click", type: "path", step: "/thank-you", hostname: "www.example.com" })),
  oka(site("/metrics"), { ...range, type: "event", utmSource: "newsletter", hostname: "www.example.com" }),
  oka(site("/events/series"), { ...range, unit: "day", timezone: "UTC", referrer: "eq.search.example", utmCampaign1: "eq.x", match: "all" }),
  oka(site("/goals/stats"), { ...range, type: "event", value: "signup_done", utmMedium: "eq.email" }),
  oka(site("/funnels/stats"), { ...range, steps: steps({ type: "path", value: "/" }, { type: "event", value: "signup_done" }), window: 60, utmSource: "eq.nl" }),
  oka(site("/journeys"), { ...range, steps: 4, referrer: "eq.search.example" }),
  ra("attribution-shape", site("/attribution"), att({ model: "linear" })),
  ra("attribution-shape", site("/attribution"), att({ type: "revenue" })),
  ra("attribution-shape", site("/attribution"), att({ step: "https://evil.example/x" })),
  ra("attribution-shape", site("/attribution"), att({ type: "path", step: "signup_done" })),
  ra("param-allowlist", site("/attribution"), att({ currency: "EUR" }), "revenue attribution is never asked"),
  ra("acquisition-on-events", site("/attribution"), att({ utmSource: "eq.nl" }), "the report is not filtered by acquisition"),
  ra("refused-surface", site("/reports/attribution"), range),
  ra("refused-surface", site("/sessions"), range),
  ra("acquisition-on-events", site("/event-data/events"), { ...range, utmSource: "eq.nl" }),
  ra("acquisition-on-events", `/api/realtime/${W}`, { referrer: "eq.search.example" }),
  ra("acquisition-on-events", site("/session-data/properties"), { ...range, utmCampaign: "eq.x" }),
  ra("acquisition-on-events", site("/metrics"), { ...range, type: "event", utmContent: "eq.x" }, "only referrer and the UTM source, medium and campaign"),
  ra("acquisition-on-events", site("/metrics"), { ...range, type: "event", channel: "eq.paid" }),
  ra("acquisition-on-events", site("/goals/stats"), { ...range, type: "event", value: "signup_done", utmTerm: "eq.x" }),
  ra("param-allowlist", site("/events/series"), { ...range, unit: "day", timezone: "UTC", event: "signup_done" }),
  ra("website-binding", `/api/websites/${OTHER}/attribution`, att()),
  r("refused-surface", "GET", site("/attribution"), att(), undefined, "strict: the attribution report is refused"),
]);
