#!/usr/bin/env node
/**
 * Record a lab fixture: run every golden case through the BUILT CLI against a seeded local lab, with a fetch that
 * records each answer, and write test/fixtures/lab-<version>.json. The cases: test/golden/cases.json in
 * test/fixtures/project (strict), and test/golden/cases-attribution.json in test/fixtures/project-attribution.
 *
 *   pnpm build
 *   node scripts/lab/record.mjs --lab <seed output file> [--now ISO]
 *
 * The lab file is what scripts/lab/seed.mjs wrote (url, version, the agent key…); keep it outside the repository.
 * The recording uses the agent key. Secrets never reach the fixture: /api/me's echoed token becomes a sentinel, and
 * the recording fails if any secret of the lab file still appears in it. Only ever point this at a local lab.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const ROOT = new URL("../../", import.meta.url);
const ME_TOKEN_SENTINEL = "SENTINEL-ECHOED-BEARER-0123456789";
const LAB_WEBSITE = "11111111-2222-4333-8444-555555555555";

const { values } = parseArgs({ options: { lab: { type: "string" }, now: { type: "string" } } });
if (!values.lab) throw new Error("usage: node scripts/lab/record.mjs --lab <seed output file> [--now ISO]");
const lab = JSON.parse(readFileSync(values.lab, "utf8"));
const host = new URL(lab.url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing to record from ${host}: labs are local`);
const NOW = values.now ? Date.parse(values.now) : Math.floor(Date.now() / 60_000) * 60_000;

/** The lookup key of a request (test/lab.ts fixtureKey). */
function fixtureKey(method, url, now) {
  const u = new URL(url);
  const q = new URLSearchParams(u.search);
  const start = q.get("startAt");
  const end = q.get("endAt");
  q.delete("startAt");
  q.delete("endAt");
  const rest = [...q.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("&");
  const range = start ? ` [${Math.round((now - Number(start)) / 3_600_000)}h..${Math.round((now - Number(end)) / 3_600_000)}h]` : "";
  return `${method} ${u.pathname.split(LAB_WEBSITE).join(":id")}${rest ? `?${rest}` : ""}${range}`;
}

const responses = {};
const recordingFetch = async (url, init = {}) => {
  const res = await fetch(url, init);
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  const path = new URL(url).pathname;
  if (path === "/api/me" && body && typeof body === "object" && typeof body.token === "string") body = { ...body, token: ME_TOKEN_SENTINEL };
  responses[fixtureKey(init.method ?? "GET", String(url), NOW)] = { status: res.status, body };
  return new Response(text, { status: res.status, headers: res.headers });
};

const { runCli } = await import(new URL("dist/cli/run.js", ROOT));
const SETS = [
  { cases: "test/golden/cases.json", project: "test/fixtures/project/" },
  { cases: "test/golden/cases-attribution.json", project: "test/fixtures/project-attribution/" },
];
const env = { UMAMI_API_KEY: lab.agentKey };
let failed = 0;
const dirs = [];
try {
  for (const set of SETS) {
    const cases = JSON.parse(readFileSync(new URL(set.cases, ROOT), "utf8"));
    const dir = mkdtempSync(join(tmpdir(), "umami-harness-record-"));
    dirs.push(dir);
    cpSync(new URL(set.project, ROOT), dir, { recursive: true });
    const configFile = join(dir, "umami-harness.config.json");
    const config = JSON.parse(readFileSync(configFile, "utf8"));
    config.instance = { url: lab.url };
    writeFileSync(configFile, JSON.stringify(config, null, 2));
    for (const c of cases) {
      for (const json of [false, true]) {
        const out = [];
        const code = await runCli([...c.argv, ...(json ? ["--json"] : [])], { env, cwd: dir, fetch: recordingFetch, now: () => NOW, sleep: async () => {}, stdout: (s) => out.push(s), stderr: (s) => out.push(s) });
        if (code === 1) {
          failed++;
          process.stderr.write(`${c.name}: internal error\n${out.join("\n")}\n`);
        }
      }
      process.stderr.write(`recorded ${c.name}\n`);
    }
  }
  // Version detection's fallback probe (a lab with telemetry answers the version first, so the CLI never asks it).
  await recordingFetch(`${lab.url}/api/config`, { method: "GET", redirect: "manual" });
  const fixture = { version: lab.version, recordedAt: new Date(NOW).toISOString(), now: NOW, responses: Object.fromEntries(Object.entries(responses).sort(([a], [b]) => a.localeCompare(b))) };
  const text = `${JSON.stringify(fixture, null, 1)}\n`;
  for (const secret of [lab.agentKey, lab.agentPassword, lab.adminPassword].filter((s) => typeof s === "string" && s.length >= 6)) {
    if (text.includes(secret)) throw new Error("a lab secret would be written to the fixture: refusing");
  }
  const file = new URL(`test/fixtures/lab-${lab.version}.json`, ROOT);
  writeFileSync(file, text);
  process.stderr.write(`wrote ${file.pathname}: ${Object.keys(responses).length} responses${failed ? `, ${failed} INTERNAL ERRORS` : ""}\n`);
  if (failed) process.exitCode = 1;
} finally {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
}
