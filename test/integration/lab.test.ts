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
const shop = (extra: Record<string, unknown> = {}) => ({ websites: { shop: { id: lab?.websites.shop, hostnames: ["www.example.com"], timezone: "UTC", ...extra } } });

describe.skipIf(!lab)(`integration: the built CLI against Umami ${lab?.version ?? "(no lab)"}`, () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "umami-harness-it-"));
    writeFileSync(join(dir, "package.json"), "{}\n");
    // An admin API key, for the least-privilege checks (the lab's admin; never a real instance).
    const login = (await (await fetch(`${lab?.url}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: lab?.adminPassword }) })).json()) as { token: string };
    const key = (await (await fetch(`${lab?.url}/api/me/api-keys`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${login.token}` }, body: JSON.stringify({ name: "integration-admin" }) })).json()) as { key: string };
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
    for (const id of ["instance.reachable", "instance.is_umami", "instance.version", "credential.works", "credential.least_privilege", "website.readable", "data.arriving"]) expect(status(id), id).toBe("pass");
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
    expect((d.json().data as { checks: { id: string; status: string }[] }).checks.find((c) => c.id === "credential.least_privilege")?.status).toBe("pass");
  });
});
