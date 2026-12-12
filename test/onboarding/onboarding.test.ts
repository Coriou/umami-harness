import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/run.js";
import { nodeTooOld } from "../../src/cli/node.js";
import { detectProject, instanceOfScript } from "../../src/onboarding/detect.js";
import { isGitTracked } from "../../src/config/paths.js";
import { isGitIgnored, renderDoctor, runDoctor } from "../../src/onboarding/doctor.js";
import { projectRoot, websiteKey } from "../../src/onboarding/init.js";
import { NPX_COMMAND, RELEASE_URL, harnessScript, indentOf, packageManager, readPackageJson, runCommand, setScript } from "../../src/onboarding/package-json.js";
import { BEGIN, END, defaultTarget, installSkill, renderTemplate, targetPath } from "../../src/onboarding/skill.js";
import { routed } from "../helpers.js";
import { proofsFile, recordProof } from "../../src/config/proofs.js";

const SITE = "11111111-2222-4333-8444-555555555555";
const OTHER = "22222222-3333-4444-8555-666666666666";
const KEY = `umami_${"a".repeat(32)}`;
const NOW = Date.parse("2026-12-11T18:00:00Z");
const URL_ = "https://umami.invalid";

// git (isGitIgnored asks it) must not read this machine's global or system ignore files.
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "umami-harness-onboarding-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const write = (rel: string, text: string): string => {
  const p = join(dir, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, text);
  return p;
};
const config = (extra: Record<string, unknown> = {}, site: Record<string, unknown> = {}): void =>
  void write("umami-harness.config.json", JSON.stringify({ version: 1, instance: { url: URL_ }, websites: { shop: { id: SITE, hostnames: ["www.example.com"], ...site } }, ...extra }));

interface StubOptions {
  me?: { username: string; role: string; isAdmin?: boolean } | 401;
  websites?: { id: string; name?: string; domain?: string }[] | 401 | 500;
  websitesCount?: number;
  readable?: string[];
  hosts?: { x: string; y: number }[] | 500;
  endDate?: string | null;
  pageviews?: number | 500;
  heartbeat?: { status: number; body: unknown } | Error;
  telemetry?: string;
}
/** A self-hosted Umami answering the requests doctor and init make. */
function stub(o: StubOptions = {}) {
  return routed((u) => {
    const p = u.pathname;
    if (p === "/api/heartbeat") {
      if (o.heartbeat instanceof Error) throw o.heartbeat;
      return o.heartbeat ?? { status: 200, body: { ok: true } };
    }
    if (p === "/api/scripts/telemetry") return { status: 200, body: o.telemetry ?? "x('https://i.umami.is/a.png?v=3.5.1')" };
    if (p === "/api/config") return { status: 404, body: "<!DOCTYPE html><html></html>" };
    if (p === "/api/me") {
      if (o.me === 401) return { status: 401, body: { error: "Unauthorized" } };
      return { status: 200, body: { user: o.me ?? { username: "agent", role: "view-only", isAdmin: false } } };
    }
    if (p === "/api/auth/login") return { status: 200, body: { token: "tok-SECRET-0123456789", user: { username: "agent" } } };
    if (p === "/api/websites") {
      if (o.websites === 401) return { status: 401, body: { error: "Unauthorized" } };
      if (o.websites === 500) return { status: 500, body: { error: "boom" } };
      const data = o.websites ?? [{ id: SITE, name: "Shop", domain: "www.example.com" }];
      return { status: 200, body: { data, count: o.websitesCount ?? data.length } };
    }
    const m = /^\/api\/websites\/([^/]+)\/(\w+)$/.exec(p);
    if (m) {
      if (!(o.readable ?? [SITE]).includes(m[1] as string)) return { status: 401, body: { error: "Unauthorized" } };
      if (m[2] === "daterange") return { status: 200, body: o.endDate === null ? {} : { startDate: "2026-10-01T00:00:00Z", endDate: o.endDate ?? "2026-12-11T17:00:00Z" } };
      if (m[2] === "metrics") return o.hosts === 500 ? { status: 500, body: { error: "boom" } } : { status: 200, body: o.hosts ?? [{ x: "www.example.com", y: 12 }] };
      if (m[2] === "stats") return o.pageviews === 500 ? { status: 500, body: { error: "boom" } } : { status: 200, body: { pageviews: o.pageviews ?? 7, visitors: 1, visits: 1, bounces: 0, totaltime: 0 } };
    }
    return null;
  });
}

async function cli(argv: string[], o: { fetch?: typeof fetch; env?: Record<string, string>; prompt?: (q: string, d?: string) => Promise<string>; cwd?: string } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    env: { HOME: dir, ...o.env }, cwd: o.cwd ?? dir, now: () => NOW, sleep: async () => {}, ...(o.fetch ? { fetch: o.fetch } : {}),
    ...(o.prompt ? { prompt: o.prompt } : {}),
    stdout: (s) => void out.push(s), stderr: (s) => void err.push(s),
  });
  const text = out.join("\n");
  return { code, text, err: err.join("\n"), all: `${text}\n${err.join("\n")}`, json: () => JSON.parse(text) };
}
const check = (data: { checks: { id: string; status: string; website?: string }[] }, id: string) => data.checks.find((c) => c.id === id);

/* ------------------------------------------------------------------ node */

describe("nodeTooOld", () => {
  it("refuses Node older than 24, accepts 24 and newer", () => {
    expect(nodeTooOld("20.19.0")).toMatch(/20\.19\.0/);
    expect(nodeTooOld("21.9.9")).not.toBeNull();
    expect(nodeTooOld("22.0.0")).toBeNull();
    expect(nodeTooOld("24.0.0")).toBeNull();
    expect(nodeTooOld("25.2.1")).toBeNull();
  });
});

/* ------------------------------------------------------------------ detect */

describe("detectProject", () => {
  it("finds the website id, the instance and the variable names (never their values), with file:line", () => {
    write("src/app/layout.tsx", `export default 1;\n<script defer src="https://stats.example.com/umami/script.js" data-website-id="${SITE.toUpperCase()}"></script>\n`);
    write(".env.local", "FOO=1\nexport NEXT_PUBLIC_UMAMI_WEBSITE_ID=secret-value\n");
    write("node_modules/x/index.js", `data-website-id="${OTHER}"`);
    write(".hidden/a.html", `data-website-id="${OTHER}"`);
    const r = detectProject(dir);
    expect(r.found).toEqual([
      { kind: "env_name", value: "NEXT_PUBLIC_UMAMI_WEBSITE_ID", source: ".env.local:2" },
      { kind: "website_id", value: SITE, source: join("src", "app", "layout.tsx") + ":2" },
      { kind: "script", value: "https://stats.example.com/umami", source: join("src", "app", "layout.tsx") + ":2" },
    ]);
    expect(JSON.stringify(r)).not.toContain("secret-value");
  });

  it("Umami Cloud's script is 'cloud'; a script without data-website-id or 'umami' is ignored; the file cap truncates", () => {
    write("a.html", `<script src="https://cloud.umami.is/script.js" data-website-id="${SITE}"></script>`);
    write("b.html", `<script src="https://cdn.example.com/lib.js"></script>`);
    write("big.js", "x".repeat(600 * 1024));
    expect(detectProject(dir).found.filter((d) => d.kind === "script").map((d) => d.value)).toEqual(["cloud"]);
    expect(detectProject(dir, { maxFiles: 1 })).toMatchObject({ scanned: 1, truncated: true });
    expect(instanceOfScript("not a url")).toBeNull();
    expect(instanceOfScript("https://u.example.com/script.js")).toBe("https://u.example.com");
  });

  it("an unreadable directory is skipped", () => {
    expect(detectProject(join(dir, "missing")).found).toEqual([]);
  });
});

/* ------------------------------------------------------------------ package.json */

describe("package.json", () => {
  it("adds the script keeping indentation, key order and line endings; kept / replaced / unchanged", () => {
    write("package.json", '{\r\n    "name": "x",\r\n    "scripts": {\r\n        "dev": "next dev"\r\n    }\r\n}\r\n');
    const p = readPackageJson(dir);
    expect(p).not.toBeNull();
    if (!p) return;
    expect(setScript(p, "umami", NPX_COMMAND(), false)).toBe("added");
    const text = readFileSync(join(dir, "package.json"), "utf8");
    expect(text).toContain('\r\n        "umami": "npx --yes --package=https://github.com/Coriou/umami-harness/releases/download/v0.2.2/umami-harness-0.2.2.tgz -- umami-harness"');
    expect(text.indexOf('"dev"')).toBeLessThan(text.indexOf('"umami"'));
    const again = readPackageJson(dir);
    if (!again) return;
    expect(setScript(again, "umami", NPX_COMMAND(), false)).toBe("unchanged");
    expect(setScript(again, "umami", "something else", false)).toBe("kept");
    expect(setScript(again, "umami", "something else", true)).toBe("replaced");
    expect(RELEASE_URL("1.2.3")).toBe("https://github.com/Coriou/umami-harness/releases/download/v1.2.3/umami-harness-1.2.3.tgz");
    expect(indentOf("{\n\t\"a\": 1\n}")).toBe("\t");
    expect(indentOf("{}")).toBe(2);
  });

  it("the run command follows the package manager, the script, or falls back to npx", () => {
    expect(runCommand(dir)).toBe(NPX_COMMAND());
    write("package.json", JSON.stringify({ scripts: { analytics: NPX_COMMAND() } }));
    expect(harnessScript(readPackageJson(dir))).toBe("analytics");
    expect(runCommand(dir)).toBe("npm run --silent analytics --");
    write("pnpm-lock.yaml", "");
    expect(packageManager(dir)).toBe("pnpm");
    expect(runCommand(dir)).toBe("pnpm --silent analytics");
    rmSync(join(dir, "pnpm-lock.yaml"));
    write("yarn.lock", "");
    expect(runCommand(dir)).toBe("yarn --silent analytics");
    rmSync(join(dir, "yarn.lock"));
    write("bun.lock", "");
    expect(runCommand(dir)).toBe("bun run --silent analytics");
    write("package.json", JSON.stringify({ devDependencies: { "umami-harness": "^0.1.0" }, scripts: { umami: "umami-harness" } }));
    expect(harnessScript(readPackageJson(dir))).toBe("umami");
  });

  it("an unreadable package.json is null", () => {
    write("package.json", "{ not json");
    expect(readPackageJson(dir)).toBeNull();
    expect(readPackageJson(join(dir, "none"))).toBeNull();
  });
});

/* ------------------------------------------------------------------ skill */

describe("skill", () => {
  it("renders the version and the run command; no placeholder survives", () => {
    const s = renderTemplate("skill/SKILL.md", "npm run --silent umami --");
    expect(s).toContain('umami-harness-version: "0.2.2"');
    expect(s).toContain("npm run --silent umami -- <command>");
    expect(s).not.toMatch(/\{\{\w+\}\}/);
    expect(renderTemplate("agents-snippet.md", "X")).not.toMatch(/\{\{\w+\}\}/);
  });

  it("writes, leaves unchanged, refuses a foreign file without --force", () => {
    expect(installSkill({ target: "claude", root: dir, run: "R" })).toEqual({ path: targetPath("claude", dir), action: "created" });
    expect(installSkill({ target: "claude", root: dir, run: "R" }).action).toBe("unchanged");
    expect(installSkill({ target: "claude", root: dir, run: "R2" }).action).toBe("updated");
    write(".agents/skills/umami-harness/SKILL.md", "mine\n");
    expect(() => installSkill({ target: "agents", root: dir, run: "R" })).toThrow(/not written by umami-harness/);
    expect(installSkill({ target: "agents", root: dir, run: "R", force: true }).action).toBe("updated");
  });

  it("the AGENTS.md block: inserted after existing text, replaced in place, half markers refused", () => {
    write("CLAUDE.md", "# Project\n\nRules.");
    expect(targetPath("agents-md", dir)).toBe("CLAUDE.md");
    expect(defaultTarget(dir)).toBe("agents-md");
    expect(installSkill({ target: "agents-md", root: dir, run: "R" }).action).toBe("inserted");
    const once = readFileSync(join(dir, "CLAUDE.md"), "utf8");
    expect(once.startsWith("# Project\n\nRules.\n\n<!-- umami-harness:begin -->")).toBe(true);
    expect(installSkill({ target: "agents-md", root: dir, run: "R" }).action).toBe("unchanged");
    expect(installSkill({ target: "agents-md", root: dir, run: "R2" }).action).toBe("updated");
    const twice = readFileSync(join(dir, "CLAUDE.md"), "utf8");
    expect(twice.split(BEGIN)).toHaveLength(2);
    expect(twice).toContain("`R2 <command> [--json]`");
    write("NOTES.md", `x\n${BEGIN}\n`);
    expect(() => installSkill({ target: "agents-md", root: dir, run: "R", file: "NOTES.md" })).toThrow(/only one of the umami-harness markers/);
    expect(installSkill({ target: "agents-md", root: dir, run: "R", file: "NOTES.md", force: true }).action).toBe("inserted");
    expect(installSkill({ target: "agents-md", root: dir, run: "R", file: "docs/AGENTS.md" }).action).toBe("created");
    expect(readFileSync(join(dir, "docs/AGENTS.md"), "utf8")).toContain(END);
  });

  it("defaultTarget follows what the project already has", () => {
    expect(defaultTarget(dir)).toBeNull();
    mkdirSync(join(dir, ".agents"));
    expect(defaultTarget(dir)).toBe("agents");
    mkdirSync(join(dir, ".claude"));
    expect(defaultTarget(dir)).toBe("claude");
  });
});

describe("install-skill command", () => {
  it("installs, and says how agents run the harness", async () => {
    write("package.json", "{}");
    const r = await cli(["install-skill", "claude"]);
    expect(r.code).toBe(0);
    expect(r.text).toContain("agents run: npx --yes --package=");
    expect(existsSync(join(dir, ".claude/skills/umami-harness/SKILL.md"))).toBe(true);
    const md = await cli(["install-skill", "agents-md", "AGENTS.md", "--json"]);
    expect(md.json().data.file).toEqual({ path: "AGENTS.md", action: "created" });
  });

  it("refuses a missing or unknown target, and a FILE on another target", async () => {
    expect((await cli(["install-skill"])).code).toBe(2);
    expect((await cli(["install-skill", "cursor"])).err).toContain('unknown target "cursor"');
    expect((await cli(["install-skill", "claude", "X.md"])).err).toContain("only agents-md takes a FILE");
    expect((await cli(["install-skill", "agents-md", "a", "b"])).code).toBe(2);
  });
});

/* ------------------------------------------------------------------ doctor */

describe("doctor", () => {
  it("no config: one failing check with the fix, the rest skipped; exit 10; valid JSON", async () => {
    const r = await cli(["doctor", "--json"]);
    expect(r.code).toBe(10);
    const d = r.json();
    expect(d.ok).toBe(true);
    expect(check(d.data, "config.found")).toMatchObject({ status: "fail" });
    expect(d.data.summary).toMatchObject({ fail: 1, pass: 1 });
    expect(d.data.checks.filter((c: { status: string }) => c.status === "skip").length).toBe(16);
  });

  it("all good: ready, exit 0, the credential never printed", async () => {
    config();
    write(".env", `UMAMI_API_KEY=${KEY}\n`);
    write(".gitignore", "node_modules\n.env\n");
    mkdirSync(join(dir, ".git"));
    const r = await cli(["doctor"], { fetch: stub().fetch });
    expect(r.code).toBe(0);
    expect(r.text).toContain("✓ credential.least_privilege");
    expect(r.text).toContain("✓ dotenv.ignored: .env is git-ignored");
    expect(r.text).toContain("✓ data.arriving [shop]: last event 1 h ago; 7 production pageview(s) in 24 h");
    expect(r.text).toMatch(/\nready: 16 passed, 0 warnings, 0 failed, 2 skipped$/);
    expect(r.all).not.toContain(KEY);
  });

  it("a dotenv file git tracks fails dotenv.ignored, even when a .gitignore line covers it", async () => {
    config();
    write(".env", `UMAMI_API_KEY=${KEY}\n`);
    execFileSync("git", ["-C", dir, "init", "-q"]);
    execFileSync("git", ["-C", dir, "add", ".env"]);
    write(".gitignore", ".env\n");
    const r = await cli(["doctor", "--json"], { fetch: stub().fetch });
    expect(check(r.json().data, "dotenv.ignored")).toMatchObject({ status: "fail", message: expect.stringContaining("TRACKED by git") });
    expect(r.code).toBe(10);
    expect(r.all).not.toContain(KEY);
  });

  it("a dotenv file holding the key and not git-ignored fails dotenv.ignored (NOT READY), with the line to add", async () => {
    config();
    write(".env", `UMAMI_API_KEY=${KEY}\n`);
    execFileSync("git", ["-C", dir, "init", "-q"]);
    const r = await cli(["doctor", "--json", "--offline"]);
    expect(check(r.json().data, "dotenv.ignored")).toMatchObject({ status: "fail", message: expect.stringContaining("not covered by a .gitignore"), fix: expect.stringContaining('add ".env" to') });
    expect(r.code).toBe(10);
    expect(r.all).not.toContain(KEY);
  });

  it("a dotenv problem is a failed check with its fix, never an abort: the other checks still run (0.2.1)", async () => {
    // A worktree-style .env linked outside the project and every checkout of its repository.
    const outside = mkdtempSync(join(tmpdir(), "uh-outside-"));
    try {
      writeFileSync(join(outside, "secrets.env"), `UMAMI_API_KEY=${KEY}\n`);
      config();
      mkdirSync(join(dir, ".git"));
      symlinkSync(join(outside, "secrets.env"), join(dir, ".env"));
      const r = await cli(["doctor", "--json"], { env: { UMAMI_API_KEY: KEY }, fetch: stub().fetch });
      expect(r.code).toBe(10);
      const d = r.json().data;
      expect(check(d, "dotenv.ignored")).toMatchObject({ status: "fail", message: expect.stringContaining("outside the project"), fix: expect.stringContaining("--dotenv") });
      // The environment's key still counts, and the instance checks still ran.
      expect(check(d, "credential.present")).toMatchObject({ status: "pass", message: "UMAMI_API_KEY from the environment" });
      expect(check(d, "credential.works")).toMatchObject({ status: "pass" });
      expect(d.summary.fail).toBe(1);
      expect(r.all).not.toContain(KEY);
      // A dotenv path that cannot be read as a file (a directory): the same.
      rmSync(join(dir, ".env"));
      mkdirSync(join(dir, ".env"));
      const dirEnv = await cli(["doctor", "--json", "--offline"]);
      expect(dirEnv.code).toBe(10);
      expect(check(dirEnv.json().data, "dotenv.ignored")).toMatchObject({ status: "fail", message: expect.stringContaining(".env") });
      expect(check(dirEnv.json().data, "credential.present")).toMatchObject({ status: "fail", message: expect.stringContaining("see dotenv.ignored") });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("a dotenv directory is a config error with a fix in every command, never an internal error (0.2.1)", async () => {
    config();
    mkdirSync(join(dir, ".env"));
    for (const argv of [["traffic"], ["status"], ["goal", "--path", "/pricing"], ["traffic", "--dotenv", ".env"]]) {
      const r = await cli(argv, { env: { UMAMI_API_KEY: KEY }, fetch: stub().fetch });
      expect(r.code, argv.join(" ")).toBe(3);
      expect(r.err, argv.join(" ")).toMatch(/umami-harness: config: .*\.env[\s\S]*\n {2}fix: /);
      expect(r.err).not.toContain("internal");
    }
  });

  it("instance.tls warns on plain http to another host (the key crosses the network in clear), not on https or loopback", async () => {
    const env = { UMAMI_API_KEY: KEY };
    const tls = async (url: string) => {
      write("umami-harness.config.json", JSON.stringify({ version: 1, instance: { url }, websites: { shop: { id: SITE, hostnames: ["www.example.com"] } } }));
      return check((await cli(["doctor", "--json", "--offline"], { env })).json().data, "instance.tls");
    };
    expect(await tls("http://umami.example.com")).toMatchObject({ status: "warn", message: expect.stringContaining("unencrypted"), fix: expect.stringContaining("https://") });
    expect(await tls("http://10.0.0.5:3000")).toMatchObject({ status: "warn" });
    expect(await tls("https://umami.example.com")).toMatchObject({ status: "pass" });
    for (const url of ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000", "http://umami.localhost"]) expect(await tls(url)).toMatchObject({ status: "pass" });
  });

  it("least privilege passes only on a complete, reliable listing: never on a failed one, a partial one or 3.4.x", async () => {
    config();
    const env = { UMAMI_API_KEY: KEY };
    const lp = async (o: Parameters<typeof stub>[0]) => check((await cli(["doctor", "--json"], { env, fetch: stub(o).fetch })).json().data, "credential.least_privilege");
    // A pass is a pass: no "provision check" in it, which would read as a step still to do (it needs the admin password).
    expect(await lp({})).toMatchObject({ status: "pass", message: expect.stringContaining("a complete listing on Umami 3.5+") });
    expect(await lp({})).not.toMatchObject({ message: expect.stringContaining("provision check") });
    expect(await lp({ websites: 500 })).toMatchObject({ status: "warn", message: expect.stringContaining("could not be read") });
    expect(await lp({ websitesCount: 150 })).toMatchObject({ status: "warn", message: expect.stringContaining("lists 1 of 150") });
    expect(await lp({ telemetry: "x('https://i.umami.is/a.png?v=3.4.1')", websites: [] })).toMatchObject({ status: "warn", message: expect.stringContaining("lower bound"), fix: expect.stringContaining("provision check") });
  });

  it("after a verified provision, doctor says plainly ready: a probed >=3.5.0 is reliable, a recorded proof covers 3.4.x (GLOBAL-C S2)", async () => {
    config();
    const cache = mkdtempSync(join(tmpdir(), "uh-proof-"));
    const env = { UMAMI_API_KEY: KEY, UMAMI_HARNESS_TOKEN_CACHE: join(cache, "tokens.json") };
    const run = async (o: Parameters<typeof stub>[0]) => (await cli(["doctor", "--json"], { env, fetch: stub({ hosts: [{ x: "www.example.com", y: 12 }], ...o }).fetch })).json().data;
    // Telemetry off on 3.5.x: version info, least privilege proven by the listing itself.
    const off = await run({ telemetry: "" });
    expect(check(off, "instance.version")).toMatchObject({ status: "info" });
    expect(check(off, "credential.least_privilege")).toMatchObject({ status: "pass" });
    expect(off.summary).toMatchObject({ warn: 0, fail: 0, info: 1 });
    expect(renderDoctor(off)).toMatch(/^ready: /m);
    // 3.4.x: the key alone cannot prove it; a provision check recorded for this instance, user and websites can.
    const v341 = { telemetry: "x('https://i.umami.is/a.png?v=3.4.1')" };
    expect(check(await run(v341), "credential.least_privilege")).toMatchObject({ status: "warn" });
    recordProof(proofsFile(join(cache, "tokens.json")), { baseUrl: URL_, username: "agent", websiteIds: [SITE.toUpperCase()], at: NOW });
    expect(check(await run(v341), "credential.least_privilege")).toMatchObject({ status: "pass", message: expect.stringContaining(`proven by provision check on ${new Date(NOW).toISOString().slice(0, 10)}`) });
    // Another user, or another set of websites, is not covered.
    expect(check(await run({ ...v341, me: { username: "other", role: "view-only" } }), "credential.least_privilege")).toMatchObject({ status: "warn" });
    rmSync(cache, { recursive: true, force: true });
  });

  it("an admin's key fails least privilege; --fail-on warn turns warnings into exit 10", async () => {
    config();
    const env = { UMAMI_API_KEY: KEY };
    const admin = await cli(["doctor", "--json"], { env, fetch: stub({ me: { username: "admin", role: "admin", isAdmin: true } }).fetch });
    expect(admin.code).toBe(10);
    expect(check(admin.json().data, "credential.least_privilege")).toMatchObject({ status: "fail" });
    const wide = await cli(["doctor", "--json"], { env, fetch: stub({ me: { username: "u", role: "user" }, websites: [{ id: SITE }, { id: OTHER, name: "Blog" }] }).fetch });
    expect(wide.code).toBe(0);
    expect(check(wide.json().data, "credential.least_privilege")).toMatchObject({ status: "warn", message: expect.stringMatching(/global role is "user".*beyond the configured ones \(Blog\)/) });
    expect((await cli(["doctor", "--fail-on", "warn"], { env, fetch: stub({ me: { username: "u", role: "user" } }).fetch })).code).toBe(10);
    expect((await cli(["doctor", "--fail-on", "error"])).code).toBe(2);
  });

  it("a website the key cannot see: the fix lists what the key can see", async () => {
    config({}, { id: OTHER });
    const r = await cli(["doctor"], { env: { UMAMI_API_KEY: KEY }, fetch: stub().fetch });
    expect(r.code).toBe(10);
    expect(r.text).toContain(`✗ website.readable [shop]: website "shop" (${OTHER}) is not readable`);
    expect(r.text).toContain(`the key's user can view: Shop (${SITE})`);
    expect(r.text).toContain("- data.arriving [shop]: not readable");
  });

  it("a refused key, a malformed key, no key", async () => {
    config();
    const refused = await cli(["doctor"], { env: { UMAMI_API_KEY: KEY }, fetch: stub({ me: 401 }).fetch });
    expect(refused.text).toContain("✗ credential.works");
    expect(refused.text).toContain("the key was revoked, mistyped, or belongs to another instance");
    const bad = await cli(["doctor"], { env: { UMAMI_API_KEY: "umami_short" }, fetch: stub().fetch });
    expect(bad.text).toContain("✗ credential.format");
    const none = await cli(["doctor", "--offline"]);
    expect(none.text).toContain("✗ credential.present: no credential: UMAMI_API_KEY is not set");
    expect(none.text).toContain("- instance.reachable: --offline");
  });

  it("the instance: unreachable, not Umami (HTML), JSON but not the heartbeat", async () => {
    config();
    const env = { UMAMI_API_KEY: KEY };
    const down = await cli(["doctor"], { env, fetch: stub({ heartbeat: Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }) }).fetch });
    expect(down.text).toContain("✗ instance.reachable");
    expect(down.text).toContain("- instance.is_umami: unreachable");
    const html = await cli(["doctor"], { env, fetch: stub({ heartbeat: { status: 404, body: "<!DOCTYPE html><html></html>" } }).fetch });
    expect(html.text).toContain("✗ instance.is_umami");
    expect(html.text).toContain("/api/heartbeat must print {\"ok\":true}");
    const other = await cli(["doctor"], { env, fetch: stub({ heartbeat: { status: 200, body: { status: "up" } } }).fetch });
    expect(other.text).toContain("answers JSON, but not Umami's heartbeat");
  });

  it("versions: older than the floor fails, newer than tested warns, hidden by telemetry is info (GLOBAL-C S2)", async () => {
    config();
    const env = { UMAMI_API_KEY: KEY };
    const old = await cli(["doctor"], { env, fetch: stub({ telemetry: "x('https://i.umami.is/a.png?v=3.3.2')" }).fetch });
    expect(old.text).toContain("✗ instance.version: Umami 3.3.2 is older than 3.4.0");
    const newer = await cli(["doctor"], { env, fetch: stub({ telemetry: "x('https://i.umami.is/a.png?v=3.9.0')" }).fetch });
    expect(newer.text).toContain("! instance.version: Umami 3.9.0 is newer than the newest tested");
    const probed = await cli(["doctor"], { env, fetch: stub({ telemetry: "" }).fetch });
    expect(probed.text).toMatch(/i instance\.version: Umami >=3\.5\.0 \(telemetry is off, so the exact version is hidden/);
    expect(probed.text).not.toMatch(/fix: nothing to do/);
  });

  it("hostnames and data: none configured, silent, others, no data, stale, no production pageview, read errors", async () => {
    const env = { UMAMI_API_KEY: KEY };
    config({}, { hostnames: undefined });
    let r = await cli(["doctor"], { env, fetch: stub({ hosts: [{ x: "localhost", y: 3 }] }).fetch });
    expect(r.text).toContain('! website.hostnames [shop]: no hostnames configured: every hostname counts; seen in 30 days: localhost (3)');
    expect(r.text).toContain("✓ data.arriving [shop]: last event 1 h ago");
    config();
    r = await cli(["doctor"], { env, fetch: stub({ hosts: [{ x: "example.com", y: 3 }], pageviews: 0 }).fetch });
    expect(r.text).toContain("www.example.com sent no visitor in 30 days (seen: example.com (3))");
    expect(r.text).toContain("! data.arriving [shop]: no pageview from www.example.com in 24 h");
    r = await cli(["doctor"], { env, fetch: stub({ hosts: [{ x: "www.example.com", y: 3 }, { x: "localhost", y: 1 }], endDate: null }).fetch });
    expect(r.text).toContain("other hostnames send to this website: localhost (1)");
    expect(r.text).toContain("! data.arriving [shop]: the website has no data yet");
    r = await cli(["doctor"], { env, fetch: stub({ hosts: 500, endDate: "2026-12-01T00:00:00Z" }).fetch });
    expect(r.text).toContain("! website.hostnames [shop]: could not list hostnames");
    expect(r.text).toContain("! data.arriving [shop]: the last event is 258 h old (staleHours: 24)");
    r = await cli(["doctor"], { env, fetch: stub({ pageviews: 500 }).fetch });
    expect(r.text).toContain("! data.arriving [shop]: could not read the last 24 h");
  });

  it("website.hostnames: a fix that points at the tracker tag ends with the project's tracker hint", async () => {
    const env = { UMAMI_API_KEY: KEY };
    config({}, { fixHints: { tracker: "the tag is in layout.tsx" } });
    for (const hosts of [[{ x: "www.example.com", y: 3 }, { x: "localhost", y: 1 }], [{ x: "example.com", y: 3 }]]) {
      const r = await cli(["doctor", "--json"], { env, fetch: stub({ hosts }).fetch });
      const check = (JSON.parse(r.text) as { data: { checks: { id: string; fix?: string }[] } }).data.checks.find((c) => c.id === "website.hostnames");
      expect(check?.fix).toMatch(/tracker tag.*; the tag is in layout\.tsx$/);
    }
  });

  it("a profile other than strict warns; an invalid config fails config.valid", async () => {
    config({ privacy: { profile: "strict" } });
    expect((await cli(["doctor", "--offline"])).text).toContain("✓ privacy.profile: strict");
    config({ privacy: { profile: "attribution" } });
    const r = await cli(["doctor", "--offline", "--json"]);
    expect(check(r.json().data, "config.valid")).toMatchObject({ status: "fail", message: expect.stringContaining("privacy.acknowledge") });
  });

  it("a password login reports the token cache; Umami Cloud skips the heartbeat and least privilege", async () => {
    config();
    const pw = await cli(["doctor", "--offline"], { env: { UMAMI_USERNAME: "agent", UMAMI_PASSWORD: "pw-SECRET" } });
    expect(pw.text).toContain("✓ credential.format: username + password");
    expect(pw.text).toContain("✓ token_cache.location:");
    expect(pw.all).not.toContain("pw-SECRET");
    // The username is not a secret: doctor names it, like status does.
    const live = await cli(["doctor"], { env: { UMAMI_USERNAME: "agent", UMAMI_PASSWORD: "pw-SECRET" }, fetch: stub().fetch });
    expect(live.text).toContain('credential.works: the credential is accepted: user "agent"');
    expect(live.all).not.toMatch(/pw-SECRET|tok-SECRET/);
    write("umami-harness.config.json", JSON.stringify({ version: 1, instance: { cloud: true }, websites: { shop: { id: SITE } } }));
    const cloudFetch = routed((u) => {
      if (u.pathname === "/v1/me") return { status: 200, body: { user: { username: "me", role: "user" } } };
      if (u.pathname === "/v1/websites") return { status: 200, body: { data: [] } };
      if (/daterange$/.test(u.pathname)) return { status: 200, body: { endDate: "2026-12-11T17:00:00Z" } };
      if (/metrics$/.test(u.pathname)) return { status: 200, body: [] };
      return null;
    });
    const cloud = await cli(["doctor"], { env: { UMAMI_API_KEY: "api_cloudkeycloudkey" }, fetch: cloudFetch.fetch });
    expect(cloud.text).toContain("- instance.is_umami: Umami Cloud");
    expect(cloud.text).toContain("- credential.least_privilege: Umami Cloud keys act as their user");
  });

  it("an event catalogue: readable, or a failing check", async () => {
    write("events.json", JSON.stringify(["signup_done", "checkout"]));
    config({}, { events: { catalogue: { kind: "json", path: "events.json" } } });
    expect((await cli(["doctor", "--offline"])).text).toContain("✓ catalogue.readable [shop]: 2 event names");
    config({}, { events: { catalogue: { kind: "json", path: "missing.json" } } });
    expect((await cli(["doctor", "--offline"])).text).toContain("✗ catalogue.readable [shop]");
  });

  it("renderDoctor and runDoctor: the Node floor is a failing check", async () => {
    const { data } = await runDoctor({ cwd: dir, env: {}, now: NOW, nodeVersion: "20.0.0" });
    expect(check(data, "node.version")).toMatchObject({ status: "fail" });
    expect(renderDoctor(data)).toContain("fix: install Node.js 22 or newer");
  });

  it("isGitIgnored: anchored, globbed, negated, nested patterns", () => {
    write(".gitignore", "# c\n/build\n*.local\n!keep.local\nconfig/secret.env\n");
    write("sub/.gitignore", ".env\n");
    expect(isGitIgnored(join(dir, "build"), dir)).toBe(true);
    expect(isGitIgnored(join(dir, "x/build"), dir)).toBe(false);
    expect(isGitIgnored(join(dir, "a.local"), dir)).toBe(true);
    expect(isGitIgnored(join(dir, "keep.local"), dir)).toBe(false);
    expect(isGitIgnored(join(dir, "config/secret.env"), dir)).toBe(true);
    expect(isGitIgnored(join(dir, "sub/.env"), dir)).toBe(true);
    expect(isGitIgnored(join(dir, ".env"), dir)).toBe(false);
  });

  it("isGitIgnored without git (modelled): a leading **/ matches at the root too, and .git/info/exclude counts", () => {
    write(".gitignore", "**/.env\n");
    expect(isGitIgnored(join(dir, ".env"), dir, { git: false })).toBe(true);
    expect(isGitIgnored(join(dir, "a/b/.env"), dir, { git: false })).toBe(true);
    expect(isGitIgnored(join(dir, "a/.envrc"), dir, { git: false })).toBe(false);
    write(".gitignore", "**/config/creds.env\n");
    expect(isGitIgnored(join(dir, "config/creds.env"), dir, { git: false })).toBe(true);
    expect(isGitIgnored(join(dir, "x/config/creds.env"), dir, { git: false })).toBe(true);
    write(".gitignore", "node_modules\n");
    write(".git/info/exclude", "# local\n.env\n");
    expect(isGitIgnored(join(dir, ".env"), dir, { git: false })).toBe(true);
    write(".gitignore", "!.env\n"); // a .gitignore outranks info/exclude
    expect(isGitIgnored(join(dir, ".env"), dir, { git: false })).toBe(false);
  });

  it("isGitIgnored asks git when it can: **/.env, info/exclude and core.excludesFile, as git check-ignore says", () => {
    const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { stdio: "pipe" });
    git("init", "-q");
    expect(isGitIgnored(join(dir, ".env"), dir)).toBe(false);
    write(".gitignore", "**/.env\n");
    expect(isGitIgnored(join(dir, ".env"), dir)).toBe(true);
    write(".gitignore", "");
    write(".git/info/exclude", ".env\n");
    expect(isGitIgnored(join(dir, ".env"), dir)).toBe(true);
    write(".git/info/exclude", "");
    // a global ignore file is git's to model, not ours: only the git route sees it
    write("global-ignore", "*.env\n.env\n");
    git("config", "core.excludesFile", join(dir, "global-ignore"));
    expect(isGitIgnored(join(dir, ".env"), dir)).toBe(true);
    expect(isGitIgnored(join(dir, ".env"), dir, { git: false })).toBe(false);
    // on Windows a git.exe committed in the project would run before PATH's: the model answers there
    expect(isGitIgnored(join(dir, ".env"), dir, { platform: "win32" })).toBe(false);
  });
});

/* ------------------------------------------------------------------ init */

describe("init", () => {
  const readConfig = () => JSON.parse(readFileSync(join(dir, "umami-harness.config.json"), "utf8"));

  it("--yes with flags: a minimal strict config, the npm script, no doctor; the key never printed", async () => {
    write("package.json", '{\n  "name": "x"\n}\n');
    mkdirSync(join(dir, ".git"));
    const r = await cli(["init", "--yes", "--url", `${URL_}/`, "--website-id", SITE, "--timezone", "UTC", "--no-doctor"]);
    expect(r.code).toBe(0);
    expect(readConfig()).toEqual({ $schema: "https://raw.githubusercontent.com/Coriou/umami-harness/v0.2.2/schema/config.schema.json", version: 1, instance: { url: URL_ }, websites: { site: { id: SITE, timezone: "UTC" } } });
    const pj = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    expect(pj.scripts.umami).toBe("umami-harness"); // the installed route is the default
    expect(pj.devDependencies).toEqual({ "umami-harness": RELEASE_URL() });
    expect(r.text).toMatch(/next:\n  npm install   \(installs the umami-harness devDependency init added; the "umami" script needs it\)\n/);
    expect(r.text).toContain("! no production hostname set");
    expect(r.text).toContain("npm run --silent umami -- install-skill agents");
    const again = await cli(["init", "--yes", "--url", URL_, "--website-id", SITE]);
    expect(again.code).toBe(3);
    expect(again.err).toContain("already exists");
  });

  it("run through npx before any script exists, init's title does not claim it ran through the script it just added", async () => {
    write("package.json", '{\n  "name": "x"\n}\n');
    mkdirSync(join(dir, ".git"));
    const r = await cli(["init", "--yes", "--npx", "--url", URL_, "--website-id", SITE, "--timezone", "UTC", "--no-doctor"], { env: { npm_command: "exec" } });
    expect(r.code).toBe(0);
    expect(r.text.split("\n")[0]).toBe(`umami-harness: setting up ${dir}`);
    // the next steps do use the script init added
    expect(r.text).toContain("npm run --silent umami -- ");
  });

  it("without a key and with .env not git-ignored, the first next step is to ignore it (provision --apply would refuse)", async () => {
    write("package.json", "{}");
    execFileSync("git", ["init", "-q"], { cwd: dir, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
    const r = await cli(["init", "--yes", "--url", URL_, "--website-id", SITE, "--no-script", "--no-doctor", "--json"]);
    expect(r.code).toBe(0);
    expect(r.json().data.next[0]).toBe('add ".env" to .gitignore   (before a key is written there)');
    write(".gitignore", ".env\n");
    rmSync(join(dir, "umami-harness.config.json"));
    const ignored = await cli(["init", "--yes", "--url", URL_, "--website-id", SITE, "--no-script", "--no-doctor", "--json"]);
    expect(ignored.json().data.next.join("\n")).not.toContain(".gitignore");
  });

  it("detects the instance and the id; --key is stored in .env (0600), the listing names the website and its domain; doctor runs", async () => {
    write("index.html", `<script src="${URL_}/script.js" data-website-id="${SITE}"></script>`);
    write(".claude/settings.json", "{}");
    write(".gitignore", ".env\n");
    mkdirSync(join(dir, ".git"));
    const s = stub();
    const r = await cli(["init", "--yes", "--url", URL_, "--key", KEY, "--json"], { fetch: s.fetch });
    expect(r.code).toBe(0);
    const d = r.json().data;
    expect(d.website).toMatchObject({ key: "shop", id: SITE, name: "Shop", hostnames: ["www.example.com"] });
    expect(d.credential).toEqual({ variable: "UMAMI_API_KEY", source: "flag" });
    expect(d.files.map((f: { action: string; path: string }) => `${f.action} ${f.path}`)).toEqual(["created .env", "created umami-harness.config.json", `created ${join(".claude", "skills", "umami-harness", "SKILL.md")}`]);
    expect(statSync(join(dir, ".env")).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(dir, ".env"), "utf8")).toBe(`UMAMI_API_KEY=${KEY}\n`);
    expect(d.doctor.summary.fail).toBe(0);
    expect(r.text).not.toContain(KEY);
  });

  it("refuses a malformed --key, writing nothing; a refused --key; --website-name without a listing", async () => {
    const bad = await cli(["init", "--url", URL_, "--website-id", SITE, "--key", "umami_abc", "--no-doctor"]);
    expect(bad.code).toBe(2);
    expect(bad.err).toContain("nothing was written");
    expect(existsSync(join(dir, "umami-harness.config.json"))).toBe(false);
    const refused = await cli(["init", "--url", URL_, "--website-id", SITE, "--key", KEY, "--no-doctor"], { fetch: stub({ websites: 401 }).fetch });
    expect(refused.code).toBe(4);
    expect(refused.err).toContain("the key given with --key is refused");
    const name = await cli(["init", "--url", URL_, "--website-name", "Shop", "--no-doctor"]);
    expect(name.err).toContain("--website-name needs a working API key");
  });

  it("--website-name: found, unknown, ambiguous; the only website the key sees; several need a choice", async () => {
    const env = { UMAMI_API_KEY: KEY };
    const sites = [{ id: SITE, name: "Shop" }, { id: OTHER, name: "Blog", domain: "blog.example.org" }];
    const found = await cli(["init", "--url", URL_, "--website-name", "blog", "--no-doctor", "--json"], { env, fetch: stub({ websites: sites }).fetch });
    expect(found.json().data.website).toMatchObject({ key: "blog", id: OTHER, hostnames: ["blog.example.org"] });
    rmSync(join(dir, "umami-harness.config.json"));
    expect((await cli(["init", "--url", URL_, "--website-name", "Docs", "--no-doctor"], { env, fetch: stub({ websites: sites }).fetch })).err).toContain('no website named "Docs" is visible to this key (visible: Shop, Blog)');
    expect((await cli(["init", "--url", URL_, "--website-name", "Shop", "--no-doctor"], { env, fetch: stub({ websites: [...sites, { id: SITE.replace("1111", "3333"), name: "Shop" }] }).fetch })).err).toContain("several websites are named");
    const only = await cli(["init", "--url", URL_, "--no-doctor", "--json"], { env, fetch: stub().fetch });
    expect(only.json().data.website.source).toBe("the only website the key sees");
    rmSync(join(dir, "umami-harness.config.json"));
    const many = await cli(["init", "--url", URL_, "--no-doctor"], { env, fetch: stub({ websites: sites }).fetch });
    expect(many.err).toContain("the key sees 2 websites");
    const picked = await cli(["init", "--url", URL_, "--no-doctor", "--json"], { env, fetch: stub({ websites: sites }).fetch, prompt: async () => "2" });
    expect(picked.code).toBe(2); // --json disables the prompt
  });

  it("no id and an empty or failing listing: the error says why", async () => {
    const env = { UMAMI_API_KEY: KEY };
    expect((await cli(["init", "--url", URL_, "--no-doctor"], { env, fetch: stub({ websites: [] }).fetch })).err).toContain("the key's user lists no website (Umami 3.4.x");
    expect((await cli(["init", "--url", URL_, "--no-doctor"], { env, fetch: stub({ websites: 500 }).fetch })).err).toContain("the websites could not be listed");
  });

  it("a listing that fails is not fatal; an id outside the listing warns", async () => {
    const env = { UMAMI_API_KEY: KEY };
    const r = await cli(["init", "--url", URL_, "--website-id", OTHER, "--no-doctor"], { env, fetch: stub({ websites: 500 }).fetch });
    expect(r.code).toBe(0);
    rmSync(join(dir, "umami-harness.config.json"));
    const w = await cli(["init", "--url", URL_, "--website-id", OTHER, "--no-doctor"], { env, fetch: stub().fetch });
    expect(w.text).toContain(`website ${OTHER} is not in the key's website listing`);
  });

  it("usage errors: no instance, several instances, no id, several ids, bad values, conflicts", async () => {
    expect((await cli(["init", "--website-id", SITE])).err).toContain("no Umami instance found in the project");
    write("a.html", `<script src="https://a.example.com/script.js" data-website-id="${SITE}"></script>`);
    write("b.html", `<script src="https://b.example.com/script.js" data-website-id="${OTHER}"></script>`);
    expect((await cli(["init", "--website-id", SITE])).err).toContain("several Umami instances found");
    expect((await cli(["init", "--url", URL_])).err).toContain("several website ids found");
    rmSync(join(dir, "a.html"));
    rmSync(join(dir, "b.html"));
    expect((await cli(["init", "--url", URL_])).err).toContain("no website id found");
    expect((await cli(["init", "--url", "ftp://x", "--website-id", SITE])).err).toContain("--url");
    expect((await cli(["init", "--url", URL_, "--website-id", "nope"])).err).toContain("is not a website id");
    expect((await cli(["init", "--url", URL_, "--website-id", SITE, "--hostname", "https://x.com"])).err).toContain("not a hostname");
    expect((await cli(["init", "--url", URL_, "--website-id", SITE, "--timezone", "Mars/Base"])).code).toBe(2);
    expect((await cli(["init", "--url", URL_, "--cloud", "--website-id", SITE])).code).toBe(2);
    expect((await cli(["init", "--url", URL_, "--region", "eu", "--website-id", SITE])).err).toContain("--region goes with --cloud");
    expect((await cli(["init", "--cloud", "--region", "asia", "--website-id", SITE])).err).toContain("--region is eu or us");
    expect((await cli(["init", "--url", URL_, "--website-id", SITE, "--skill", "cursor", "--no-doctor"])).err).toContain("--skill is claude, agents or none");
  });

  it("Umami Cloud, the skill and AGENTS.md by flag, a kept script, --script NAME, --no-script", async () => {
    write("package.json", JSON.stringify({ scripts: { umami: "something-else" } }));
    const r = await cli(["init", "--cloud", "--region", "eu", "--website-id", SITE, "--hostname", "www.example.com,example.com", "--skill", "agents", "--agents-md", "", "--no-doctor", "--json"]);
    expect(r.code).toBe(0);
    const d = r.json().data;
    expect(d.instance).toEqual({ cloud: true, region: "eu" });
    expect(d.warnings[0]).toContain('package.json already has a different "umami" script: kept');
    expect(d.files.map((f: { path: string }) => f.path)).toContain("AGENTS.md");
    expect(d.next[0]).toContain("Umami Cloud: Settings → API keys");
    expect(readConfig().websites.example.hostnames).toEqual(["www.example.com", "example.com"]);
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).devDependencies).toBeUndefined(); // a kept script: no dependency either
    const named = await cli(["init", "--force", "--url", URL_, "--website-id", SITE, "--script", "analytics", "--npx", "--skill", "none", "--no-doctor", "--json"]);
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).scripts.analytics).toBe(NPX_COMMAND());
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).devDependencies).toBeUndefined();
    expect(named.json().data.next.join("\n")).not.toContain("install ");
    expect(named.json().data.run).toBe("npm run --silent analytics --");
    expect(named.json().data.next.join("\n")).not.toContain("install-skill");
    const before = readFileSync(join(dir, "package.json"), "utf8");
    await cli(["init", "--force", "--url", URL_, "--website-id", SITE, "--no-script", "--no-doctor"]);
    expect(readFileSync(join(dir, "package.json"), "utf8")).toBe(before);
  });

  it("--key-env NAME reads the key from the environment (never argv); a missing variable or a key-shaped name is refused", async () => {
    write(".gitignore", ".env\n");
    const r = await cli(["init", "--url", URL_, "--website-id", SITE, "--key-env", "MY_UMAMI_KEY", "--no-doctor", "--no-script", "--json"], { env: { MY_UMAMI_KEY: KEY }, fetch: stub().fetch });
    expect(r.code).toBe(0);
    expect(readFileSync(join(dir, ".env"), "utf8")).toBe(`UMAMI_API_KEY=${KEY}\n`);
    expect(r.text).not.toContain(KEY);
    const unset = await cli(["init", "--force", "--url", URL_, "--website-id", SITE, "--key-env", "NOPE", "--no-doctor"], { env: {} });
    expect(unset.code).toBe(2);
    expect(unset.err).toContain("NOPE: the variable is not set");
    const pasted = await cli(["init", "--force", "--url", URL_, "--website-id", SITE, "--key-env", KEY, "--no-doctor"], { env: {} });
    expect(pasted.code).toBe(2);
    expect(pasted.err).toContain("looks like the key itself");
    expect(pasted.err).not.toContain(KEY.slice(8));
    expect((await cli(["init", "--key", KEY, "--key-env", "X"])).code).toBe(2);
  });

  it("on a terminal, missing values are asked for", async () => {
    write(".claude/x", "");
    const answers = [URL_, SITE, "www.example.com", "claude"];
    const asked: string[] = [];
    const r = await cli(["init", "--no-doctor"], { prompt: async (q) => (asked.push(q), answers.shift() ?? "") });
    expect(r.code).toBe(0);
    expect(asked).toHaveLength(4);
    expect(readConfig().websites.example).toMatchObject({ id: SITE, hostnames: ["www.example.com"] });
    expect(existsSync(join(dir, ".claude/skills/umami-harness/SKILL.md"))).toBe(true);
  });

  it("refuses a key until .env is git-ignored; an existing .env keeps its other lines and gets 0600", async () => {
    mkdirSync(join(dir, ".git"));
    const env = write(".env", "OTHER=1\n");
    chmodSync(env, 0o644);
    const args = ["init", "--url", URL_, "--website-id", SITE, "--key", KEY, "--no-doctor"];
    const blocked = await cli(args, { fetch: stub().fetch });
    expect(blocked.err).toContain('add ".env" to .gitignore');
    expect(readFileSync(env, "utf8")).toBe("OTHER=1\n");
    write(".gitignore", ".env\n");
    const r = await cli(args, { fetch: stub().fetch });
    expect(r.text).toContain("(UMAMI_API_KEY, mode 0600 (was 0644))");
    expect(readFileSync(env, "utf8")).toBe(`OTHER=1\nUMAMI_API_KEY=${KEY}\n`);
  });

  it("projectRoot and websiteKey", () => {
    write("package.json", "{}");
    mkdirSync(join(dir, "a/b"), { recursive: true });
    expect(projectRoot(join(dir, "a/b"))).toBe(dir);
    expect(websiteKey("My Shop!")).toBe("my-shop");
    expect(websiteKey(null, "www.example.com")).toBe("example");
    expect(websiteKey("", "")).toBe("site");
    expect(websiteKey("###")).toBe("site");
  });
});

describe("credential destinations during setup", () => {
  const initArgs = ["init", "--url", URL_, "--website-id", SITE, "--key-env", "MY_KEY", "--json"];
  it("the fallback verifies ordinary indexes and treats compressed or corrupt indexes as unknown", () => {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: dir });
    git("init", "-q", "--object-format=sha1");
    const file = write("settings.env", "OTHER=1\n");
    git("add", "settings.env");
    git("update-index", "--index-version=2");
    expect(isGitTracked(file, dir)).toBe(true);
    expect(isGitTracked(join(dir, "absent"), dir)).toBe(false);
    git("update-index", "--index-version=4");
    expect(isGitTracked(file, dir)).toBeNull();
    write(".git/index", "invalid");
    expect(isGitTracked(file, dir)).toBeNull();
  });

  it.each([false, true])("never writes a key to a tracked file, including via a symlink (%s)", async (link) => {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: dir });
    git("init", "-q");
    const rel = link ? "settings/local.env" : ".env";
    const file = write(rel, "OTHER=1\n");
    if (link) symlinkSync(rel, join(dir, ".env"));
    git("add", rel);
    git("update-index", "--index-version=4");
    write(".gitignore", ".env\nsettings/local.env\n");
    const f = stub();
    const r = await cli([...initArgs, "--force"], { env: { MY_KEY: KEY }, fetch: f.fetch });
    expect(r.json().error?.code).toBe("DOTENV_NOT_IGNORED");
    expect(readFileSync(file, "utf8")).toBe("OTHER=1\n");
    expect(f.calls).toHaveLength(0);
    expect(existsSync(join(dir, "umami-harness.config.json"))).toBe(false);
  });

  it("fails before writing the config, key or package when an option is invalid", async () => {
    write("package.json", "{}");
    const r = await cli([...initArgs, "--skill", "typo"], { env: { MY_KEY: KEY }, fetch: stub().fetch });
    expect(r.code).toBe(2);
    expect(existsSync(join(dir, ".env"))).toBe(false);
    expect(existsSync(join(dir, "umami-harness.config.json"))).toBe(false);
    expect(readFileSync(join(dir, "package.json"), "utf8")).toBe("{}");
  });

  it("does not send credentials to an inferred script host in unattended mode", async () => {
    write("index.html", `<script src="${URL_}/script.js" data-website-id="${SITE}"></script>`);
    const f = stub();
    const r = await cli(["init", "--yes", "--json"], { env: { UMAMI_API_KEY: KEY }, fetch: f.fetch });
    expect(r.json().error?.fix).toContain("--url");
    expect(f.calls).toHaveLength(0);
  });

  it("checks the config it just wrote even if the environment points elsewhere", async () => {
    const r = await cli(initArgs, { env: { MY_KEY: KEY, UMAMI_HARNESS_CONFIG: "missing.json" }, fetch: stub().fetch });
    expect(r.json().data.doctor.summary.fail).toBe(0);
  });
});
