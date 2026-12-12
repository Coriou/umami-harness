import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { commandName, runCli, type CliDeps } from "../../src/cli/run.js";
import { readEventPropertyNames } from "../../src/core/readers.js";
import { versionLine } from "../../src/version.js";
import { eventDataAnswer, labFetch, loadLab, withEventData, type LabResponse } from "../lab.js";

const PROJECT = join(import.meta.dirname, "..", "fixtures", "project");
const KEY = `umami_SENTINEL${"0123456789abcdefghijklmn"}`;
const HOUR = 3_600_000;

async function cli(argv: string[], o: { version?: string; override?: Record<string, LabResponse>; eventData?: (url: string) => LabResponse | null; deps?: CliDeps } = {}) {
  const lab = loadLab(o.version ?? "3.5.1");
  const lf = labFetch(lab, { ...(o.override ? { override: o.override } : {}) });
  const urls: string[] = [];
  const inner = lf.fetch;
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    urls.push(String(url));
    return o.eventData ? withEventData(inner, o.eventData)(url, init) : inner(url, init);
  }) as typeof fetch;
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runCli(argv, { env: { UMAMI_API_KEY: KEY }, cwd: PROJECT, fetch: fetchImpl, now: () => lab.now, sleep: async () => {}, stdout: (s) => void stdout.push(s), stderr: (s) => void stderr.push(s), ...o.deps });
  const out = stdout.join("\n");
  return { code, out, err: stderr.join("\n"), urls, lab, json: () => JSON.parse(out) as Record<string, unknown> & { data: Record<string, unknown>; error: Record<string, unknown>; warnings: { code: string; message: string }[] } };
}
const groups = (prefix: string, n: number, t: number, propertyName = "size") => Array.from({ length: n }, (_, i) => ({ t, eventName: `${prefix}${String(i).padStart(3, "0")}`, propertyName }));

describe("help and version", () => {
  it("--version prints the version line and rejects a command", async () => {
    expect((await cli(["--version"])).out).toBe(versionLine());
    expect((await cli(["traffic", "--version"])).code).toBe(2);
  });

  it("help lists the commands; help <command> and --help anywhere show its options; nothing runs", async () => {
    const h = await cli(["help"]);
    expect(h.code).toBe(0);
    expect(h.out).toMatch(/^ {2}traffic +visitors/m);
    const t = await cli(["traffic", "--days", "3", "--help"]);
    expect(t.out).toContain("usage: umami-harness traffic [PERIOD] [--compare previous|year] [--page PATH] [FILTER] [--by day|week|month] [--all-hosts]");
    expect(t.urls).toEqual([]);
    expect((await cli(["help", "privacy"])).out).toContain("Without a PERIOD it reads the website's whole data range.");
    expect((await cli(["--help"])).out).toContain("Exit codes:");
    expect((await cli(["help", "nope"])).code).toBe(2);
  });

  it("help lists only the options the active profile accepts; realtime lists no filter", async () => {
    const at = (cwd: string) => ({ deps: { cwd } });
    const ATTR = join(import.meta.dirname, "..", "fixtures", "project-attribution");
    const none = mkdtempSync(join(tmpdir(), "uh-help-"));
    for (const c of ["events", "funnel", "goal", "journeys"]) {
      expect((await cli(["help", c], at(PROJECT))).out).not.toMatch(/--(segment|referrer|utm-source|utm-medium|utm-campaign)\b/);
      expect((await cli(["help", c], at(ATTR))).out).toMatch(/--referrer DOMAIN/);
      expect((await cli(["help", c], at(none))).out).toMatch(/--referrer DOMAIN\[,DOMAIN\] +.*\(attribution profile only\)/);
    }
    for (const cwd of [PROJECT, ATTR, none]) {
      expect((await cli(["help", "traffic"], at(cwd))).out).toMatch(/--referrer DOMAIN/);
      expect((await cli(["help", "realtime"], at(cwd))).out).not.toMatch(/--(segment|referrer|utm-)/);
      expect((await cli(["help", "realtime", "--json"], at(cwd))).json().data.options).not.toContainEqual(expect.objectContaining({ name: "referrer" }));
    }
    expect((await cli(["help", "events", "--json"], at(none))).json().data.options).toContainEqual(expect.objectContaining({ name: "referrer", profiles: ["attribution"] }));
    expect((await cli(["help", "events", "--json"], at(PROJECT))).json().data).toMatchObject({ profile: "strict" });
    expect((await cli(["realtime", "--referrer", "x.example"])).code).toBe(5);
  });

  it("no command, an unknown command, a stray argument: usage errors (exit 2)", async () => {
    expect((await cli([])).err).toContain("no command given");
    expect((await cli(["fly"])).err).toContain('unknown command "fly"');
    expect((await cli(["traffic", "extra"])).err).toContain('unexpected argument "extra"');
    expect((await cli(["traffic", "--days"])).err).toContain("--days needs a value");
    expect((await cli(["traffic", "--days", "2", "--days", "3"])).err).toContain("given more than once");
    expect((await cli(["traffic", "--all-hosts=1"])).err).toContain("takes no value");
    expect((await cli(["traffic", "--days=0"])).err).toContain("--days must be an integer from 1 to 730");
  });

  it("there is no --profile flag: the profile comes from the config only", async () => {
    const r = await cli(["traffic", "--profile", "attribution"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("unknown option --profile");
  });

  it("the command word skips global options' values", () => {
    expect(commandName(["--config", "x.json", "traffic"])).toBe("traffic");
    expect(commandName(["--website", "blog", "--json", "status"])).toBe("status");
    expect(commandName(["--json"])).toBeNull();
  });
});

describe("privacy refusals are exit 5 everywhere, before any request (what the skill teaches)", () => {
  const refused = async (argv: string[], code: string, msg: RegExp) => {
    const r = await cli([...argv, "--json"]);
    expect(r.code, argv.join(" ")).toBe(5);
    expect(r.json().error, argv.join(" ")).toMatchObject({ kind: "privacy_guard", code, exitCode: 5 });
    expect(String(r.json().error.message)).toMatch(msg);
    expect(r.urls).toEqual([]);
    return r;
  };
  it("per-visitor commands, too-fine breakdowns, personal-looking values", async () => {
    for (const c of ["sessions", "visitors", "users", "replays", "heatmaps"]) await refused([c], "PER_VISITOR_REFUSED", /anonymous aggregates only/);
    for (const by of ["city", "region", "distinctId"]) await refused(["sources", "--by", by], "BREAKDOWN_REFUSED", /never offered/);
    const e = await refused(["events", "--event", "jane.doe@example.com"], "PERSONAL_VALUE", /--event looks like personal data/);
    expect(e.out + e.err).not.toContain("jane.doe");
    await refused(["events", "--page", "/account/jane.doe@example.com/orders"], "PERSONAL_VALUE", /--page/);
    await refused(["goal", "--event", "+33612345678"], "PERSONAL_VALUE", /--event/);
    await refused(["journeys", "--start", "/u/jane.doe@example.com"], "PERSONAL_VALUE", /--start/);
    await refused(["funnel", "--ordered", "--steps", "path:/a,event:jane.doe@example.com"], "PERSONAL_VALUE", /--steps/);
    // a typo stays a usage error, with a suggestion when one command is close
    expect((await cli(["sessionz"])).code).toBe(2);
    const typo = await cli(["trafic"]);
    expect(typo.code).toBe(2);
    expect(typo.err).toContain('unknown command "trafic"; did you mean "traffic"?');
    expect((await cli(["zzzzzz"])).err).not.toContain("did you mean");
    expect((await cli(["sources", "--by", "planet"])).code).toBe(2);
  });
});

describe("usage checks before any request", () => {
  const usage = async (argv: string[], msg: RegExp) => {
    const r = await cli(argv);
    expect(r.code, argv.join(" ")).toBe(2);
    expect(r.err).toMatch(msg);
    expect(r.urls).toEqual([]);
  };
  it("per command", async () => {
    await usage(["traffic", "--by", "year"], /traffic --by takes day, week or month/);
    await usage(["traffic", "--page", "/blog/*"], /--page takes one site path/);
    await usage(["traffic", "--page", "/a,b"], /--page takes one site path/);
    await usage(["sources", "--page", "pricing"], /--page takes one site path/);
    await usage(["traffic", "--week", "2026-W60"], /--week takes last, this or an ISO week/);
    await usage(["traffic", "--month", "11/2026"], /--month takes last, this or a month/);
    await usage(["traffic", "--week", "last", "--days", "7"], /give one of --days/);
    await usage(["traffic", "--compare", "lastyear"], /--compare takes previous or year/);
    await usage(["events", "--by", "day", "--compare", "year"], /--compare does not apply to events --by day/);
    await usage(["funnel", "--ordered", "--compare", "year"], /--compare does not apply to funnel --ordered/);
    await usage(["pages", "--compare", "year"], /unknown option --compare/);
    await usage(["pages", "--entry", "--exit"], /exclusive/);
    await usage(["sources", "--by", "planet"], /not a breakdown; choose one of/);
    await usage(["events", "--event", "a,b"], /not an event name/);
    await usage(["events", "--page", "/a,b"], /--page takes one site path/);
    await usage(["events", "--page", "/blog/*"], /--page takes one site path/);
    await usage(["events", "--values"], /--values needs --event/);
    await usage(["events", "--by", "year"], /day, week, month or page/);
    await usage(["events", "--event", "a", "--by", "day"], /does not combine/);
    await usage(["events", "--by", "page", "--page", "/a"], /exclusive/);
    await usage(["events", "--page", "nope"], /site path/);
    await usage(["events", "--limit", "3"], /--by page only/);
    await usage(["funnel", "--window", "3"], /--ordered only/);
    await usage(["funnel", "--steps", "path:/a,event:b"], /--ordered only/);
    await usage(["funnel", "--ordered", "--steps", "path:/a"], /2 to 8 steps/);
    await usage(["funnel", "--ordered", "--steps", "path:/a,bogus"], /not one: "bogus"/);
    await usage(["funnel", "--ordered", "--steps", "path:/a,event:b", "--name", "signup"], /does not combine with --name/);
    await usage(["funnel", "--name", "nope"], /no funnel "nope"/);
    await usage(["goal"], /exactly one of/);
    await usage(["goal", "--path", "/a", "--event", "b"], /exactly one of/);
    await usage(["goal", "--path", "nope"], /a site path/);
    await usage(["goal", "--path", "/acc*"], /\* only as the whole first or last segment: \*\/pricing, \/blog\/\*, \*\/pricing\/\*/);
    await usage(["goal", "--path", "/fr/*/pricing"], /\* only as the whole first or last segment/);
    await usage(["goal", "--path", "/blog/my_post/*"], /no _ or %/);
    await usage(["funnel", "--ordered", "--steps", "path:*/a,path:/fr/*/b"], /whole first or last segment/);
    await usage(["funnel", "--ordered", "--steps", "path:*/a,path:/b*"], /not one: "path:\/b\*"/);
    await usage(["goal", "--event", "/a"], /an event name/);
    await usage(["journeys", "--steps", "9"], /from 2 to 7/);
    await usage(["journeys", "--start", "bad?step"], /--start takes/);
    await usage(["status", "--fail-on", "warn"], /--fail-on takes attention/);
    await usage(["privacy", "--fail-on", "warn"], /--fail-on takes attention/);
    await usage(["traffic", "--referrer", "not a domain"], /--referrer takes referrer domains/);
    await usage(["traffic", "--from", "2026-12-01"], /go together/);
    await usage(["traffic", "--days", "3", "--from", "2026-12-01", "--to", "2026-12-02"], /give one of --days, --from\/--to, --week or --month/);
  });
});

describe("the JSON envelope", () => {
  it("success: one document, empty stderr, the head filled in", async () => {
    const r = await cli(["traffic", "--json"]);
    expect(r.err).toBe("");
    const e = r.json();
    // The detected version rides with every read answer (GLOBAL-B S5).
    expect(e).toMatchObject({ schema: "umami-harness.v1", ok: true, command: "traffic", umami: { flavor: "self-hosted", baseUrl: "https://lab.invalid", version: { value: "3.5.1", source: "telemetry" } }, website: { key: "shop" }, privacy: { profile: "strict", widened: false, affected: false, unlocked: [] } });
  });

  it("status carries umami.version", async () => {
    expect((await cli(["status", "--json"])).json().umami).toMatchObject({ version: { value: "3.5.1", source: "telemetry" } });
  });

  it("errors: on stdout, with kind, code, fix, exitCode; the policy for privacy_guard", async () => {
    const r = await cli(["events", "--segment", "France", "--json"]);
    expect(r.code).toBe(5);
    expect(r.err).toBe("");
    expect(r.json().error).toMatchObject({ kind: "privacy_guard", code: "EVENTS_WITH_ACQUISITION", exitCode: 5, policy: "docs/analytics-policy.md" });
    const u = await cli(["fly", "--json"]);
    expect(u.json()).toMatchObject({ ok: false, command: null, website: null, error: { kind: "usage", code: "UNKNOWN_COMMAND", exitCode: 2 } });
  });

  it("an unexpected failure is internal (exit 1), with a stack only under UMAMI_HARNESS_DEBUG=1", async () => {
    const boom = (async () => { throw new TypeError("kaput"); }) as unknown as typeof fetch;
    const base = { env: { UMAMI_API_KEY: KEY }, cwd: PROJECT, fetch: boom, sleep: async () => {} };
    const lines: string[] = [];
    // a TypeError from fetch is a network failure; make the failure internal instead: a command that throws
    const code = await runCli(["traffic"], { ...base, stderr: (s) => void lines.push(s), stdout: () => {}, commands: [] });
    expect(code).toBe(7); // network, after retries
    const internal = await runCli(["boom"], { ...base, stdout: () => {}, stderr: (s) => void lines.push(s), commands: [{ name: "boom", summary: "", synopsis: "", options: [], run: async () => { throw new RangeError("bad"); } }] });
    expect(internal).toBe(1);
    expect(lines.at(-1)).toContain("internal error: bad");
    expect(lines.at(-1)).not.toContain("at ");
    const debug: string[] = [];
    await runCli(["boom"], { ...base, env: { ...base.env, UMAMI_HARNESS_DEBUG: "1" }, stdout: () => {}, stderr: (s) => void debug.push(s), commands: [{ name: "boom", summary: "", synopsis: "", options: [], run: async () => { throw new RangeError("bad"); } }] });
    expect(debug.at(-1)).toContain("RangeError: bad");
  });

  it("retry notes go to stderr in text mode, into warnings in JSON mode", async () => {
    let n = 0;
    const lab = loadLab("3.5.1");
    const inner = labFetch(lab).fetch;
    const flaky = (async (url: string | URL, init?: RequestInit) => (String(url).includes("/stats") && n++ === 0 ? new Response("", { status: 503 }) : inner(url, init))) as typeof fetch;
    const text = await cli(["traffic"], { deps: { fetch: flaky } });
    expect(text.err).toMatch(/^retry: GET \/api\/websites\/.*\/stats answered 503/);
    n = 0;
    const json = await cli(["traffic", "--json"], { deps: { fetch: flaky } });
    expect(json.err).toBe("");
    expect(json.json().warnings[0]).toMatchObject({ code: "retry" });
  });
});

describe("config and credentials", () => {
  it("no config: CONFIG_NOT_FOUND (exit 3) with the init fix", async () => {
    const dir = mkdtempSync(join(tmpdir(), "uh-noconf-"));
    const r = await cli(["traffic"], { deps: { cwd: dir } });
    expect(r.code).toBe(3);
    expect(r.err).toContain("umami-harness init");
  });

  it("--config, --website, --dotenv; a missing credential is exit 4", async () => {
    const dir = mkdtempSync(join(tmpdir(), "uh-conf-"));
    cpSync(PROJECT, dir, { recursive: true });
    writeFileSync(join(dir, "creds.env"), `UMAMI_API_KEY=${KEY}\n`);
    const lab = loadLab("3.5.1");
    const base = { cwd: dir, fetch: labFetch(lab).fetch, now: () => lab.now, sleep: async () => {} };
    const out: string[] = [];
    const missing = await runCli(["traffic", "--config", join(dir, "umami-harness.config.json")], { ...base, env: {}, stdout: (s) => void out.push(s), stderr: (s) => void out.push(s) });
    expect(missing).toBe(4);
    const ok = await runCli(["traffic", "--dotenv", "creds.env", "--json"], { ...base, env: {}, stdout: (s) => void out.push(s), stderr: (s) => void out.push(s) });
    expect(ok).toBe(0);
    expect(out.join("\n")).not.toContain("SENTINEL");
    expect((await cli(["traffic", "--website", "nope"])).code).toBe(3);
  });

  it("privacy.disabledCommands refuses the command (privacy_guard)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "uh-dis-"));
    cpSync(PROJECT, dir, { recursive: true });
    const file = join(dir, "umami-harness.config.json");
    const c = JSON.parse(readFileSync(file, "utf8")) as { privacy: Record<string, unknown> };
    c.privacy.disabledCommands = ["realtime"];
    writeFileSync(file, JSON.stringify(c));
    const r = await cli(["realtime"], { deps: { cwd: dir } });
    expect(r.code).toBe(5);
    expect(r.err).toContain("realtime is disabled by privacy.disabledCommands");
    expect(r.urls).toEqual([]);
  });
});

describe("hints run as printed in the install mode used (GLOBAL-C S3)", () => {
  const fixOf = async (env: Record<string, string>) => (await cli(["traffic", "--bogus", "--json"], { deps: { env: { UMAMI_API_KEY: KEY, ...env } } })).json().error.fix;
  it("names the package script, the pinned npx form, or the bare command", async () => {
    expect(await fixOf({ npm_lifecycle_event: "umami", npm_lifecycle_script: "umami-harness" })).toBe("npm run --silent umami -- help traffic");
    expect(await fixOf({ npm_command: "exec" })).toMatch(/^npx --yes --package=https:\/\/github\.com\/Coriou\/umami-harness\/releases\/download\/v[\d.]+\/umami-harness-[\d.]+\.tgz -- umami-harness help traffic$/);
    expect(await fixOf({})).toBe("umami-harness help traffic");
    // A script that is not the harness's leaves the bare name.
    expect(await fixOf({ npm_lifecycle_event: "test", npm_lifecycle_script: "vitest run" })).toBe("umami-harness help traffic");
  });
});

describe("findings and fail-on", () => {
  it("--fail-on attention exits 10 with the answer printed (ok envelope)", async () => {
    const r = await cli(["privacy", "--fail-on", "attention", "--json"]);
    expect(r.code).toBe(10);
    expect(r.json().ok).toBe(true);
    expect((await cli(["status", "--fail-on", "attention"])).code).toBe(0);
  });
});

describe("the privacy check past Umami's 500-row cap on /event-data/events", () => {
  it("a property cut off the whole-range answer is found by splitting the window in time, never per event", async () => {
    const now = loadLab("3.5.1").now;
    const points = [...groups("aa_", 300, now - 30 * 24 * HOUR), ...groups("mm_", 300, now - 24 * HOUR), { t: now - 24 * HOUR, eventName: "zz_late", propertyName: "userId" }];
    expect(eventDataAnswer(points)(`http://x/api/websites/w/event-data/events?startAt=0&endAt=${now}`)?.body).toHaveLength(500);
    const r = await cli(["privacy", "--json"], { eventData: eventDataAnswer(points) });
    expect(r.code).toBe(0);
    const p = r.json().data as { checks: { identifierEventProperties: unknown[] }; complete: boolean; findings: { code: string }[] };
    expect(p.checks.identifierEventProperties).toContainEqual({ event: "zz_late", name: "userId", count: 1 });
    expect(p.complete).toBe(true);
    const ed = r.urls.filter((u) => u.includes("/event-data/"));
    expect(ed.length).toBeGreaterThan(1);
    expect(ed.every((u) => !/[?&]event=/.test(u))).toBe(true);
  });

  it("a slice still at the cap is privacy_incomplete (attention), never ok", async () => {
    const now = loadLab("3.5.1").now;
    const eventData = eventDataAnswer(groups("e", 600, now - 2 * HOUR));
    const p = (await cli(["privacy", "--json"], { eventData })).json().data as { complete: boolean; findings: { code: string; message: string }[] };
    expect(p.complete).toBe(false);
    expect(p.findings[0]).toMatchObject({ code: "privacy_incomplete", message: expect.stringMatching(/INCOMPLETE.*at most 500.*NOT checked/) as unknown as string });
    expect((await cli(["privacy"], { eventData })).out).toMatch(/need attention \(INCOMPLETE\)/);
  });

  it("the splitting stays within its request budget, and what it could not split is reported as capped", async () => {
    const answer = eventDataAnswer(Array.from({ length: 40 }, (_, d) => groups(`d${String(d).padStart(2, "0")}_`, 600, d * 24 * HOUR)).flat());
    const client = { website: async (sub: string, q: { startAt: number; endAt: number }) => answer(`http://x/api/websites/w${sub}?startAt=${q.startAt}&endAt=${q.endAt}`)?.body } as never;
    const r = await readEventPropertyNames(client, { startAt: 0, endAt: 40 * 24 * HOUR }, { maxRequests: 9 });
    expect(r.requests).toBeLessThanOrEqual(9);
    expect(r.capped.length).toBeGreaterThan(0);
  });
});

describe("malformed or odd Umami answers, through the real client", () => {
  it("a malformed /api/websites answer: exit 0 with websites_listing_unreadable", async () => {
    for (const body of [{ data: {}, count: 1 }, { data: "x" }, { data: [null, { id: "11111111-2222-4333-8444-555555555555" }], count: 2 }]) {
      const r = await cli(["status", "--json"], { override: { "GET /api/websites?includeTeams=1&pageSize=100": { status: 200, body } } });
      expect(r.code).toBe(0);
      expect((r.json().data as { findings: { code: string }[] }).findings.map((f) => f.code)).toContain("websites_listing_unreadable");
    }
  });

  it("a first event in the future: the last defaultDays days, as privacy_incomplete", async () => {
    const lab = loadLab("3.5.1");
    const r = await cli(["privacy", "--json"], { override: {
      "GET /api/websites/:id/daterange": { status: 200, body: { startDate: "2027-03-01T00:00:00.000Z", endDate: "2027-03-02T00:00:00.000Z" } },
      "GET /api/websites/:id/metrics?limit=10000&type=distinctId [672h..0h]": { status: 200, body: [] },
      "GET /api/websites/:id/session-data/properties [672h..0h]": { status: 200, body: [] },
      "GET /api/websites/:id/event-data/events [672h..0h]": { status: 200, body: [] },
      "GET /api/websites/:id/metrics?limit=500&type=hostname [672h..0h]": { status: 200, body: [] },
      "GET /api/websites/:id/recorder": { status: 200, body: { enabled: false } },
    } });
    const p = r.json().data as { period: { label: string; current: { start: string } }; findings: { code: string; severity: string }[] };
    expect(p.period.label).toMatch(/first event is in the future/);
    expect(p.period.current.start).toBe(new Date(lab.now - 28 * 24 * HOUR).toISOString());
    expect(p.findings.filter((f) => f.severity === "attention").map((f) => f.code)).toEqual(["privacy_incomplete"]);
  });

  it("a website with no data: privacy checks the last defaultDays days and says so", async () => {
    const r = await cli(["privacy", "--json"], { override: {
      "GET /api/websites/:id/daterange": { status: 200, body: {} },
      "GET /api/websites/:id/metrics?limit=10000&type=distinctId [672h..0h]": { status: 200, body: [] },
      "GET /api/websites/:id/session-data/properties [672h..0h]": { status: 200, body: [] },
      "GET /api/websites/:id/event-data/events [672h..0h]": { status: 200, body: [] },
      "GET /api/websites/:id/metrics?limit=500&type=hostname [672h..0h]": { status: 200, body: [] },
      "GET /api/websites/:id/recorder": { status: 200, body: { enabled: false } },
    } });
    expect((r.json().data as { period: { label: string } }).period.label).toMatch(/the website has no data/);
  });

  it("3.5.x serves only the first 20 segments: a listing short of its count fails closed; no data list is a contract error", async () => {
    const short = await cli(["segments"], { override: { "GET /api/websites/:id/segments?type=segment": { status: 200, body: { data: [{ id: "a", name: "France", type: "segment", parameters: { filters: [{ name: "country", operator: "eq", value: "FR" }] } }], count: 25 } } } });
    expect(short.code).toBe(6);
    expect(short.err).toContain("refusing a partial listing");
    // --segment NAME looks the name up with Umami's search, so 25 segments do not stop it.
    const one = { status: 200, body: { data: [{ id: "a", name: "France", type: "segment", parameters: { filters: [{ name: "country", operator: "eq", value: "FR" }] } }], count: 1 } };
    const byName = await cli(["traffic", "--segment", "france", "--json"], { override: { "GET /api/websites/:id/segments?search=france&type=segment": one, "GET /api/websites/:id/segments?search=france&type=cohort": { status: 200, body: { data: [], count: 0 } } } });
    expect(byName.err).toBe("");
    expect(byName.urls.some((u) => u.includes("search=france"))).toBe(true);
    const bad = await cli(["segments"], { override: { "GET /api/websites/:id/segments?type=segment": { status: 200, body: { nope: 1 } } } });
    expect(bad.err).toContain("listing is unreadable");
    expect(bad.code).toBe(6);
  });

  it("status still reports when version detection fails", async () => {
    const r = await cli(["status", "--json"], { override: { "GET /api/scripts/telemetry": { status: 500, body: "x" } } });
    expect(r.code).toBe(0);
    expect(r.json().umami).toMatchObject({ version: { value: "unknown" } });
  });
});

describe("a widened profile from an explicit config (--config / UMAMI_HARNESS_CONFIG) is called out", () => {
  const ATTRIBUTION = join(import.meta.dirname, "..", "fixtures", "project-attribution", "umami-harness.config.json");
  const STRICT = join(PROJECT, "umami-harness.config.json");

  it("with --config: a warning on stderr (text) and in warnings[] (JSON)", async () => {
    const text = await cli(["traffic", "--config", ATTRIBUTION]);
    expect(text.code).toBe(0);
    expect(text.err).toContain('warning: the privacy profile "attribution" comes from');
    const json = await cli(["traffic", "--config", ATTRIBUTION, "--json"]);
    expect(json.json().warnings).toContainEqual(expect.objectContaining({ code: "profile_from_explicit_config" }));
    expect(json.err).toBe("");
  });

  it("with UMAMI_HARNESS_CONFIG: the same", async () => {
    const env = { UMAMI_API_KEY: KEY, UMAMI_HARNESS_CONFIG: ATTRIBUTION };
    expect((await cli(["traffic"], { deps: { env } })).err).toContain('warning: the privacy profile "attribution" comes from');
    expect((await cli(["traffic", "--json"], { deps: { env } })).json().warnings).toContainEqual(expect.objectContaining({ code: "profile_from_explicit_config" }));
  });

  it("a strict explicit config, or the discovered one: no warning", async () => {
    expect((await cli(["traffic", "--config", STRICT])).err).toBe("");
    expect((await cli(["traffic", "--json"])).json().warnings).not.toContainEqual(expect.objectContaining({ code: "profile_from_explicit_config" }));
  });
});

describe("the public run()", () => {
  it("ignores extra commands (a test hook of runCli, not part of the public surface)", async () => {
    const { run } = await import("../../src/cli/main.js");
    const lines: string[] = [];
    const boom = { name: "boom", summary: "", synopsis: "", options: [], run: async () => ({ data: null, text: "ran" }) };
    const code = await run(["boom"], { env: {}, cwd: PROJECT, stdout: (s) => void lines.push(s), stderr: (s) => void lines.push(s), ...({ commands: [boom] } as object) });
    expect(code).toBe(2);
    expect(lines.join("\n")).toContain('unknown command "boom"');
  });
});

describe("bounded aggregate reads", () => {
  it("counts a property already present on a capped parent only once and finds later names", async () => {
    const now = loadLab("3.5.1").now;
    const points = [
      ...groups("b_", 300, now - 20 * 24 * HOUR), ...groups("c_", 300, now - HOUR),
      { t: now - 20 * 24 * HOUR, eventName: "aaa", propertyName: "userId" },
      { t: now - HOUR, eventName: "aaa", propertyName: "userId" },
      { t: now - HOUR, eventName: "zzz", propertyName: "userId" },
    ];
    const eventData = eventDataAnswer(points);
    const audit = await cli(["privacy", "--json"], { eventData });
    expect(audit.json().data).toMatchObject({ checks: { identifierEventProperties: [
      { event: "aaa", name: "userId", count: 2 }, { event: "zzz", name: "userId", count: 1 },
    ] } });
    const details = await cli(["events", "--event", "zzz", "--json"], { eventData });
    expect(details.json().data.properties).toMatchObject([{ name: "userId", count: 1 }]);
    expect(details.urls.filter((url) => url.includes("/event-data/")).every((url) => url.includes("hostname=eq.www.example.com"))).toBe(true);
  });

  it("does not mistake malformed successful replies for a clean audit or zero traffic", async () => {
    for (const [command, key] of [
      ["privacy", "GET /api/websites/:id/event-data/events [1582h..0h]"],
      ["privacy", "GET /api/websites/:id/metrics?limit=10000&type=distinctId [1582h..0h]"],
      ["privacy", "GET /api/websites/:id/recorder"],
      ["traffic", "GET /api/websites/:id/stats?hostname=eq.www.example.com [672h..0h]"],
    ] as const) {
      const r = await cli([command, "--json"], { override: { [key]: { status: 200, body: { error: "bad response" } } } });
      expect(r.json().error, key).toMatchObject({ code: "UMAMI_CONTRACT", exitCode: 6, fix: expect.any(String) });
    }
  });
});

describe("direct UTM filters", () => {
  const cwd = join(PROJECT, "..", "project-attribution");
  const fetch = async () => Response.json([{ x: "signup_done", y: 1 }]);
  for (const [option, field, value] of [["utm-medium", "utmMedium", "email"], ["utm-campaign", "utmCampaign", "120208765432100123"]] as const) {
    it(`guards --${option} on event reads and suppresses small counts for opted-in projects`, async () => {
      const args = ["events", "--json", `--${option}`, value];
      const strict = await cli(args);
      expect(strict.json().error.code).toBe("EVENTS_WITH_ACQUISITION");
      expect(strict.urls).toEqual([]);
      const wide = await cli(args, { deps: { cwd, fetch } });
      expect(wide.json()).toMatchObject({
        privacy: { affected: true }, data: { filter: { query: { [field]: `eq.${value}` } }, events: expect.arrayContaining([expect.objectContaining({ name: "signup_done", current: null })]) },
      });
      const sensitive = await cli(["traffic", "--json", `--${option}`, "spring,joe@example.com"]);
      expect(sensitive.json().error.code).toBe("PERSONAL_VALUE");
      expect(sensitive.urls).toEqual([]);
      expect(sensitive.out).not.toContain("joe@example.com");
    });
  }
});

describe("machine-readable discovery and safe options", () => {
  it("prints a single envelope for help and version without loading a project", async () => {
    for (const [argv, command] of [[["--json", "help"], "help"], [["traffic", "--help", "--json"], "help"], [["--version", "--json"], "version"]] as const) {
      const r = await cli([...argv]);
      expect(r.json()).toMatchObject({ ok: true, command, website: null, data: { text: expect.any(String) } });
      expect(r.urls).toEqual([]);
      expect(r.err).toBe("");
    }
    expect((await cli(["help", "traffic", "--json"])).json().data.options).toContainEqual(expect.objectContaining({ name: "utm-medium", kind: "value" }));
  });

  it("redacts strings without corrupting numeric or boolean JSON tokens or schema keys", async () => {
    const r = await cli(["demo", "--json"], { deps: { commands: [{
      name: "demo", summary: "", synopsis: "", options: [], needs: "none",
      async run(ctx) {
        ctx.addSecrets("true", "1234", "command", 'a"b\\cd1234');
        return { data: { count: 1234, values: ["true", "1234", 'a"b\\cd1234'] }, text: "" };
      },
    }] } });
    expect(r.json()).toMatchObject({ command: "demo", ok: true, data: { count: 1234, values: ["[redacted]", "[redacted]", "[redacted]"] } });
  });

  it("does not default an empty selector or silently broaden a provisioning request", async () => {
    for (const args of [["traffic", "--website="], ["traffic", "--dotenv", " "], ["init", "--config", "other.json"], ["provision", "agent", "--apply", "--website", "shop"]]) {
      const r = await cli([...args, "--json"]);
      expect(r.json().error, args.join(" ")).toMatchObject({ kind: "usage", exitCode: 2, fix: expect.any(String) });
      expect(r.urls).toEqual([]);
    }
  });
});

it("reports incomplete coverage at session-property, hostname and identified-user limits", async () => {
  for (const [endpoint, n, row] of [
    ["session-data/properties", 500, { propertyName: "plan", total: 1 }],
    ["metrics?limit=500&type=hostname", 500, { x: "www.example.com", y: 1 }],
    ["metrics?limit=10000&type=distinctId", 10000, { x: "id", y: 1 }],
  ] as const) {
    const r = await cli(["privacy", "--json"], { override: {
      [`GET /api/websites/:id/${endpoint} [1582h..0h]`]: { status: 200, body: Array(n).fill(row) },
    } });
    expect(r.json().data, endpoint).toMatchObject({ complete: false, findings: expect.arrayContaining([expect.objectContaining({ code: "privacy_incomplete" })]) });
  }
});
