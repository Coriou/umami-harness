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
const CASES = JSON.parse(readFileSync(join(HERE, "golden", "cases.json"), "utf8")) as { name: string; argv: string[] }[];
const VERSIONS = ["3.4.1", "3.5.1"];
/** A sentinel credential: it must never appear in any output. */
export const SENTINEL_KEY = `umami_SENTINEL${"0123456789abcdefghijklmn"}`;
const UPDATE = process.env.UPDATE_GOLDEN === "1";

export async function runCase(version: string, argv: string[]) {
  const lab = loadLab(version);
  const { fetch, calls } = labFetch(lab);
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runCli(argv, { env: { UMAMI_API_KEY: SENTINEL_KEY }, cwd: PROJECT, fetch, now: () => lab.now, sleep: async () => {}, stdout: (s) => void stdout.push(s), stderr: (s) => void stderr.push(s) });
  return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n"), calls };
}

const normalise = (s: string): string => s.replaceAll(HARNESS_VERSION, "<version>").replace(/"generatedAt": "[^"]+"/g, '"generatedAt": "<generatedAt>"');

function golden(file: string, actual: string): void {
  if (UPDATE || !existsSync(file)) {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, actual);
    return;
  }
  expect(actual).toBe(readFileSync(file, "utf8"));
}

describe.each(VERSIONS)("golden outputs on lab %s", (version) => {
  it.each(CASES)("$name", async ({ name, argv }) => {
    const text = await runCase(version, argv);
    const json = await runCase(version, [...argv, "--json"]);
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
    golden(join(HERE, "golden", version, `${name}.txt`), normalise(`exit: ${text.code}\n--- stdout\n${text.stdout}\n--- stderr\n${text.stderr}\n`));
    golden(join(HERE, "golden", version, `${name}.json`), `${normalise(json.stdout)}\n`);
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
