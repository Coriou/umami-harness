/**
 * The integration suite: the BUILT CLI (dist/) against a real, freshly seeded Umami lab (scripts/lab). Never a real
 * instance: it refuses any host but 127.0.0.1 / localhost, it creates an admin API key, and its last part provisions
 * (it moves the lab's shop website to a new team). Run it on a fresh lab:
 *
 *   UMAMI_VERSION=3.5.1 UMAMI_LAB_PORT=3461 docker compose -p umami-it -f scripts/lab/compose.yml up -d --wait
 *   node scripts/lab/seed.mjs --url http://127.0.0.1:3461 --out /tmp/lab.json
 *   pnpm build && UMAMI_LAB_FILE=/tmp/lab.json pnpm test:integration
 *
 * Without UMAMI_LAB_FILE every test is skipped (it is not part of `pnpm test`).
 */
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const run = promisify(execFile);
const LAB_FILE = process.env.UMAMI_LAB_FILE;
const CLI = resolve(import.meta.dirname, "..", "..", "dist", "cli", "main.js");
const ACK = "I understand that attribution joins conversions to how visitors arrived, and that this may need consent.";

interface Lab {
  url: string;
  version: string;
  adminPassword: string;
  agentKey: string;
  websites: { shop: string; blog: string };
  /** The seed's --now (ISO): the seeded traffic is a pure function of it. */
  now: string;
}
const lab: Lab | null = LAB_FILE ? (JSON.parse(readFileSync(LAB_FILE, "utf8")) as Lab) : null;
if (lab && !["127.0.0.1", "localhost"].includes(new URL(lab.url).hostname)) throw new Error(`refusing ${lab.url}: the integration suite runs on local labs only`);

let dir: string;
let adminKey = "";
const secrets = (): string[] => (lab ? [lab.adminPassword, lab.agentKey, adminKey].filter((s) => s.length >= 6) : []);

async function cli(argv: string[], o: { env?: Record<string, string>; cwd?: string } = {}) {
  try {
    const r = await run(process.execPath, [CLI, ...argv], { cwd: o.cwd ?? dir, env: { PATH: process.env.PATH ?? "", HOME: dir, ...o.env }, timeout: 120_000 });
    return check({ code: 0, stdout: r.stdout, stderr: r.stderr });
  } catch (e) {
    const x = e as { code?: number; stdout?: string; stderr?: string };
    return check({ code: typeof x.code === "number" ? x.code : -1, stdout: x.stdout ?? "", stderr: x.stderr ?? "" });
  }
}
function check(r: { code: number; stdout: string; stderr: string }) {
  for (const s of secrets()) {
    expect(r.stdout.includes(s) || r.stderr.includes(s), "a secret was printed").toBe(false);
  }
  return { ...r, json: () => JSON.parse(r.stdout) as Record<string, unknown> & { ok: boolean; data: Record<string, unknown>; privacy: { affected: boolean } } };
}
const writeConfig = (cfg: Record<string, unknown>, sub = "."): void => {
  writeFileSync(join(dir, sub, "umami-harness.config.json"), JSON.stringify({ version: 1, instance: { url: lab?.url }, ...cfg }, null, 2));
};
/** Umami 3.4.x lists a team's websites only to its owners and managers: doctor cannot establish least privilege there. */
const listingReliable = (): boolean => !!lab && Number(lab.version.split(".")[1]) >= 5;
/** The UTC calendar day `n` days before the seed's now. */
const dayBefore = (n: number): string => new Date(Date.parse(lab?.now ?? "") - n * 86_400_000).toISOString().slice(0, 10);
const shop = (extra: Record<string, unknown> = {}) => ({ websites: { shop: { id: lab?.websites.shop, hostnames: ["www.example.com"], timezone: "UTC", ...extra } } });

describe.skipIf(!lab)(`integration: the built CLI against Umami ${lab?.version ?? "(no lab)"}`, () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "umami-harness-it-"));
    writeFileSync(join(dir, "package.json"), "{}\n");
    // An admin API key, for the least-privilege checks (the lab's admin; never a real instance).
    const login = (await (await fetch(`${lab?.url}/api/auth/login`, { method: "POST", redirect: "error", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: lab?.adminPassword }) })).json()) as { token: string };
    const key = (await (await fetch(`${lab?.url}/api/me/api-keys`, { method: "POST", redirect: "error", headers: { "content-type": "application/json", authorization: `Bearer ${login.token}` }, body: JSON.stringify({ name: "integration-admin" }) })).json()) as { key: string };
    adminKey = key.key;
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("--version and doctor with no config", async () => {
    expect((await cli(["--version"])).stdout).toMatch(/^umami-harness \d+\.\d+\.\d+ /);
    const d = await cli(["doctor", "--json"]);
    expect(d.code).toBe(10);
  });

  it("doctor passes with the view-only agent key", async () => {
    writeConfig(shop());
    const d = await cli(["doctor", "--json"], { env: { UMAMI_API_KEY: lab?.agentKey ?? "" } });
    const data = d.json().data as { checks: { id: string; status: string }[]; summary: { fail: number } };
    expect(data.summary.fail, JSON.stringify(data.checks.filter((c) => c.status === "fail"))).toBe(0);
    expect(d.code).toBe(0);
    const status = (id: string) => data.checks.find((c) => c.id === id)?.status;
    for (const id of ["instance.reachable", "instance.is_umami", "instance.version", "credential.works", "website.readable", "data.arriving"]) expect(status(id), id).toBe("pass");
    expect(status("credential.least_privilege")).toBe(listingReliable() ? "pass" : "warn");
  });

  it("doctor fails least privilege with an admin key", async () => {
    const d = await cli(["doctor", "--json"], { env: { UMAMI_API_KEY: adminKey } });
    expect(d.code).toBe(10);
    expect((d.json().data as { checks: { id: string; status: string }[] }).checks.find((c) => c.id === "credential.least_privilege")?.status).toBe("fail");
  });

  it("the read commands answer, and the guard holds against the real API", async () => {
    const env = { UMAMI_API_KEY: lab?.agentKey ?? "" };
    for (const argv of [["status"], ["traffic"], ["traffic", "--by", "day", "--days", "7"], ["pages"], ["sources", "--by", "channel"], ["events"], ["events", "--by", "day"], ["goal", "--path", "/pricing"], ["funnel", "--ordered", "--steps", "path:/,path:/pricing"], ["journeys"], ["realtime"], ["privacy"], ["segments"], ["traffic", "--utm-source", "newsletter"]]) {
      const r = await cli([...argv, "--json"], { env });
      expect([0, 10], `${argv.join(" ")}: ${r.stdout.slice(0, 400)}`).toContain(r.code);
      expect(r.json().ok).toBe(true);
    }
    const refused = await cli(["events", "--referrer", "search.example", "--json"], { env });
    expect(refused.code).toBe(5);
    expect((await cli(["attribution", "--event", "signup_done"], { env })).code).toBe(5);
    // A website the key cannot read: told apart from a refused key.
    writeConfig({ websites: { blog: { id: lab?.websites.blog, timezone: "UTC" } } });
    const blog = await cli(["traffic"], { env });
    expect(blog.code).toBe(4);
    expect(blog.stderr).toContain("the credential works");
    writeConfig(shop());
    const bad = await cli(["traffic"], { env: { UMAMI_API_KEY: `umami_${"Z".repeat(32)}` } });
    expect(bad.code).toBe(4);
    expect(bad.stderr).toContain("the credential is refused");
  });

  /**
   * Real numbers. The seed is a pure function of its --now, so the 28 whole UTC days before it hold known traffic
   * (checked against SQL on the lab: count(*), count(distinct session_id), count(distinct visit_id) of pageviews on
   * www.example.com). A change in what Umami's numbers mean fails here, not only a crash.
   */
  it("the numbers are the seed's: traffic, pages, events, sources", async () => {
    writeConfig(shop());
    const env = { UMAMI_API_KEY: lab?.agentKey ?? "" };
    const period = ["--from", dayBefore(28), "--to", dayBefore(1)];
    const t = (await cli(["traffic", ...period, "--json"], { env })).json().data as { metrics: Record<string, { current: number; previous: number }> };
    expect(t.metrics.views).toMatchObject({ current: 289, previous: 142 });
    expect(t.metrics.visitors).toMatchObject({ current: 149, previous: 67 });
    expect(t.metrics.visits).toMatchObject({ current: 155, previous: 67 });
    expect(t.metrics.bounceRate?.current).toBeCloseTo(14 / 155, 3);
    const campaign = await cli(["traffic", ...period, "--utm-medium", "email", "--utm-campaign", "winter", "--json"], { env });
    expect(campaign.json().data).toMatchObject({ metrics: { views: { current: 14 } } });
    // 3.4 matches events at "/" too. In 3.5 only a pageview qualifies as a path step.
    const funnel = await cli(["funnel", "--ordered", "--steps", "path:/,path:/pricing", ...period, "--json"], { env });
    const steps = (funnel.json().data as { steps: { sessions: number }[] }).steps;
    expect(steps[0]?.sessions).toBe(lab?.version.startsWith("3.4.") ? 99 : 91);
    const p = (await cli(["pages", ...period, "--limit", "3", "--json"], { env })).json().data as { rows: { path: string; views: number }[] };
    expect(p.rows[0]?.path).toBe("/");
    expect(p.rows.reduce((a, r) => a + r.views, 0)).toBeGreaterThan(0);
    const e = (await cli(["events", ...period, "--json"], { env })).json().data as { events: { name: string; current: number }[] };
    const count = (n: string) => e.events.find((x) => x.name === n)?.current;
    expect([count("pricing_view"), count("signup_click"), count("signup_done"), count("checkout_done"), count("mystery_event")]).toEqual([29, 16, 15, 14, 1]);
    // events --by day sums to the same occurrences, and traffic --by day to the same views.
    const ed = (await cli(["events", "--by", "day", ...period, "--json"], { env })).json().data as { events: { name: string; total: number }[] };
    expect(ed.events.find((x) => x.name === "pricing_view")?.total).toBe(29);
    const td = (await cli(["traffic", "--by", "day", ...period, "--json"], { env })).json().data as { series: { views: number }[] };
    expect(td.series.reduce((a, d) => a + d.views, 0)).toBe(289);
    // events --event NAME leads with the occurrence count (16 fired, whatever data they carried).
    const ev = await cli(["events", "--event", "signup_click", ...period], { env });
    expect(ev.stdout.split("\n")[1]).toBe("signup_click: 16 occurrences in the period, 0 in the previous one");
  });

  /**
   * Whole-segment wildcards (0.2.1): a leading `*` segment counts what Umami's own matching counts (the seed's
   * /pricing hits all sit at the root, so `*` + `/pricing` equals /pricing), and a `*` inside a segment, or a `_` next
   * to a `*`, stays refused: the GLOBAL-A reproduction (`/account/jane.doe@example.c*`) never reaches Umami.
   */
  it("a * as a whole segment counts like Umami; a * inside a segment is refused", async () => {
    writeConfig(shop());
    const env = { UMAMI_API_KEY: lab?.agentKey ?? "" };
    const period = ["--from", dayBefore(28), "--to", dayBefore(1)];
    const reached = async (path: string, extra: string[] = period) => {
      const r = await cli(["goal", "--path", path, ...extra, "--json"], { env });
      expect(r.code, `${path}: ${r.stdout.slice(0, 300)}${r.stderr}`).toBe(0);
      return (r.json().data as { reached: { current: number } }).reached.current;
    };
    const exact = await reached("/pricing");
    expect(exact).toBeGreaterThan(0);
    expect(await reached("*/pricing")).toBe(exact);
    const steps = async (s: string) => ((await cli(["funnel", "--ordered", "--steps", s, ...period, "--json"], { env })).json().data as { steps: { sessions: number }[] }).steps.map((x) => x.sessions);
    expect(await steps("path:*/pricing,event:signup_click")).toEqual(await steps("path:/pricing,event:signup_click"));
    // A trailing * after the whole e-mail segment: the same count on 3.4 and 3.5, never a character of it.
    expect(await reached("*/orders", ["--days", "120", "--all-hosts"])).toBeGreaterThan(0);
    // A middle * is refused on every version (3.4 would match it literally: a silent zero).
    for (const path of ["/account/*/orders", "/account/jane.doe@example.c*", "/account/*@example.com/orders", "/account/jane.doe_example.com/*"]) {
      expect((await cli(["goal", "--path", path, "--days", "120", "--all-hosts"], { env })).code, path).toBe(2);
    }
    expect((await cli(["goal", "--path", "/account/*/jane.doe@example.com", "--days", "120", "--all-hosts"], { env })).code).toBe(5);
  });

  /**
   * Page-scoped reads, calendar periods and week/month series (0.2.0). The page numbers are the seed's, checked
   * against SQL on the lab (hits on /pricing of www.example.com in the 28 whole UTC days: 56 views, 56 visitors,
   * 56 visits; distinct sessions per referrer domain of those hits: search.example 9, news.example.org 5,
   * social.example 3). Week and month buckets depend on the weekday of the seed, so they are checked against the
   * totals and against the same days asked with --from/--to.
   */
  it("--page, --week/--month, --compare year and --by week|month give the seed's numbers", async () => {
    writeConfig(shop());
    const env = { UMAMI_API_KEY: lab?.agentKey ?? "" };
    const period = ["--from", dayBefore(28), "--to", dayBefore(1)];
    type Traffic = { metrics: Record<string, { current: number; previous: number }>; series: { date: string; days: number; views: number; visitors: number; visits: number; partial?: true }[]; period: { previous: { start: string }; compare?: string } };
    const json = async (argv: string[]) => {
      const r = await cli([...argv, "--json"], { env });
      expect(r.code, `${argv.join(" ")}: ${r.stdout.slice(0, 300)}${r.stderr}`).toBe(0);
      return r.json().data as Traffic & Record<string, unknown>;
    };
    const page = await json(["traffic", ...period, "--page", "/pricing"]);
    expect([page.metrics.views?.current, page.metrics.visitors?.current, page.metrics.visits?.current]).toEqual([56, 56, 56]);
    // The same filter as the seeded "Pricing readers" segment (path is /pricing): the same numbers.
    expect((await json(["traffic", ...period, "--segment", "Pricing readers"])).metrics).toEqual(page.metrics);
    const refs = (await json(["sources", ...period, "--page", "/pricing", "--by", "referrer"])) as unknown as { breakdowns: { rows: { value: string; current: number }[] }[] };
    expect(refs.breakdowns[0]?.rows.map((r) => [r.value, r.current])).toEqual([["search.example", 9], ["news.example.org", 5], ["social.example", 3]]);
    expect((await cli(["traffic", "--page", "/account/jane.doe@example.com"], { env })).code).toBe(5);
    expect((await cli(["traffic", "--page", "/blog/*"], { env })).code).toBe(2);
    // Weeks and months: views add up to the period's; a whole bucket equals the same days asked with --from/--to.
    for (const by of ["week", "month"]) {
      const t = await json(["traffic", ...period, "--by", by]);
      expect(t.series.reduce((a, b) => a + b.views, 0), by).toBe(289);
      expect(t.series.reduce((a, b) => a + b.days, 0), by).toBe(28);
      const whole = t.series.find((b) => !b.partial);
      if (whole) {
        const last = new Date(Date.parse(`${whole.date}T00:00:00Z`) + (whole.days - 1) * 86_400_000).toISOString().slice(0, 10);
        const same = await json(["traffic", "--from", whole.date, "--to", last]);
        expect([whole.views, whole.visitors, whole.visits], by).toEqual([same.metrics.views?.current, same.metrics.visitors?.current, same.metrics.visits?.current]);
      }
      const e = (await json(["events", ...period, "--by", by])) as unknown as { events: { name: string; total: number }[] };
      expect(e.events.find((x) => x.name === "pricing_view")?.total, by).toBe(29);
    }
    // --week last is the 7 days from last Monday; --compare year reads a year earlier (no seeded traffic there).
    const monday = (await json(["traffic", "--week", "last"])) as unknown as { period: { current: { start: string; end: string } } };
    const from = monday.period.current.start.slice(0, 10);
    expect(new Date(`${from}T00:00:00Z`).getUTCDay()).toBe(1);
    const to = new Date(Date.parse(`${from}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
    expect((await json(["traffic", "--week", "last"])).metrics).toEqual((await json(["traffic", "--from", from, "--to", to])).metrics);
    const yoy = await json(["traffic", ...period, "--compare", "year"]);
    expect(yoy.period.compare).toBe("year");
    expect(yoy.period.previous.start.slice(0, 10)).toBe(`${Number(dayBefore(28).slice(0, 4)) - 1}${dayBefore(28).slice(4)}`);
    expect([yoy.metrics.views?.current, yoy.metrics.views?.previous]).toEqual([289, 0]);
  });

  it("a long --by day series is daily, not month totals labelled as days", async () => {
    const env = { UMAMI_API_KEY: lab?.agentKey ?? "" };
    const period = ["--from", dayBefore(270), "--to", dayBefore(1)];
    const all = (await cli(["traffic", "--by", "day", ...period, "--json"], { env })).json().data as { metrics: { views: { current: number } }; series: { date: string; views: number }[] };
    expect(all.series.length).toBeGreaterThan(40); // ~65 days with traffic; month buckets would be 3
    expect(all.series.reduce((a, d) => a + d.views, 0)).toBe(all.metrics.views.current);
  });

  it("hostname filters carry their operator: c.example.com and s.example.com count nothing (not every *example.com, not a 500)", async () => {
    const env = { UMAMI_API_KEY: lab?.agentKey ?? "" };
    for (const h of ["c.example.com", "s.example.com"]) {
      writeConfig({ websites: { shop: { id: lab?.websites.shop, hostnames: [h], timezone: "UTC" } } });
      const r = await cli(["traffic", "--days", "30", "--json"], { env });
      expect(r.code, h).toBe(0);
      expect((r.json().data as { metrics: { visitors: { current: number } } }).metrics.visitors.current, h).toBe(0);
    }
    writeConfig(shop());
  });

  it("a personal-looking path is withheld in pages", async () => {
    const env = { UMAMI_API_KEY: lab?.agentKey ?? "" };
    const r = await cli(["pages", "--from", dayBefore(62), "--to", dayBefore(62)], { env });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("(withheld)");
    expect(r.stdout).not.toContain("jane.doe");
    // the same day's dated and long product slugs, and a long event name with digits, are kept (seed item 13)
    for (const p of ["/blog/2026-10-11-lab-notes", "/products/lab-widget-15-pro-max-256gb-black-titanium"]) expect(r.stdout, p).toContain(p);
    const e = await cli(["events", "--from", dayBefore(62), "--to", dayBefore(62), "--json"], { env });
    expect(e.code).toBe(0);
    expect((e.json().data as { events: { name: string; current: number }[] }).events).toContainEqual(expect.objectContaining({ name: "checkout_step_2_payment_complete", current: 1 }));
    const g = await cli(["goal", "--event", "checkout_step_2_payment_complete", "--from", dayBefore(62), "--to", dayBefore(62), "--json"], { env });
    expect(g.code).toBe(0);
  });

  it("the attribution profile: the report, an affected answer, flagged", async () => {
    writeConfig({ ...shop(), privacy: { profile: "attribution", acknowledge: ACK } });
    const env = { UMAMI_API_KEY: lab?.agentKey ?? "" };
    const a = await cli(["attribution", "--path", "/pricing", "--model", "first-click", "--json"], { env });
    expect(a.code).toBe(0);
    expect(a.json().privacy.affected).toBe(true);
    const e = await cli(["events", "--utm-source", "newsletter", "--json"], { env });
    expect(e.code).toBe(0);
    expect(e.json().privacy.affected).toBe(true);
    expect((await cli(["traffic", "--json"], { env })).json().privacy.affected).toBe(false);
    writeConfig({ ...shop(), privacy: { profile: "attribution" } });
    expect((await cli(["traffic"], { env })).code).toBe(3);
  });

  it("init writes a config doctor accepts", async () => {
    const sub = mkdtempSync(join(dir, "init-"));
    writeFileSync(join(sub, "package.json"), "{}\n");
    // The website id is given: a view-only team member lists no website on Umami 3.4.x.
    const r = await cli(["init", "--yes", "--url", lab?.url ?? "", "--key", lab?.agentKey ?? "", "--website-id", lab?.websites.shop ?? "", "--hostname", "www.example.com", "--json"], { cwd: sub });
    expect(r.code, r.stdout + r.stderr).toBe(0);
    expect((r.json().data as { website: { id: string } }).website.id).toBe(lab?.websites.shop);
    expect((r.json().data as { doctor: { summary: { fail: number } } }).doctor.summary.fail).toBe(0);
  });

  it("provision: dry run, apply, check, then idempotent", async () => {
    writeConfig({ ...shop(), dotenv: ".env.agent" });
    const pw = join(dir, "admin-password");
    writeFileSync(pw, `${lab?.adminPassword}\n`);
    chmodSync(pw, 0o600);
    const env = { UMAMI_ADMIN_PASSWORD_FILE: pw };
    const dry = await cli(["provision", "agent", "--json"], { env });
    expect(dry.code, dry.stdout + dry.stderr).toBe(0);
    expect((dry.json().data as { mode: string }).mode).toBe("dry-run");
    const apply = await cli(["provision", "agent", "--apply", "--recorder-off", "--json"], { env });
    expect(apply.code, apply.stdout + apply.stderr).toBe(0);
    expect(readFileSync(join(dir, ".env.agent"), "utf8")).toMatch(/^UMAMI_API_KEY=umami_[A-Za-z0-9]{32}$/m);
    const check = await cli(["provision", "check", "--json"], { env });
    expect(check.code, check.stdout).toBe(0);
    const again = await cli(["provision", "agent", "--json"], { env });
    const steps = (again.json().data as { steps: { id: string; status: string }[] }).steps;
    expect(steps.filter((s) => s.status === "todo").map((s) => s.id)).toEqual([]);
    // The new key reads, and doctor passes least privilege with it.
    const d = await cli(["doctor", "--json"]);
    expect((d.json().data as { checks: { id: string; status: string }[] }).checks.find((c) => c.id === "credential.least_privilege")?.status).toBe(listingReliable() ? "pass" : "warn");
  });
});
