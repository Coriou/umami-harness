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
  r("scalar-params", "GET", site("/stats"), { ...range, path: { $ne: 1 } }),
  r("acquisition-on-events", "GET", site("/metrics"), { ...range, type: "event", referrer: "search.example" }),
  r("acquisition-on-events", "GET", site("/metrics/expanded"), { ...range, type: "event", utmSource1: "eq.newsletter" }),
  r("acquisition-on-events", "GET", site("/event-data/events"), { ...range, utmSource: "newsletter" }),
  r("acquisition-on-events", "GET", `/api/realtime/${W}`, { referrer: "search.example" }),
  r("event-values-one-event", "GET", site("/event-data/values"), { ...range, propertyName: "size" }),
  r("event-values-one-event", "GET", site("/event-data/values"), { ...range, eventName: "a b", propertyName: "size" }),
  r("event-values-name-families", "GET", site("/event-data/values"), { ...range, eventName: "plan_select", propertyName: "email" }, { valueProperties: [...VALUE_PROPERTIES, "email"] }, "even when a project allow-lists it"),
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
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "event", value: "a b" }),
  r("goal-shape", "GET", site("/goals/stats"), { ...range, type: "url", value: "/a" }),
  r("funnel-shape", "GET", site("/funnels/stats"), { ...range, steps: steps({ type: "path", value: "/a" }), window: 60 }),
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
]);
