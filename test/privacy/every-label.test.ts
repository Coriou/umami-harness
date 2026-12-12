/**
 * The single personal-value rule on EVERY output path that prints a label. Every allow-listed endpoint is classified
 * here: either its answer carries labels a visitor (or a site's event or property naming) can fill, and the lab's
 * answer is POISONED with personal values in every such field, or it carries none, with the reason. Then every
 * golden CLI case (strict and attribution projects, plus doctor) runs on the poisoned answers, as text and as --json,
 * and no personal value may reach stdout or stderr. A new endpoint, a new field printed, or a sanitizer branch
 * forgotten (`events --by day` once printed event names raw) fails here.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/run.js";
import { ATTRIBUTION_ENDPOINT, STRICT_ENDPOINTS } from "../../src/privacy/profiles.js";
import { response } from "../helpers.js";
import { labFetch, loadLab } from "../lab.js";

const HERE = join(import.meta.dirname, "..");
const KEY = `umami_SENTINEL${"0123456789abcdefghijklmn"}`;

/** Personal values every rule withholds (an e-mail address or a phone number, plain or percent-encoded). */
const NAME_MARKERS = [
  "zqleak.a@example.com",
  "signup zqleakb%40example%2Ecom",
  "zqleakc%2540example.com",
  "call +33 6 99 88 77 61",
  "/call/%2B33699887762",
];
/** Values only the value rule withholds (opaque ids): never offered to a field the site names. */
const VALUE_MARKERS = [...NAME_MARKERS, "/u/9f8e7d6c-5b4a-4928-a706-f5e4d3c2b1a0", "/orders/clx9k2m4p0001qz8r7t6y5w3v"];
/** What must never appear in any output. */
const NEEDLES = ["zqleak", "99 88 77", "699887762", "9f8e7d6c", "clx9k2m4p0001qz8r7t6y5w3v"];

type Body = unknown;
type Poison = (body: Body, q: URLSearchParams) => Body;

const list = (b: Body): Record<string, unknown>[] => (Array.isArray(b) ? (b as Record<string, unknown>[]) : []);
const top = (rows: Record<string, unknown>[], k: string): number => Math.max(1, ...rows.map((r) => Number(r[k]) || 0)) + 1;
/** Event names and hostnames are the site's: only the markers the name rule must catch. */
const markersFor = (type: string | null): string[] => (type === "event" || type === "hostname" ? NAME_MARKERS : VALUE_MARKERS);

/** Per allow-listed endpoint: how its labels are poisoned. */
const POISON: Record<string, Poison> = {
  "/api/websites/:id/metrics": (b, q) => {
    const rows = list(b);
    return [...markersFor(q.get("type")).map((x) => ({ x, y: top(rows, "y") })), ...rows];
  },
  "/api/websites/:id/metrics/expanded": (b) => {
    const rows = list(b);
    const n = top(rows, "visitors");
    return [...VALUE_MARKERS.map((name) => ({ name, pageviews: n, visitors: n, visits: n, bounces: 0, totaltime: 0 })), ...rows];
  },
  "/api/websites/:id/events/series": (b) => {
    const rows = list(b);
    const t = rows[0]?.t;
    return t === undefined ? rows : [...NAME_MARKERS.map((x) => ({ x, t, y: 3 })), ...rows];
  },
  "/api/websites/:id/event-data/events": (b) => {
    const rows = list(b);
    const events = [...new Set(rows.map((r) => String(r.eventName)))];
    return [
      ...events.flatMap((eventName) => NAME_MARKERS.map((propertyName) => ({ eventName, propertyName, dataType: 1, total: 3 }))),
      ...NAME_MARKERS.map((eventName) => ({ eventName, propertyName: "email", dataType: 1, total: 3 })),
      ...rows,
    ];
  },
  "/api/websites/:id/event-data/values": (b) => [...VALUE_MARKERS.map((value) => ({ value, total: 3, grandTotal: 30 })), ...list(b)],
  "/api/websites/:id/session-data/properties": (b) => [...NAME_MARKERS.map((propertyName) => ({ propertyName, dataType: 1, total: 2 })), ...list(b)],
  "/api/realtime/:id": (b) => {
    const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
    const keys = (x: unknown) => ({ ...Object.fromEntries(VALUE_MARKERS.map((m, i) => [m, 9 - i])), ...(x && typeof x === "object" ? x : {}) });
    return { ...o, urls: keys(o.urls), referrers: keys(o.referrers), countries: keys(o.countries) };
  },
  "/api/websites/:id/journeys": (b) => {
    const rows = list(b);
    const eKeys = rows[0] && !("items" in rows[0]);
    const row = (a: string, c: string) => (eKeys ? { e1: a, e2: c, e3: null, count: 50 } : { items: [a, c, null], count: 50 });
    return [...VALUE_MARKERS.map((m, i) => row(m, NAME_MARKERS[i % NAME_MARKERS.length] as string)), ...rows];
  },
  "/api/websites/:id/segments": (b, q) => {
    const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
    if (q.has("search")) return o;
    const data = list(o.data);
    const leak = (type: string, i: number) => ({
      id: `aaaaaaaa-bbbb-4ccc-8ddd-00000000000${i}`, type, name: `Leak ${type}`,
      parameters: type === "cohort" ? { action: { type: "event", value: NAME_MARKERS[0] } } : { filters: [{ name: "path", operator: "eq", value: VALUE_MARKERS[i] }, { name: "event", operator: "eq", value: NAME_MARKERS[i] }, { name: "hostname", operator: "eq", value: NAME_MARKERS[i] }] },
    });
    return { ...o, data: [...data, leak(q.get("type") ?? "segment", 1)], count: data.length + 1 };
  },
  "/api/websites/:id/attribution": (b) => {
    const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
    const out: Record<string, unknown> = { ...o };
    for (const d of ["referrer", "paidAds", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) out[d] = [...VALUE_MARKERS.map((name) => ({ name, value: 40 })), ...list(o[d])];
    return out;
  },
  // The step labels printed are the request's own (refused before sending when personal): the answer's are ignored.
  "/api/websites/:id/funnels/stats": (b) => list(b).map((r, i) => ({ ...r, value: VALUE_MARKERS[i % VALUE_MARKERS.length] })),
};

/** Endpoints whose answer carries no label a visitor or the site's naming can fill. */
const NO_LABELS: Record<string, string> = {
  "/api/heartbeat": "{ ok }",
  "/api/auth/login": "a token, never printed",
  "/api/config": "reduced to { present }",
  "/api/scripts/telemetry": "reduced to a version",
  "/api/me": "the harness's own account (operator-chosen)",
  "/api/websites": "website names and domains, set by the operator in Umami",
  "/api/websites/:id/stats": "numbers",
  "/api/websites/:id/pageviews": "day buckets and numbers",
  "/api/websites/:id/goals/stats": "numbers",
  "/api/websites/:id/active": "a number",
  "/api/websites/:id/daterange": "two dates",
  "/api/websites/:id/recorder": "settings",
};

const poisoned = new Map<string, number>();
const route = (pathname: string): string =>
  pathname.replace(/^\/api\/realtime\/[^/]+$/, "/api/realtime/:id").replace(/^\/api\/websites\/[0-9a-f-]{36}/, "/api/websites/:id");

async function run(argv: string[], cwd: string, version: string) {
  const lab = loadLab(version);
  const inner = labFetch(lab).fetch;
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const key = route(u.pathname);
    let res: Response;
    try {
      res = await inner(url, init);
    } catch {
      res = response(200, []); // a request the lab never recorded (a poisoned value sent back as a filter)
    }
    const poison = POISON[key];
    if (!poison || res.status !== 200) return res;
    const text = await res.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return response(res.status, text);
    }
    const out = poison(body, u.searchParams);
    if (JSON.stringify(out) !== JSON.stringify(body)) poisoned.set(key, (poisoned.get(key) ?? 0) + 1);
    return response(200, out);
  }) as typeof fetch;
  const out: string[] = [];
  const err: string[] = [];
  await runCli(argv, { env: { UMAMI_API_KEY: KEY }, cwd, fetch: fetchImpl, now: () => lab.now, sleep: async () => {}, stdout: (s) => void out.push(s), stderr: (s) => void err.push(s) });
  return `${out.join("\n")}\n${err.join("\n")}`;
}

const cases = (file: string) => (JSON.parse(readFileSync(join(HERE, "golden", file), "utf8")) as { name: string; argv: string[] }[]).map((c) => c.argv);
const STRICT_CASES = [...cases("cases.json"), ["doctor"]];
const ATTRIBUTION_CASES = cases("cases-attribution.json");
const PROJECT = join(HERE, "fixtures", "project");
const PROJECT_ATTRIBUTION = join(HERE, "fixtures", "project-attribution");

describe("every allow-listed endpoint is classified", () => {
  it("as label-bearing (poisoned below) or label-free (with a reason), and nothing else", () => {
    const all = [...STRICT_ENDPOINTS, ATTRIBUTION_ENDPOINT].map((e) => e.path).sort();
    expect([...Object.keys(POISON), ...Object.keys(NO_LABELS)].sort()).toEqual(all);
  });
});

describe.each(["3.4.1", "3.5.1"])("no personal value reaches any output, lab %s", (version) => {
  it.each(STRICT_CASES.map((a) => [a.join(" "), a] as const))("%s", async (_, argv) => {
    for (const a of [argv, [...argv, "--json"]]) {
      const out = await run(a, PROJECT, version);
      for (const n of NEEDLES) expect(out, `${a.join(" ")}: ${n}`).not.toContain(n);
    }
  });
  it.each(ATTRIBUTION_CASES.map((a) => [a.join(" "), a] as const))("attribution project: %s", async (_, argv) => {
    for (const a of [argv, [...argv, "--json"]]) {
      const out = await run(a, PROJECT_ATTRIBUTION, version);
      for (const n of NEEDLES) expect(out, `${a.join(" ")}: ${n}`).not.toContain(n);
    }
  });
});

afterAll(() => {
  // Every label-bearing endpoint was actually poisoned by some case: the cases cover every printing path.
  expect([...poisoned.keys()].sort()).toEqual(Object.keys(POISON).sort());
});
