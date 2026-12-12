/**
 * The personal-value rule end to end, through the CLI and the real client: ordinary pages, event names and
 * hostnames reach the answer whole; an event never reads as "never fired" because its name was withheld; goal,
 * journeys and funnel accept ordinary names; a personal --utm-source or --referrer is refused on every command.
 */
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/run.js";
import { response } from "../helpers.js";
import { labFetch, loadLab } from "../lab.js";

const PROJECT = join(import.meta.dirname, "..", "fixtures", "project");
const KEY = `umami_SENTINEL${"0123456789abcdefghijklmn"}`;

const PAGES = ["/blog/2026-12-11-hello", "/products/iphone-15-pro-max-256gb-black-titanium", "/news/2026.12.11", "/account/jane.doe@example.com/orders"];
const EVENTS = ["checkout_step_2_payment_complete", "pricing_view"];
const HOSTS = ["www.example.com", "127.0.0.1", "my-app-a1b2c3d4e-acme-team.vercel.app", "my-app-git-feature-checkout-v2-acme-team.vercel.app"];
const rows = (xs: readonly string[]) => xs.map((x, i) => ({ x, y: 9 - i }));

/** A project whose catalogue lists both events, answered by the lab except for /metrics by type. */
async function cli(argv: string[], metrics: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "uh-personal-"));
  cpSync(PROJECT, dir, { recursive: true });
  writeFileSync(join(dir, "events.json"), JSON.stringify({ events: EVENTS }));
  const lab = loadLab("3.5.1");
  const inner = labFetch(lab).fetch;
  const urls: string[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    urls.push(String(url));
    const u = new URL(String(url));
    const type = u.searchParams.get("type") ?? "";
    if (u.pathname.endsWith("/metrics") && type in metrics) return response(200, metrics[type]);
    if (u.pathname.endsWith("/metrics/expanded") && `expanded:${type}` in metrics) return response(200, metrics[`expanded:${type}`]);
    return inner(url, init);
  }) as typeof fetch;
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli([...argv, "--json"], { env: { UMAMI_API_KEY: KEY }, cwd: dir, fetch: fetchImpl, now: () => lab.now, sleep: async () => {}, stdout: (s) => void out.push(s), stderr: (s) => void err.push(s) });
  return { code, urls, env: JSON.parse(out.join("\n")) as { ok: boolean; data: Record<string, unknown>; error?: { kind: string; code: string } } };
}

describe("ordinary values reach the answer whole", () => {
  it("events: a long event name with digits is listed, and never reported as never fired", async () => {
    const r = await cli(["events"], { event: rows(EVENTS) });
    expect(r.code).toBe(0);
    const d = r.env.data as { events: { name: string; status: string }[]; neverFired: { name: string }[]; uncatalogued: { unknown: unknown[] } };
    expect(d.events.map((e) => [e.name, e.status])).toEqual([["checkout_step_2_payment_complete", "catalogue"], ["pricing_view", "catalogue"]]);
    expect(d.neverFired).toEqual([]);
    expect(d.uncatalogued.unknown).toEqual([]);
  });

  it("pages: dated and long product slugs are kept; only the e-mail path is withheld", async () => {
    const r = await cli(["pages"], { path: rows(PAGES), "expanded:path": PAGES.map((name, i) => ({ name, pageviews: 20 - i, visitors: 9 - i, visits: 9 - i, bounces: 1, totaltime: 60 })) });
    expect(r.code).toBe(0);
    const names = JSON.stringify(r.env.data);
    for (const p of PAGES.slice(0, 3)) expect(names).toContain(p);
    expect(names).not.toContain("jane.doe");
    expect(names).toContain("(withheld)");
  });

  it("privacy: loopback and preview hostnames keep their labels", async () => {
    const r = await cli(["privacy"], { hostname: rows(HOSTS) });
    const d = r.env.data as { checks: { nonProductionHostnames: { hostname: string }[] } };
    expect(d.checks.nonProductionHostnames.map((h) => h.hostname)).toEqual(HOSTS.slice(1));
  });
});

describe("ordinary names are accepted as flags (no PERSONAL_VALUE refusal)", () => {
  it.each([
    ["goal", "--event", "checkout_step_2_payment_complete"],
    ["goal", "--path", "/blog/2026-12-11-hello"],
    ["goal", "--path", "/products/iphone-15-pro-max-256gb-black"],
    ["journeys", "--start", "/blog/2026-12-11-hello"],
    ["journeys", "--end", "checkout_step_2_payment_complete"],
    ["events", "--event", "checkout_step_2_payment_complete"],
    ["funnel", "--ordered", "--steps", "path:/blog/2026-12-11-hello,event:checkout_step_2_payment_complete"],
    ["traffic", "--utm-source", "newsletter_2026-12-11"],
  ])("%s %s %s", async (...argv) => {
    const r = await cli(argv);
    expect(r.env.error?.kind).not.toBe("privacy_guard");
    expect(r.urls.length).toBeGreaterThan(0);
  });
});

describe("a personal filter value is refused on every command, before any request", () => {
  // traffic, pages and sources take acquisition filters in strict, so the value itself is refused; the event
  // commands refuse any acquisition filter in strict (EVENTS_WITH_ACQUISITION), personal or not.
  const commands = [["traffic"], ["pages"], ["sources"], ["pages", "--entry"]];
  it.each(commands)("%s --utm-source / --referrer", async (...cmd) => {
    for (const [flag, value] of [["--utm-source", "jane@example.com"], ["--utm-source", "ig,jane@example.com"], ["--referrer", "mail.example.com/?to=jane%40example.com"]] as const) {
      const r = await cli([...cmd, flag, value]);
      expect(r.code, `${cmd.join(" ")} ${flag}`).toBe(5);
      expect(r.env.error).toMatchObject({ kind: "privacy_guard", code: "PERSONAL_VALUE" });
      expect(JSON.stringify(r.env)).not.toContain("jane");
      expect(r.urls).toEqual([]);
    }
  });
});

it.each([["--event", "test@example.org"], ["--path", "/account/test%40example.org"]])("attribution refuses personal %s values without echoing them", async (flag, value) => {
  const r = await cli(["attribution", flag, value]);
  expect(r.env.error?.code).toBe("PERSONAL_VALUE");
  expect(JSON.stringify(r.env)).not.toContain(value);
  expect(r.urls).toEqual([]);
});
