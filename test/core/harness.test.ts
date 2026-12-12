import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { caveatsFor, connect, type Harness } from "../../src/core/harness.js";
import { routed } from "../helpers.js";
import { renderEventSeries } from "../../src/report/render.js";
import { loadConfig } from "../../src/config/load.js";
import type { LoadedConfig } from "../../src/config/types.js";
import { labFetch, loadLab } from "../lab.js";

const PROJECT = join(import.meta.dirname, "..", "fixtures", "project");
const KEY = `umami_SENTINEL${"0123456789abcdefghijklmn"}`;
const lab = loadLab("3.4.1");
const loaded = loadConfig({ cwd: PROJECT, env: {} });
const snapshot = (raw: unknown): LoadedConfig => {
  const cwd = mkdtempSync(join(tmpdir(), "uh-policy-"));
  try {
    writeFileSync(join(cwd, "umami-harness.config.json"), JSON.stringify(raw));
    return loadConfig({ cwd, env: {} });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
};
const withWebsite = (patch: Record<string, unknown>): LoadedConfig => {
  const raw = JSON.parse(readFileSync(join(PROJECT, "umami-harness.config.json"), "utf8")) as { websites: { shop: Record<string, unknown> } };
  Object.assign(raw.websites.shop, patch);
  return snapshot(raw);
};
const h = (config: LoadedConfig = loaded, website?: string) =>
  connect({ config, env: { UMAMI_API_KEY: KEY }, fetch: labFetch(lab).fetch, now: () => lab.now, sleep: async () => {}, ...(website ? { website } : {}) });

describe("connect()", () => {
  it("exposes the website, profile, credential kind and instance; never the key", () => {
    const x = h();
    expect(x.website).toEqual({ key: "shop", id: "11111111-2222-4333-8444-555555555555", hostnames: ["www.example.com"], timezone: "Europe/Paris" });
    expect(x.profile).toBe("strict");
    expect(x.credentialKind).toBe("api_key");
    expect(x.instance).toEqual({ flavor: "self-hosted", baseUrl: "https://lab.invalid" });
    expect(x.privacyFlag()).toEqual({ profile: "strict", widened: false, affected: false, unlocked: [], config: loaded.display });
    expect(JSON.stringify(x)).not.toContain("SENTINEL");
  });

  it("status flags plain http to another host (instance_cleartext), not https or loopback", async () => {
    const at = (url: string) => snapshot({ ...loaded.config, instance: { url } });
    const codes = async (url: string) => (await h(at(url)).status()).findings.map((f) => f.code);
    expect(await codes("http://umami.example.com")).toContain("instance_cleartext");
    expect(await codes("https://umami.example.com")).not.toContain("instance_cleartext");
    expect(await codes("http://127.0.0.1:3451")).not.toContain("instance_cleartext");
  });

  it("the library refuses a too-fine breakdown like the CLI does (privacy_guard), before any request", async () => {
    const x = h();
    await expect(x.sources({ by: "city" as never })).rejects.toMatchObject({ kind: "privacy_guard", code: "BREAKDOWN_REFUSED", exitCode: 5 });
    await expect(x.sources({ by: "planet" as never })).rejects.toMatchObject({ kind: "usage", code: "BAD_VALUE" });
  });

  it("a config passed in is validated again: a profile cannot be slipped in", () => {
    const raw = { ...loaded.config, privacy: { ...loaded.config.privacy, profile: "attribution" } };
    expect(() => connect({ config: { ...loaded, config: raw as never }, env: { UMAMI_API_KEY: KEY } })).toThrow(/acknowledge/i);
  });

  it("library calls read the lab like the CLI does (same requests, same answers)", async () => {
    const x = h();
    const t = await x.traffic({ period: { days: 28 } });
    expect(t.metrics.views.current).toBeGreaterThan(0);
    const f = await x.funnel();
    expect(f.name).toBe("Signup");
    const o = await x.orderedFunnel();
    expect(o.name).toBe("Signup");
    expect((await x.segments()).segments.length).toBeGreaterThan(0);
  });

  it("a daily series whose buckets are not days of the window (Umami substituted months) is a contract error, never shown as days", async () => {
    const key = "GET /api/websites/:id/pageviews?hostname=eq.www.example.com&timezone=Europe/Paris&unit=day [168h..0h]";
    const lf = labFetch(lab, { override: { [key]: { status: 200, body: { pageviews: [{ x: "2026-10-01 00:00:00", y: 98 }], sessions: [{ x: "2026-10-01 00:00:00", y: 40 }] } } } });
    const x = connect({ config: loaded, env: { UMAMI_API_KEY: KEY }, fetch: lf.fetch, now: () => lab.now, sleep: async () => {} });
    await expect(x.traffic({ period: { days: 7 }, byDay: true })).rejects.toMatchObject({ kind: "upstream", code: "UMAMI_CONTRACT" });
  });

  it("an event answer restricted by acquisition is refused before any request", async () => {
    const lf = labFetch(lab);
    const x = connect({ config: loaded, env: { UMAMI_API_KEY: KEY }, fetch: lf.fetch, now: () => lab.now });
    for (const p of [x.events({ filter: { referrer: "a.com" } }), x.eventSeries({ filter: { segment: "France" } }), x.funnel({ filter: { utmSource: "x" } }), x.orderedFunnel({ filter: { utmSource: "x" } }), x.goal({ goal: { type: "path", value: "/" }, filter: { referrer: "a.com" } }), x.journeys({ filter: { referrer: "a.com" } })]) {
      await expect(p).rejects.toMatchObject({ kind: "privacy_guard", code: "EVENTS_WITH_ACQUISITION" });
    }
    expect(lf.calls).toEqual([]);
  });

  it("funnels: none configured, the default one, an ordered-only or aggregate-only one", async () => {
    await expect(h(withWebsite({ funnels: {} })).funnel()).rejects.toMatchObject({ code: "UNKNOWN_FUNNEL", fix: expect.stringContaining("--ordered --steps") as unknown as string });
    const two = withWebsite({ funnels: { a: { label: "A", ordered: { steps: ["path:/", "path:/pricing"] } }, b: { label: "B", aggregate: { pages: ["/"], steps: ["x"] } } }, defaultFunnel: "a" });
    await expect(h(two).funnel()).rejects.toThrow(/the funnel "a" has no aggregate form/);
    await expect(h(two).funnel({ name: "a" })).rejects.toThrow(/no aggregate form/);
    await expect(h(two).orderedFunnel({ name: "b" })).rejects.toThrow(/no ordered form/);
  });

  it("no configured hostnames: every hostname counts", async () => {
    const stats = { pageviews: 1, visits: 1, visitors: 1, bounces: 1, totaltime: 0 };
    const lf = labFetch(lab, { override: { "GET /api/websites/:id/stats [672h..0h]": { status: 200, body: stats }, "GET /api/websites/:id/stats [1344h..672h]": { status: 200, body: stats } } });
    const x = connect({ config: withWebsite({ hostnames: [] }), env: { UMAMI_API_KEY: KEY }, fetch: lf.fetch, now: () => lab.now });
    expect((await x.traffic()).hostnames).toBe("all");
    expect(lf.calls.every((c) => !c.url.includes("hostname="))).toBe(true);
  });
});

describe("caveats", () => {
  it("a caveat applies when its date falls in the period (previous included) and the command is listed", () => {
    const w = { caveats: [{ at: "2026-11-20T00:00:00Z", commands: ["pages"], text: "renamed" }] };
    const p = (s: string, e: string) => ({ current: { startAt: 0, endAt: Date.parse(e) }, previous: { startAt: Date.parse(s) } });
    expect(caveatsFor(w, "pages", p("2026-11-01", "2026-12-01"))).toEqual([{ code: "caveat", message: "2026-11-20: renamed" }]);
    expect(caveatsFor(w, "traffic", p("2026-11-01", "2026-12-01"))).toEqual([]);
    expect(caveatsFor(w, "pages", p("2026-11-21", "2026-12-01"))).toEqual([]);
    expect(caveatsFor(w, "pages", null)).toEqual([]);
  });
});

describe("library privacy boundaries", () => {
  const wider = loadConfig({ cwd: PROJECT + "-attribution", env: {} });
  it("requires a real config file to opt in even with the acknowledgement", () => {
    expect(() => h({ ...loaded, config: wider.config })).toThrow(/config file/);
  });

  it("keeps pages restricted to page metrics even under attribution", async () => {
    await expect(h(wider).pages({ kind: "event" as never, filter: { referrer: "example.com" } })).rejects.toMatchObject({ code: "BAD_VALUE" });
  });

  it("changing the input filter after the request starts cannot turn off suppression", async () => {
    const filter: { referrer?: string } = { referrer: "example.org" };
    const x = connect({ config: wider, env: { UMAMI_API_KEY: KEY }, now: () => lab.now, fetch: async () => Response.json({ num: 2, total: 14 }) });
    const answer = x.goal({ filter, goal: { type: "event", value: "signup" } });
    delete filter.referrer;
    expect(await answer).toMatchObject({ privacy: { affected: true }, reached: { current: null }, rate: { current: null } });
  });

  it("refuses filter lists and negations on answers joined to acquisition: they difference suppressed counts (GLOBAL-A S1)", async () => {
    let calls = 0;
    const x = connect({ config: wider, env: { UMAMI_API_KEY: KEY }, now: () => lab.now, fetch: async () => (calls++, Response.json({ num: 6, total: 14 })) });
    const goal = { type: "event", value: "promo_click" } as const;
    for (const filter of [{ utmSource: "alpha,beta" }, { utmSource: ["alpha", "beta"] }, { referrer: "a.example,b.example" }]) {
      await expect(x.goal({ filter, goal })).rejects.toMatchObject({ kind: "privacy_guard", code: "FILTER_LIST_REFUSED" });
      await expect(x.events({ filter })).rejects.toMatchObject({ kind: "privacy_guard", code: "FILTER_LIST_REFUSED" });
    }
    expect(calls).toBe(0);
    const segments = (operator: string, value: string) => connect({
      config: wider, env: { UMAMI_API_KEY: KEY }, now: () => lab.now,
      fetch: async (u: string | URL | Request) => String(u).includes("/segments") && String(u).includes("type=segment")
        ? Response.json({ data: [{ id: "s1", name: "Not alpha", type: "segment", parameters: { filters: [{ name: "utmSource", operator, value }] } }], count: 1, page: 1, pageSize: 100 })
        : String(u).includes("/segments") ? Response.json({ data: [], count: 0, page: 1, pageSize: 100 }) : (calls++, Response.json({ num: 6, total: 14 })),
    });
    await expect(segments("neq", "alpha").goal({ filter: { segment: "Not alpha" }, goal })).rejects.toMatchObject({ code: "FILTER_LIST_REFUSED" });
    await expect(segments("dnc", "alpha").goal({ filter: { segment: "Not alpha" }, goal })).rejects.toMatchObject({ code: "FILTER_LIST_REFUSED" });
    expect(calls).toBe(0);
    await expect(segments("eq", "alpha").goal({ filter: { segment: "Not alpha" }, goal })).resolves.toMatchObject({ privacy: { affected: true } });
    // One value stays allowed, and lists stay allowed on traffic answers (never joined to events).
    await expect(x.goal({ filter: { utmSource: "alpha" }, goal })).resolves.toMatchObject({ privacy: { affected: true } });
  });

  it("withholds an event series' total when it would give back its one withheld week (FINAL-REVIEW SF-1)", async () => {
    const day = (ms: string | null): string => new Date(Number(ms)).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
    const x = connect({
      config: wider, env: { UMAMI_API_KEY: KEY }, now: () => lab.now,
      fetch: async (u: string | URL | Request) => {
        const q = new URL(String(u)).searchParams;
        return Response.json([{ x: "promo_click", t: `${day(q.get("startAt"))} 00:00:00`, y: 40 }, { x: "promo_click", t: `${day(q.get("endAt"))} 00:00:00`, y: 3 }]);
      },
    });
    const answer = await x.eventSeries({ unit: "week", period: { days: 14 }, filter: { referrer: "promo.example" } });
    const row = answer.events[0];
    expect(row?.counts.filter((c) => c === null)).toHaveLength(1);
    expect(row?.total).toBeNull();
  });

  it("withholds the sum of rare journeys below a raised attribution floor", async () => {
    const x = connect({ config: wider, env: { UMAMI_API_KEY: KEY }, now: () => lab.now, fetch: async () => Response.json([{ items: ["/"], count: 3 }, { items: ["/signup"], count: 3 }]) });
    const answer = await x.journeys({ filter: { referrer: "example.org" } });
    expect(answer.withheld.visits).toBeNull();
  });
});

it("the library refuses personal values without echoing or sending them", async () => {
  const lf = labFetch(lab);
  const x = connect({ config: loaded, env: { UMAMI_API_KEY: KEY }, fetch: lf.fetch, now: () => lab.now });
  const privatePath = "/user/test%40example.org";
  for (const call of [
    () => x.traffic({ filter: { utmSource: ["news", "test@example.org"] } }),
    () => x.traffic({ filter: { referrer: "test@example.org" } }),
    () => x.goal({ goal: { type: "path", value: privatePath } }),
    () => x.orderedFunnel({ steps: ["path:/", "path:" + privatePath] }),
    () => x.eventValues({ event: "test@example.org" }),
    () => x.events({ page: privatePath }),
    () => x.journeys({ startStep: "/user/123456789012/*" }),
  ]) {
    await expect(call()).rejects.toMatchObject({ kind: "privacy_guard", code: "PERSONAL_VALUE", message: expect.not.stringContaining("test@") });
  }
  expect(lf.calls).toEqual([]);
});

it("retries a full event listing before reporting never-fired events and refuses a still partial list", async () => {
  const full = Array.from({ length: 500 }, (_, i) => ({ x: "evt" + i, y: 5 }));
  const withMetrics = (retry: unknown[]) => connect({ config: loaded, env: { UMAMI_API_KEY: KEY }, now: () => lab.now, fetch: async (url) =>
    Response.json(new URL(String(url)).searchParams.get("limit") === "500" ? full : retry) });
  const result = await withMetrics([...full, { x: "signup_done", y: 1 }]).events();
  expect(result.neverFired.map((r) => r.name)).not.toContain("signup_done");
  await expect(withMetrics(Array(10_000).fill(full[0])).events()).rejects.toMatchObject({ code: "UMAMI_PARTIAL_LISTING" });
});

it("sums occurrences across event labels that were withheld", async () => {
  const x = connect({ config: loaded, env: { UMAMI_API_KEY: KEY }, now: () => lab.now, fetch: async () => Response.json([{ x: "a@example.org", y: 1 }, { x: "b@example.org", y: 3 }]) });
  expect((await x.events()).events).toMatchObject([{ name: "(withheld)", current: 4, previous: 4 }]);
});

it("reports 24 hours of production views while checking freshness over the configured period", async () => {
  const lf = labFetch(lab, { override: {
    "GET /api/websites/:id/stats?hostname=eq.www.example.com [6h..0h]": { status: 200, body: { pageviews: 0, visitors: 0, visits: 0, bounces: 0, totaltime: 0 } },
    "GET /api/websites/:id/stats?hostname=eq.www.example.com [24h..0h]": { status: 200, body: { pageviews: 6, visitors: 3, visits: 3, bounces: 0, totaltime: 0 } },
  } });
  const result = await connect({ config: withWebsite({ staleHours: 6 }), env: { UMAMI_API_KEY: KEY }, fetch: lf.fetch, now: () => lab.now }).status();
  expect(result.website.productionViewsLast24h).toBe(6);
  expect(result.findings.map((f) => f.code)).toContain("production_stale");
});

it("does not call a source new when it was outside the previous top 500", async () => {
  const full = Array.from({ length: 500 }, (_, i) => ({ x: "source" + i, y: 7 }));
  const withMetrics = (retry: unknown[]) => connect({ config: loaded, env: { UMAMI_API_KEY: KEY }, now: () => lab.now, fetch: async (url) => {
    const q = new URL(String(url)).searchParams;
    return Response.json(Number(q.get("endAt")) === lab.now ? [{ x: "returning", y: 12 }] : q.get("limit") === "500" ? full : retry);
  } });
  const result = await withMetrics([...full, { x: "returning", y: 3 }]).sources({ by: "utm-source" });
  expect(result.breakdowns[0]?.rows).toMatchObject([{ value: "returning", previous: 3, current: 12, pct: 300 }]);
  await expect(withMetrics(Array(10_000).fill(full[0])).sources({ by: "utm-source" })).rejects.toMatchObject({ code: "UMAMI_PARTIAL_LISTING" });
});

describe("page-scoped reads, calendar periods and week/month series (0.2.0)", () => {
  /** Answers every analytics read with an empty aggregate, recording the query each one sent. */
  const empty = () => routed((u) => {
    if (u.pathname.endsWith("/stats")) return { status: 200, body: { pageviews: 0, visitors: 0, visits: 0, bounces: 0, totaltime: 0 } };
    if (u.pathname.endsWith("/metrics")) return { status: 200, body: [] };
    if (u.pathname.endsWith("/events/series")) return { status: 200, body: [] };
    return null;
  });
  const conn = (f: ReturnType<typeof empty>) => connect({ config: loaded, env: { UMAMI_API_KEY: KEY }, fetch: f.fetch, now: () => lab.now, sleep: async () => {} });
  const queries = (f: ReturnType<typeof empty>) => f.calls.map((c) => Object.fromEntries(new URL(c.url).searchParams));

  it("--page adds one exact path filter, the parameter a saved path segment sends, and nothing else", async () => {
    const f = empty();
    const t = await conn(f).traffic({ page: "/pricing", period: { days: 7 } });
    expect(t.page).toBe("/pricing");
    expect(t.filter?.applied).toBe("path is /pricing");
    for (const q of queries(f)) {
      expect(q).toMatchObject({ hostname: "eq.www.example.com", path: "eq./pricing" });
      expect(Object.keys(q).sort()).toEqual(["endAt", "hostname", "path", "startAt"]);
    }
    const g = empty();
    const s = await conn(g).sources({ page: "/pricing", by: "channel", period: { days: 7 } });
    expect(s.filter?.notes.join(" ")).toContain("counts as direct");
    for (const q of queries(g)) expect(q).toMatchObject({ path: "eq./pricing", type: "channel" });
  });

  it("--page combines with a segment and direct filters (ANDed), never replacing a segment's own path filter", async () => {
    const f = empty();
    await conn(f).traffic({ page: "/pricing", filter: { referrer: "search.example" }, period: { days: 7 } });
    expect(queries(f)[0]).toMatchObject({ path: "eq./pricing", referrer: "eq.search.example" });
  });

  it("a personal-looking page is a privacy refusal and a pattern a usage error, both before any request", async () => {
    for (const read of [(x: Harness) => x.traffic({ page: "/account/jane.doe@example.com" }), (x: Harness) => x.sources({ page: "/u/0612345678" }), (x: Harness) => x.events({ page: "/account/jane.doe@example.com" })]) {
      const f = empty();
      await expect(read(conn(f))).rejects.toMatchObject({ kind: "privacy_guard", exitCode: 5 });
      expect(f.calls).toEqual([]);
    }
    for (const page of ["/blog/*", "/a,b", "pricing", "/p?x=1", "https://example.com/"]) {
      const f = empty();
      await expect(conn(f).traffic({ page })).rejects.toMatchObject({ kind: "usage", code: "BAD_VALUE" });
      await expect(conn(f).eventSeries({ page })).rejects.toMatchObject({ kind: "usage", code: "BAD_VALUE" });
      expect(f.calls).toEqual([]);
    }
  });

  it("by week or month: one /stats per bucket, buckets covering the period exactly", async () => {
    const f = empty();
    const t = await conn(f).traffic({ by: "week", period: { month: "last" } });
    expect(t.unit).toBe("week");
    const stats = f.calls.filter((c) => c.url.includes("/stats")).map((c) => new URL(c.url).searchParams);
    // current, previous, then one per week bucket of November 2026 (Paris): 26 Oct … 30 Nov.
    expect(stats.length).toBe(2 + 6);
    const buckets = stats.slice(2).map((q) => [Number(q.get("startAt")), Number(q.get("endAt"))] as const);
    expect(buckets[0]?.[0]).toBe(Number(stats[0]?.get("startAt")));
    expect(buckets.at(-1)?.[1]).toBe(Number(stats[0]?.get("endAt")));
    for (let i = 1; i < buckets.length; i++) expect(buckets[i]?.[0]).toBe((buckets[i - 1]?.[1] ?? 0) + 1);
    expect(t.series?.map((p) => [p.date, p.days, p.partial ?? false])).toEqual([
      ["2026-10-26", 1, true], ["2026-11-02", 7, false], ["2026-11-09", 7, false], ["2026-11-16", 7, false], ["2026-11-23", 7, false], ["2026-11-30", 1, true],
    ]);
    await expect(conn(empty()).traffic({ by: "year" as never })).rejects.toMatchObject({ code: "BAD_VALUE" });
    const e = await conn(empty()).eventSeries({ unit: "month", period: { days: 60 } });
    expect(e).toMatchObject({ unit: "month", buckets: ["2026-10-01", "2026-11-01", "2026-12-01"], partialBuckets: ["2026-10-01", "2026-12-01"] });
    // Like traffic's points, an event series marks the weeks the period covers only in part (FINAL-REVIEW SF-2).
    const w = await conn(empty()).eventSeries({ unit: "week", period: { month: "last" } });
    expect(w).toMatchObject({ buckets: ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"], partialBuckets: ["2026-10-26", "2026-11-30"] });
    expect(renderEventSeries({ ...w, events: [{ name: "a", total: 1, firstDay: null, lastDay: null, counts: [1, 0, 0, 0, 0, 0] }] })).toMatch(/2026-10-26 \(partial\)[\s\S]*\(partial\): the period covers only part of that week/);
  });

  it("refuses compare where an answer has no previous period, like the CLI (FINAL-REVIEW N4)", async () => {
    const f = empty();
    const period = { days: 7, compare: "year" as const };
    await expect(conn(f).eventSeries({ period })).rejects.toMatchObject({ kind: "usage", code: "OPTION_NOT_APPLICABLE" });
    await expect(conn(f).eventsByPage({ period })).rejects.toMatchObject({ kind: "usage", code: "OPTION_NOT_APPLICABLE" });
    await expect(conn(f).orderedFunnel({ period, steps: ["path:/", "path:/pricing"] })).rejects.toMatchObject({ kind: "usage", code: "OPTION_NOT_APPLICABLE" });
    expect(f.calls).toEqual([]);
  });

  it("compare year reaches every reader through the period; answers joined to acquisition keep it", async () => {
    const f = empty();
    const t = await conn(f).traffic({ period: { month: "2026-11", compare: "year" } });
    expect(t.period.compare).toBe("year");
    expect(t.period.previous).toEqual({ start: "2025-10-31T23:00:00.000Z", end: "2025-11-30T22:59:59.999Z" });
    expect(Number(queries(f)[1]?.startAt)).toBe(Date.parse("2025-10-31T23:00:00.000Z"));
    const g = empty();
    await conn(g).sources({ period: { week: "last", compare: "year" }, by: "channel" });
    expect(queries(g).map((q) => Number(q.startAt))).toContain(Date.parse("2025-11-30T23:00:00.000Z"));
  });
});
