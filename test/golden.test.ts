/**
 * Golden envelopes: every CLI case (golden/cases.json) on each recorded lab, text and --json, compared with
 * golden/<version>/<case>.{txt,json}. `UPDATE_GOLDEN=1` rewrites them; a diff in review is a contract change.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli/run.js";
import { ENVELOPE_SCHEMA, HARNESS_VERSION } from "../src/version.js";
import { labFetch, loadLab } from "./lab.js";

const HERE = import.meta.dirname;
const PROJECT = join(HERE, "fixtures", "project");
const PROJECT_ATTRIBUTION = join(HERE, "fixtures", "project-attribution");
const CASES = JSON.parse(readFileSync(join(HERE, "golden", "cases.json"), "utf8")) as { name: string; argv: string[] }[];
/** Cases run in the attribution project (privacy.profile "attribution", minCount 15): golden/<version>/attribution/. */
const ATTRIBUTION_CASES = JSON.parse(readFileSync(join(HERE, "golden", "cases-attribution.json"), "utf8")) as { name: string; argv: string[] }[];
const VERSIONS = ["3.4.1", "3.5.1"];
/** A sentinel credential: it must never appear in any output. */
export const SENTINEL_KEY = `umami_SENTINEL${"0123456789abcdefghijklmn"}`;
const UPDATE = process.env.UPDATE_GOLDEN === "1";

export async function runCase(version: string, argv: string[], cwd: string = PROJECT) {
  const lab = loadLab(version);
  const { fetch, calls } = labFetch(lab);
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runCli(argv, { env: { UMAMI_API_KEY: SENTINEL_KEY }, cwd, fetch, now: () => lab.now, sleep: async () => {}, stdout: (s) => void stdout.push(s), stderr: (s) => void stderr.push(s) });
  return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n"), calls };
}

const normalise = (s: string): string => s.replaceAll(HARNESS_VERSION, "<version>").replace(/"generatedAt": "[^"]+"/g, '"generatedAt": "<generatedAt>"');

function golden(file: string, actual: string): void {
  // A missing golden fails: writing it would make the test pass on whatever the code prints today.
  if (!UPDATE && !existsSync(file)) throw new Error(`no golden file ${file}: run UPDATE_GOLDEN=1 pnpm test, then review the new file`);
  if (UPDATE) {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, actual);
    return;
  }
  expect(actual).toBe(readFileSync(file, "utf8"));
}

async function check(version: string, name: string, argv: string[], cwd: string, dir: string): Promise<void> {
  const text = await runCase(version, argv, cwd);
  const json = await runCase(version, [...argv, "--json"], cwd);
  for (const out of [text.stdout, text.stderr, json.stdout, json.stderr]) expect(out).not.toContain("SENTINEL");
  const env = JSON.parse(json.stdout) as { schema: string; ok: boolean; error?: { exitCode: number } };
  expect(env.schema).toBe(ENVELOPE_SCHEMA);
  expect(json.code).toBe(text.code);
  if (env.ok) {
    expect(json.stderr).toBe("");
    expect([0, 10]).toContain(json.code);
  } else {
    expect(env.error?.exitCode).toBe(json.code);
  }
  golden(join(dir, `${name}.txt`), normalise(`exit: ${text.code}\n--- stdout\n${text.stdout}\n--- stderr\n${text.stderr}\n`));
  golden(join(dir, `${name}.json`), `${normalise(json.stdout)}\n`);
}

describe.each(VERSIONS)("golden outputs on lab %s", (version) => {
  it.each(CASES)("$name", async ({ name, argv }) => check(version, name, argv, PROJECT, join(HERE, "golden", version)));
});

describe.each(VERSIONS)("golden outputs on lab %s, attribution profile", (version) => {
  it.each(ATTRIBUTION_CASES)("$name", async ({ name, argv }) => check(version, name, argv, PROJECT_ATTRIBUTION, join(HERE, "golden", version, "attribution")));

  it("every affected answer is flagged, its small counts withheld, and the strict refusals still hold", async () => {
    const env = async (argv: string[]) => JSON.parse((await runCase(version, [...argv, "--json"], PROJECT_ATTRIBUTION)).stdout) as { ok: boolean; privacy: { affected: boolean; profile: string }; data: { suppressed?: { minCount: number }; privacy?: { affected: boolean } }; error?: { code: string } };
    const goal = await env(["goal", "--path", "/pricing", "--referrer", "search.example"]);
    expect(goal.privacy).toMatchObject({ profile: "attribution", affected: true });
    expect(goal.data.suppressed?.minCount).toBe(15);
    expect(goal.data.privacy?.affected).toBe(true);
    expect((await env(["traffic"])).privacy.affected).toBe(false);
    expect((await env(["attribution", "--event", "signup_done"])).privacy.affected).toBe(true);
    for (const argv of [["events", "--event", "signup_done", "--utm-source", "x"], ["realtime", "--referrer", "x"]]) {
      const r = await runCase(version, argv, PROJECT_ATTRIBUTION);
      expect(r.code).toBe(5);
      expect(r.calls).toEqual([]);
    }
  });

  it("a channel under minCount is merged, never named", async () => {
    const a = JSON.parse((await runCase(version, ["attribution", "--path", "/pricing", "--model", "first-click", "--json"], PROJECT_ATTRIBUTION)).stdout) as { data: { dimensions: { rows: { name: string; sessions: number }[] }[] } };
    const rows = a.data.dimensions.flatMap((d) => d.rows);
    expect(rows.some((r) => r.name === "(fewer than 15 each)")).toBe(true);
    for (const r of rows) if (r.name !== "(fewer than 15 each)") expect(r.sessions).toBeGreaterThanOrEqual(15);
  });
});

describe("attribution under strict", () => {
  it.each(VERSIONS)("lab %s: refused before any request, the fix quotes the sentence", async (version) => {
    const r = await runCase(version, ["attribution", "--event", "signup_done"]);
    expect(r.code).toBe(5);
    expect(r.calls).toEqual([]);
    expect(JSON.parse((await runCase(version, ["attribution", "--event", "signup_done", "--json"])).stdout).error.code).toBe("PROFILE_REQUIRED");
    expect(r.stderr).toContain("I understand that attribution joins conversions to how visitors arrived, and that this may need consent.");
  });
});

describe.each(VERSIONS)("the lab %s still produces every privacy trigger", (version) => {
  it("privacy reports every finding code", async () => {
    const { stdout } = await runCase(version, ["privacy", "--json"]);
    const codes = (JSON.parse(stdout) as { data: { findings: { code: string }[] } }).data.findings.map((f) => f.code);
    for (const c of ["identified_sessions", "session_properties", "identifier_event_properties", "acquisition_event_properties", "recorder_enabled", "non_production_hostnames"]) expect(codes).toContain(c);
  });

  it("a personal-looking value is withheld, and rare journeys are withheld", async () => {
    const values = JSON.parse((await runCase(version, ["events", "--event", "signup_done", "--values", "--json"])).stdout) as { data: { properties: { name: string; values?: { value: string }[] }[] } };
    expect(values.data.properties.find((p) => p.name === "source")?.values?.map((v) => v.value)).toContain("(withheld)");
    expect(JSON.stringify(values)).not.toContain("someone@example.com");
    const j = JSON.parse((await runCase(version, ["journeys", "--json"])).stdout) as { data: { withheld: { journeys: number } } };
    expect(j.data.withheld.journeys).toBeGreaterThan(0);
  });

  it("a refused segment, a filtered event command and a bad option make no request", async () => {
    for (const argv of [["traffic", "--segment", "One visitor"], ["events", "--referrer", "search.example"], ["realtime", "--segment", "France"], ["sources", "--by", "city"]]) {
      const r = await runCase(version, argv);
      expect(r.calls.filter((c) => !c.key.includes("/segments"))).toEqual([]);
      expect(r.code).not.toBe(0);
    }
  });
});

/**
 * Umami reads every filter value with `^(eq|neq|s|ns|c|dnc|re|nre|t|f|gt|lt|gte|lte|bf|af)\.(.*)$` (src/lib/params.ts,
 * 3.4.0 to 3.5.1): a bare value starting with one of those labels (a hostname `c.example.com`) is read as an operator.
 * Every filter value the harness sends must carry its operator.
 */
describe("every filter value sent carries an operator prefix", () => {
  const FILTERS = new Set(["hostname", "path", "referrer", "utmSource", "utmMedium", "utmCampaign", "utmContent", "utmTerm", "title", "country", "device", "browser", "os", "language"]);
  const OPERATOR = /^(eq|neq|c|dnc|re|nre)\./;
  it.each([...CASES.map((c) => ({ ...c, cwd: PROJECT })), ...ATTRIBUTION_CASES.map((c) => ({ ...c, cwd: PROJECT_ATTRIBUTION }))])("$name", async ({ argv, cwd }) => {
    const { calls } = await runCase("3.5.1", argv, cwd);
    for (const c of calls) {
      for (const [k, v] of new URL(c.url).searchParams) if (FILTERS.has(k.replace(/\d+$/, ""))) expect(v, `${k} in ${c.key}`).toMatch(OPERATOR);
    }
  });
});
