import { describe, expect, it } from "vitest";
import {
  TRAFFIC_MEANING, buildBreakdown, buildEventProperties, buildFunnel, buildGoal, buildEventValues, buildEvents, buildPages, buildPrivacy, buildRealtime, buildStatus, buildTraffic, classifyUncatalogued,
  dailySeries, trafficMetrics, withHint, type StatusInput,
} from "../../src/report/build.js";
import { change, fmtDelta, fmtDuration, fmtPct, fmtPoints, hostsLabel, num, table } from "../../src/report/format.js";
import { renderEventProperties, renderEventValues, renderEvents, renderFunnel, renderPrivacy, renderRealtime, renderStatus, renderTraffic } from "../../src/report/render.js";

const period = { label: "last 28 day(s)", current: { start: "a", end: "b" }, previous: { start: "c", end: "d" } };
const RULES = { known: [{ name: "share_click", reason: "shared button" }], legacy: [{ prefix: "old_", reason: "retired" }, { name: "gone", reason: "renamed" }] };

describe("numbers and formatting", () => {
  it("changes: pct null when the previous value is 0; strings (Postgres bigints) are numbers", () => {
    expect(change(5, 0)).toEqual({ current: 5, previous: 0, delta: 5, pct: null });
    expect(change("12", "8")).toEqual({ current: 12, previous: 8, delta: 4, pct: 50 });
    expect(num("x")).toBe(0);
    expect(fmtPct(null, 0)).toBe("-");
    expect(fmtPct(null, 3)).toBe("new");
    expect(fmtPct(12.34, 1)).toBe("+12.3%");
    expect(fmtPct(-5, 1)).toBe("-5.0%");
    expect(fmtDelta(2)).toBe("+2");
    expect(fmtDelta(-0.5)).toBe("-0.50");
    expect(fmtPoints(-0.273)).toBe("-27.3 pt");
    expect(fmtDuration(30)).toBe("30 s");
    expect(fmtDuration(125)).toBe("2 min 05 s");
    expect(fmtDuration(119.9)).toBe("2 min 00 s");
    expect(table([])).toBe("");
    expect(table([["a", "bb"], ["ccc", "d"]])).toBe("a    bb\nccc  d");
    expect(hostsLabel("all")).toBe("all hostnames");
    expect(hostsLabel(["a", "b"])).toBe("a, b");
    expect(hostsLabel("the segment's")).toBe("the segment's");
    expect(withHint("fix", undefined)).toBe("fix");
    expect(withHint("fix", "hint")).toBe("fix; hint");
  });
});

describe("traffic", () => {
  it("the six metrics; a visit-less period is zeros, not NaN", () => {
    expect(trafficMetrics({ visitors: 3, visits: 4, pageviews: 8, bounces: 1, totaltime: 120 })).toEqual({ visitors: 3, visits: 4, views: 8, bounceRate: 0.25, avgVisitSeconds: 30, viewsPerVisit: 2 });
    expect(trafficMetrics(null)).toEqual({ visitors: 0, visits: 0, views: 0, bounceRate: null, avgVisitSeconds: null, viewsPerVisit: null });
  });

  it("a rate over no visits is undefined (null), and so are its change and delta (GLOBAL-B S3)", () => {
    const t = buildTraffic({ period, hosts: "all", current: { visitors: 3, visits: 4, pageviews: 8, bounces: 1, totaltime: 120 }, previous: null });
    expect(t.metrics.bounceRate).toEqual({ current: 0.25, previous: null, delta: null, pct: null });
    expect(t.metrics.avgVisitSeconds).toEqual({ current: 30, previous: null, delta: null, pct: null });
    expect(t.metrics.visits).toEqual({ current: 4, previous: 0, delta: 4, pct: null });
    expect(renderTraffic(t)).toMatch(/^bounce rate\s+25.0%\s+-\s+-$/m);
  });

  it("a rate's delta keeps the rate's precision; a rate has no relative change (GLOBAL-B S4)", () => {
    const t = buildTraffic({ period, hosts: "all", current: { visitors: 149, visits: 155, pageviews: 289, bounces: 14, totaltime: 19080 }, previous: { visitors: 67, visits: 67, pageviews: 142, bounces: 11, totaltime: 9000 } });
    expect(t.metrics.bounceRate).toEqual({ current: 0.0903, previous: 0.1642, delta: -0.0739, pct: null });
    expect(t.metrics.avgVisitSeconds.delta).toBe(-11.2);
    expect(renderTraffic(t)).toMatch(/bounce rate\s+9.0%\s+16.4%\s+-7.4 pt/);
  });

  it("the daily series has every day of the period, zero-filled, and flags partial first and last days (GLOBAL-B S2)", () => {
    const t = buildTraffic({
      period, hosts: "all", current: null, previous: null,
      pageviews: { pageviews: [{ x: "2026-12-05 00:00:00", y: 3 }, { x: "2026-12-07 00:00:00", y: 1 }], sessions: [{ x: "2026-12-05 00:00:00", y: 2 }] },
      days: ["2026-12-05", "2026-12-06", "2026-12-07"], partialDays: ["2026-12-05"],
    });
    expect(t.series).toEqual([{ date: "2026-12-05", views: 3, visitors: 2 }, { date: "2026-12-06", views: 0, visitors: 0 }, { date: "2026-12-07", views: 1, visitors: 0 }]);
    expect(t.partialDays).toEqual(["2026-12-05"]);
    expect(renderTraffic(t)).toMatch(/^2026-12-05 \(partial\)\s+3\s+2$/m);
    expect(renderTraffic(t)).toMatch(/^2026-12-06\s+0\s+0$/m);
  });

  it("the daily series merges views and visitors by date", () => {
    expect(dailySeries({ pageviews: [{ x: "2026-12-02 00:00:00", y: 3 }, { x: "2026-12-01 00:00:00", y: 2 }], sessions: [{ x: "2026-12-01 00:00:00", y: 1 }, { x: "2026-12-03 00:00:00", y: 4 }] })).toEqual([
      { date: "2026-12-01", views: 2, visitors: 1 }, { date: "2026-12-02", views: 3, visitors: 0 }, { date: "2026-12-03", views: 0, visitors: 4 },
    ]);
    expect(dailySeries(null)).toEqual([]);
  });

  it("renders the previous period, the change, a dash for 0 → 0, and the measured meaning", () => {
    const t = buildTraffic({ period, hosts: ["www.example.com"], current: { visitors: 0, visits: 2, pageviews: 4, bounces: 1, totaltime: 90 }, previous: { visitors: 0, visits: 1, pageviews: 1, bounces: 1, totaltime: 0 }, pageviews: { pageviews: [], sessions: [] } });
    const text = renderTraffic(t, { tz: "Europe/Paris" });
    expect(text).toMatch(/^visitors\s+0\s+0\s+-$/m);
    expect(text).toMatch(/bounce rate\s+50.0%\s+100.0%\s+-50.0 pt/);
    expect(text).toContain("By day (Europe/Paris):");
    expect(text).toContain(TRAFFIC_MEANING);
    expect(TRAFFIC_MEANING).toMatch(/3\.4\.x.*3\.5\.x/);
  });
});

describe("pages, sources, realtime", () => {
  it("reads /metrics/expanded, whose pageviews arrive as a string", () => {
    expect(buildPages({ kind: "path", rows: [{ name: "/", visitors: 2, visits: 3, pageviews: "5" }, { x: "/b" }], limit: 1, period, hosts: "all" }).rows).toEqual([{ path: "/", visitors: 2, visits: 3, views: 5 }]);
    expect(buildPages({ kind: "entry", rows: null, limit: 5, period, hosts: "all" }).rows).toEqual([]);
  });

  it("a breakdown compares by value, a null value reads (none)", () => {
    expect(buildBreakdown({ by: "referrer", current: [{ x: null, y: 2 }, { x: "a.com", y: 1 }], previous: [{ x: null, y: 1 }], limit: 10 }).rows).toEqual([
      { value: "(none)", current: 2, previous: 1, delta: 1, pct: 100 }, { value: "a.com", current: 1, previous: 0, delta: 1, pct: null },
    ]);
  });

  it("realtime's top pages and referrers count every event, and are labelled so", () => {
    const r = buildRealtime({ hosts: "all", active: { visitors: 2 }, realtime: { totals: { views: 3, visitors: 2, events: 5, countries: 1 }, urls: { "/a": 4, "/b": 1, null: 9 }, referrers: {}, countries: { FR: 2 } } });
    expect(r.last30Minutes.topUrls).toEqual([{ value: "/a", count: 4 }, { value: "/b", count: 1 }]);
    expect(r.last30Minutes.meaning).toMatch(/count every event/);
    expect(renderRealtime(r)).toContain("pages (events, incl. custom): /a (4), /b (1)");
    expect(renderRealtime(buildRealtime({ hosts: ["x"], active: null, realtime: null }))).toContain("referrers (events, incl. custom): -");
  });
});

describe("events", () => {
  it("classifies fired names outside the catalogue: known, legacy (prefix or name), unknown", () => {
    expect(classifyUncatalogued("share_click", RULES, true).kind).toBe("known");
    expect(classifyUncatalogued("old_banner", RULES, true).kind).toBe("legacy");
    expect(classifyUncatalogued("gone", RULES, true)).toEqual({ kind: "legacy", reason: "renamed" });
    expect(classifyUncatalogued("mystery", RULES, true).reason).toMatch(/declared nowhere/);
    expect(classifyUncatalogued("mystery", RULES, false).reason).toMatch(/no event catalogue/);
  });

  it("never-fired catalogue events and the three uncatalogued kinds; the unknown one is an attention with the project's hint", () => {
    const e = buildEvents({ period, hosts: ["w"], current: [{ x: "a", y: 3 }, { x: "share_click", y: 1 }, { x: "old_x", y: 1 }, { x: "mystery", y: 2 }], previous: [{ x: "b", y: 4 }], catalogue: ["a", "b", "c"], catalogueKind: "json", rules: RULES });
    expect(e.neverFired).toEqual([{ name: "b", previous: 4 }, { name: "c", previous: 0 }]);
    expect(e.uncatalogued.unknown).toEqual([{ name: "mystery", count: 2, reason: expect.stringMatching(/declared nowhere/) as unknown as string }]);
    const text = renderEvents(e, { fixHint: "the catalogue lives in src/events.ts" });
    expect(text).toContain("! Unknown uncatalogued: mystery (2)");
    expect(text).toContain("fix: add it to the event catalogue, or to events.known in umami-harness.config.json with a reason, or remove the call; the catalogue lives in src/events.ts");
    expect(text).toContain("Never fired in the period (2 catalogue event(s)): b (4 before), c");
    expect(text).toContain("· Known, not in the catalogue: share_click (1)");
  });

  it("a catalogue name the guard would withhold is never reported as never fired while a withheld row exists", () => {
    const e = buildEvents({ period, hosts: ["w"], current: [{ x: "(withheld)", y: 4 }, { x: "a", y: 1 }], previous: [], catalogue: ["a", "jane@example.com", "c"], catalogueKind: "json", rules: RULES });
    expect(e.neverFired.map((n) => n.name)).toEqual(["c"]);
  });

  it("without a catalogue: no never-fired list and no attention, said in the text", () => {
    const e = buildEvents({ period, hosts: ["w"], current: [{ x: "mystery", y: 2 }], previous: [], catalogue: null, catalogueKind: "none", rules: RULES });
    expect(e.neverFired).toEqual([]);
    const text = renderEvents(e);
    expect(text).toContain("Never fired: not checked (no event catalogue is configured");
    expect(text).not.toContain("!");
    expect(text).toMatch(/^mystery\s+2\s+0\s+new$/m);
    expect(text).not.toContain("uncatalogued");
    expect(renderEvents({ ...e, events: [] })).toContain("no events");
  });

  it("values: the counts of a withheld property, never values", () => {
    expect(buildEventValues({ period, hosts: "all", event: "e", occurrences: { current: 2, previous: 0 }, properties: [{ name: "a", count: 2, values: [{ value: "x", total: "2" }] }, { name: "b", count: 1, withheld: "why" }, { name: "c", count: 1 }] }).properties).toEqual([
      { name: "a", count: 2, values: [{ value: "x", count: 2 }] }, { name: "b", count: 1, withheld: "why" }, { name: "c", count: 1, withheld: "withheld" },
    ]);
  });
});

describe("events --event NAME", () => {
  it("prints the occurrence count first, so no data never reads as did not fire", () => {
    const at = (current: number | null) => renderEventProperties(buildEventProperties({ period, hosts: "all", event: "signup_click", rows: [], occurrences: { current, previous: 0 } }));
    expect(at(16).split("\n")[1]).toBe("signup_click: 16 occurrences in the period, 0 in the previous one");
    expect(at(16)).toContain("none: the event fired without data");
    expect(at(0)).toContain("none: the event did not fire in the period");
    expect(at(null)).toContain("occurrences unknown");
  });
});

const statusInput = (o: Partial<StatusInput> = {}): StatusInput => ({
  baseUrl: "http://u", flavor: "self-hosted", websiteKey: "site", websiteId: "W", configuredIds: ["W"], hostnames: ["www.example.com"], staleHours: 24, heartbeat: true,
  me: { user: { username: "agent", role: "view-only", isAdmin: false }, authType: "api-key" }, websites: { data: [{ id: "W", name: "Site" }], count: 1 },
  daterange: { startDate: "2026-01-01T00:00:00Z", endDate: "2026-12-11T10:00:00Z" }, last24h: { pageviews: 5 }, now: Date.parse("2026-12-11T12:00:00Z"), credentialKind: "api_key", ...o,
});
const codes = (o: Partial<StatusInput> = {}) => buildStatus(statusInput(o)).findings.map((f) => f.code);

describe("status", () => {
  it("least privilege and fresh data: no finding", () => expect(codes()).toEqual([]));

  it("least privilege is established only by doctor's rule: an exact 3.5+ version, a complete listing, nothing extra, view-only", () => {
    const lp = (o: Partial<StatusInput>) => buildStatus(statusInput({ version: { value: "3.5.1", source: "telemetry" }, ...o })).websites.leastPrivilege;
    expect(lp({})).toBe(true);
    expect(renderStatus(buildStatus(statusInput({ version: { value: "3.5.1", source: "telemetry" } })))).toContain("least privilege established for websites");
    expect(lp({ version: { value: "3.4.1", source: "telemetry" } })).toBe(false);
    expect(lp({ version: { value: ">=3.5.0", source: "probe" } })).toBe(false);
    expect(lp({ version: null })).toBe(false);
    expect(lp({ websites: { data: [{ id: "W" }], count: 3 } })).toBe(false);
    expect(lp({ websites: { data: [{ id: "W" }, { id: "X" }], count: 2 } })).toBe(false);
    expect(lp({ me: { user: { username: "u", role: "user" } } })).toBe(false);
    expect(lp({ websiteError: { status: 401, message: "no" } })).toBe(false);
    expect(renderStatus(buildStatus(statusInput({ version: { value: "3.4.1", source: "telemetry" } })))).toContain("least privilege NOT established");
  });

  it("admin, non-view-only, websites beyond the configured ones", () => {
    expect(codes({ me: { user: { username: "admin", role: "admin", isAdmin: true } } })).toEqual(["credential_admin"]);
    expect(codes({ me: { user: { username: "u", role: "user" } } })).toEqual(["credential_not_view_only"]);
    expect(codes({ websites: { data: [{ id: "W" }, { id: "X", name: "Other" }], count: 2 } })).toEqual(["credential_sees_many_websites"]);
    // two configured websites, both listed: not "many"
    expect(codes({ configuredIds: ["W", "X"], websites: { data: [{ id: "W" }, { id: "X" }], count: 2 } })).toEqual([]);
  });

  it("a listing that misses the website (3.4.x for a view-only member) is info, and the count is UNKNOWN, never 0", () => {
    const s = buildStatus(statusInput({ websites: { data: [], count: 0 } }));
    expect(s.findings.map((f) => [f.code, f.severity])).toEqual([["website_not_listed", "info"]]);
    expect(s.websites.atLeast).toBe(1);
    expect(renderStatus(s)).toContain("sees UNKNOWN website(s) (at least 1)");
  });

  it("the listing's own count (it pages) beats its rows; a malformed listing is a clean finding", () => {
    expect(buildStatus(statusInput({ websites: { data: [{ id: "W" }], count: 7 } })).websites.atLeast).toBe(7);
    expect(codes({ websites: { data: null } })).toContain("websites_listing_unreadable");
    expect(codes({ websites: { data: [{ id: "W" }, null] } })).toContain("websites_listing_unreadable");
  });

  it("the website not readable: a finding with the fix, no freshness verdict", () => {
    const s = buildStatus(statusInput({ websiteError: { status: 401, message: "GET … → HTTP 401\nmore" }, daterange: null, last24h: null }));
    expect(s.findings.map((f) => f.code)).toEqual(["website_not_readable"]);
    expect(s.websites.note).toMatch(/not readable/);
    expect(s.website.productionViewsLast24h).toBeNull();
    expect(renderStatus(s)).toContain("NOT readable with this credential");
  });

  it("stale: no event for staleHours, an unreadable date, no data, or none from the configured hostnames (with the tracker hint)", () => {
    expect(codes({ daterange: { endDate: "2026-12-09T00:00:00Z" } })).toEqual(["data_stale"]);
    expect(buildStatus(statusInput({ daterange: { endDate: "garbage" } })).findings[0]?.message).toMatch(/unreadable/);
    expect(buildStatus(statusInput({ daterange: {} })).findings[0]?.message).toBe("the website has no data");
    const s = buildStatus(statusInput({ last24h: { pageviews: 0 }, fixHints: { tracker: "the tag is in layout.tsx" } }));
    expect(s.findings.map((f) => f.code)).toEqual(["production_stale"]);
    expect(s.findings[0]?.suggestion).toContain("the tag is in layout.tsx");
    // no hostnames configured: no production verdict at all
    expect(codes({ hostnames: [], last24h: null })).toEqual([]);
  });

  it("version findings: untested (newer) and unsupported (older)", () => {
    expect(codes({ version: { value: "9.0.0", source: "telemetry" }, versionVerdict: "version_untested" })).toEqual(["version_untested"]);
    expect(codes({ version: { value: "<3.4.0", source: "probe" }, versionVerdict: "version_unsupported" })).toEqual(["version_unsupported"]);
    expect(renderStatus(buildStatus(statusInput({ version: { value: "3.5.1", source: "telemetry" } })))).toContain("(version 3.5.1, from the telemetry script)");
  });
});

describe("privacy", () => {
  const base = { period: { scope: "explicit" as const, label: "x", current: { start: "a", end: "b" } }, identified: { count: 0, capped: false }, sessionProperties: [], eventProperties: [], recorder: { enabled: false }, hostnames: [{ x: "www.example.com", y: 3 }], productionHostnames: ["www.example.com"] };

  it("a clean site has no attention finding and reads ok", () => {
    const p = buildPrivacy(base);
    expect(p.findings).toEqual([]);
    expect(renderPrivacy(p)).toMatch(/: ok$/m);
  });

  it("each family is its own finding; acquisition never double-counts an identifier; the project hint is appended", () => {
    const p = buildPrivacy({
      ...base, fixHint: "see our policy", trackerHint: "see the tag",
      identified: { count: 10000, capped: true }, sessionProperties: [{ propertyName: "plan", total: 2 }],
      eventProperties: [{ eventName: "e", propertyName: "email", total: 1 }, { eventName: "e", propertyName: "utm_source", total: 2 }, { eventName: "e", propertyName: "source", total: 3 }],
      recorder: { enabled: true, replayEnabled: true, heatmapEnabled: false }, hostnames: [{ x: "localhost", y: 2 }],
    });
    expect(p.findings.map((f) => f.code)).toEqual(["identified_sessions", "session_properties", "identifier_event_properties", "acquisition_event_properties", "recorder_enabled", "non_production_hostnames"]);
    expect(p.findings[0]?.message).toMatch(/^at least 10000/);
    expect(p.checks.acquisitionEventProperties).toEqual([{ event: "e", name: "utm_source", count: 2 }]);
    // The hostnames finding is about the tracker tag: it carries the tracker hint, every other one the privacy hint.
    expect(p.findings.filter((f) => f.code !== "non_production_hostnames").every((f) => f.suggestion?.endsWith("see our policy"))).toBe(true);
    expect(p.findings.find((f) => f.code === "non_production_hostnames")?.suggestion).toMatch(/data-domains=.*; see the tag$/);
    expect(renderPrivacy(p)).toContain("5 need attention");
  });

  it("incomplete is first, and never ok; no configured hostnames means no hostname finding", () => {
    const p = buildPrivacy({ ...base, incomplete: ["a slice was cut"], productionHostnames: [], hostnames: [{ x: "localhost", y: 1 }] });
    expect(p.findings.map((f) => f.code)).toEqual(["privacy_incomplete"]);
    expect(p.complete).toBe(false);
    expect(renderPrivacy(p)).toContain("(INCOMPLETE)");
  });
});

describe("goal", () => {
  it("says what 'all sessions' counts: any event, so it can exceed traffic's visitors (sessions with a pageview)", () => {
    const g = buildGoal({ period, hosts: "all", goal: { type: "event", value: "signup" }, current: { num: 16, total: 108 }, previous: { num: 19, total: 93 } });
    expect(g.sessions.current).toBe(108);
    expect(g.meaning).toMatch(/all sessions with any event in the period \(a pageview or a custom event\)/);
    expect(g.meaning).toMatch(/can exceed the visitors of traffic/);
  });
});

describe("event values", () => {
  it("names an empty-string value instead of printing a blank row; the JSON keeps the value itself", () => {
    const r = buildEventValues({ period, hosts: "all", event: "outbound", occurrences: { current: 12, previous: 0 }, properties: [{ name: "placement", count: 12, values: [{ value: "", total: 8 }, { value: "hero", total: 4 }] }] });
    expect(r.properties[0]?.values?.[0]).toEqual({ value: "", count: 8 });
    const text = renderEventValues(r);
    expect(text).toMatch(/^ {2}\(empty\) +8$/m);
    expect(text).not.toMatch(/^ +8$/m);
  });
});

describe("aggregate funnel", () => {
  it("titles the answer like the ordered funnel, whatever the label says", () => {
    const side = (n: number) => ({ pageVisitors: n, events: new Map([["play", 3]]) });
    const f = buildFunnel({ period, hosts: "all", current: side(10), previous: side(5), funnel: { label: "Game: open, play", pages: ["/game"], steps: ["play"], side: [] } });
    expect(renderFunnel(f).split("\n")[0]).toBe("Funnel Game: open, play (aggregate), last 28 day(s) (all hostnames)");
  });
});
