import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/run.js";
import { ADMIN_ID, ADMIN_PASSWORD, OLD_TEAM, OTHER_SITES, SITE, fakeUmami, prodLikeState, type FakeState } from "../fake-umami.js";

let dir: string;
let pwFile: string;
let envFile: string;
const NOW = new Date(2026, 11, 8, 10).getTime();

function writeConfig(extra: Record<string, unknown> = {}, websites: Record<string, unknown> = { shop: { id: SITE, hostnames: ["www.example.com"] } }): void {
  writeFileSync(join(dir, "umami-harness.config.json"), JSON.stringify({ version: 1, instance: { url: "http://umami.invalid" }, websites, dotenv: "lab.env", ...extra }));
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "umami-harness-provision-"));
  pwFile = join(dir, "admin-pw");
  writeFileSync(pwFile, `${ADMIN_PASSWORD}\n`);
  chmodSync(pwFile, 0o600);
  envFile = join(dir, "lab.env");
  writeFileSync(envFile, "OTHER_SETTING=keep-me\nUMAMI_USERNAME=someone\n");
  chmodSync(envFile, 0o600);
  writeConfig();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type Fake = ReturnType<typeof fakeUmami>;
async function run(fake: Fake, argv: string[], env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    env: { UMAMI_ADMIN_PASSWORD_FILE: pwFile, ...env }, cwd: dir, fetch: fake.fetch, now: () => NOW, sleep: async () => {},
    stdout: (s) => void out.push(s), stderr: (s) => void err.push(s),
  });
  const text = out.join("\n");
  return { code, text, err: err.join("\n"), all: `${text}\n${err.join("\n")}`, json: () => JSON.parse(text) };
}

/** Every secret the fake saw: the admin password, all session tokens, every API key, every password sent, share slugs, access codes. */
function secretsOf(fake: Fake): string[] {
  const s = new Set([ADMIN_PASSWORD, "team_SECRET", "AUTHKEY", "PARTIAL-SENTINEL", "SLUGSENTINEL0", "SLUGSENTINEL-LIST"]);
  for (const t of fake.state.sessions.keys()) s.add(t);
  for (const k of fake.state.keys) s.add(k.key);
  for (const c of fake.calls) if (typeof c.body?.password === "string") s.add(c.body.password);
  return [...s];
}
const expectNoSecrets = (fake: Fake, text: string): void => {
  for (const s of secretsOf(fake)) expect(text, `leaked ${s.slice(0, 6)}…`).not.toContain(s);
};
const writePaths = (fake: Fake): string[] => fake.writes().map((c) => `${c.method} ${c.path.replace(/[0-9a-f-]{36}/g, ":id")}`);

describe("provision agent: dry run", () => {
  it("reads the state, prints the plan, writes nothing", async () => {
    const state = prodLikeState();
    state.users.push({ id: "bbbbbbbb-0000-4000-8000-000000000002", username: "alice", role: "user", password: "x" });
    state.teams[0]?.members.push({ id: "m-alice", userId: "bbbbbbbb-0000-4000-8000-000000000002", role: "team-member" });
    const fake = fakeUmami(state);
    const before = readFileSync(envFile, "utf8");
    const r = await run(fake, ["provision", "agent", "--json"]);
    expect(r.code).toBe(0);
    expect(fake.writes()).toEqual([]);
    expect(readFileSync(envFile, "utf8")).toBe(before);
    const d = r.json().data;
    expect(d.mode).toBe("dry-run");
    expect(d.steps.map((s: { id: string; status: string }) => [s.id, s.status])).toEqual([
      ["user", "todo"], ["team", "todo"], ["membership", "todo"], ["transfer:shop", "todo"], ["recorder:shop", "available"], ["key", "todo"],
    ]);
    expect(d.team).toBe("shop (agents)");
    expect(d.transfers[0].from).toEqual({ kind: "team", id: OLD_TEAM, name: "Example Org" });
    expect(d.transfers[0].losesAccess).toEqual([{ username: "alice", role: "team-member" }]);
    expect(d.transfers[0].fromKeeps.map((w: { name: string }) => w.name)).toEqual(["Example Blog", "Example Docs", "Example Status"]);
    expect(d.shares[0]).toMatchObject({ website: "shop", count: 1, links: [{ createdAt: "2026-07-02T00:10:41.000Z", sections: ["overview"] }] });
    expect(d.key).toBeNull();
    expectNoSecrets(fake, r.all);
  });

  it("text: who loses access, what the old team keeps, the share links without their slug", async () => {
    const fake = fakeUmami(prodLikeState());
    const r = await run(fake, ["provision", "agent"]);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/\[to do {4}\] user {10}create user "umami-harness-agent"/);
    expect(r.text).toContain("loses access: nobody; admin keeps access (global admin role).");
    expect(r.text).toContain('team "Example Org" keeps "Example Blog", "Example Docs", "Example Status": the agent will NOT see them.');
    expect(r.text).toMatch(/\[available\] recorder:shop .*--recorder-off/);
    expect(r.text).toMatch(/share links on "Example Shop": 1\n {2}created 2026-07-02T00:10:41.000Z, sections: overview/);
    expectNoSecrets(fake, r.all);
  });

  it("names come from the config's provision block", async () => {
    writeConfig({ provision: { agentUsername: "site-agent", teamName: "Site agents", keyNamePrefix: "site-agents-" } });
    const fake = fakeUmami(prodLikeState());
    const r = await run(fake, ["provision", "agent", "--apply", "--json"]);
    expect(r.code).toBe(0);
    expect(fake.state.users.map((u) => u.username)).toContain("site-agent");
    expect(fake.state.teams.map((t) => t.name)).toContain("Site agents");
    expect(fake.state.keys[0]?.name).toBe("site-agents-2026-12-08");
  });
});

describe("provision agent --apply", () => {
  it("does the steps in order, writes the key, passes the read-back; a second run writes nothing", async () => {
    const fake = fakeUmami(prodLikeState());
    const first = await run(fake, ["provision", "agent", "--apply", "--json"]);
    expect(first.code).toBe(0);
    expect(writePaths(fake)).toEqual(["POST /api/users", "POST /api/teams", "POST /api/teams/:id/users", "POST /api/websites/:id/transfer", "POST /api/me/api-keys"]);
    const d = first.json().data;
    expect(d.readBack.ok).toBe(true);
    expect(d.readBack.assertions.map((a: { id: string }) => a.id)).toEqual([
      "agent_user", "agent_role", "website_readable:shop", "other_websites_refused", "agent_global_role", "membership_role", "team_owner", "team_members", "website_team:shop", "team_owns_only_configured",
    ]);
    const key = fake.state.keys[0];
    expect(key).toMatchObject({ name: "umami-harness-2026-12-08" });
    expect(d.key).toMatchObject({ prefix: key?.key.slice(0, 14), envAction: "appended", mode: "0600", otherKeys: 0 });
    expect(readFileSync(envFile, "utf8")).toBe(`OTHER_SETTING=keep-me\nUMAMI_USERNAME=someone\nUMAMI_API_KEY=${key?.key}\n`);
    expect(statSync(envFile).mode & 0o777).toBe(0o600);
    const agent = fake.state.users.find((u) => u.username === "umami-harness-agent");
    expect(agent?.role).toBe("view-only");
    const team = fake.state.teams.find((t) => t.name === "shop (agents)");
    expect(team?.members).toEqual(expect.arrayContaining([expect.objectContaining({ userId: ADMIN_ID, role: "team-owner" }), expect.objectContaining({ userId: agent?.id, role: "team-view-only" })]));
    expect(fake.state.websites.find((w) => w.id === SITE)).toMatchObject({ teamId: team?.id, userId: null });
    // The other websites were probed with the new key and refused.
    const probes = fake.calls.filter((c) => c.auth === `Bearer ${key?.key}` && /daterange$/.test(c.path)).map((c) => c.path.split("/")[3]);
    expect(probes.sort()).toEqual([SITE, ...OTHER_SITES].sort());
    expectNoSecrets(fake, first.all);

    const n = fake.writes().length;
    const second = await run(fake, ["provision", "agent", "--apply", "--json"]);
    expect(second.code).toBe(0);
    expect(fake.writes()).toHaveLength(n);
    expect(second.json().data.writes).toEqual([]);
    expect(second.json().data.steps.filter((s: { id: string }) => !s.id.startsWith("recorder")).every((s: { status: string }) => s.status === "satisfied")).toBe(true);
    expect(fake.state.keys).toHaveLength(1);
    expectNoSecrets(fake, second.all);
  });

  it("covers every configured website: one transfer step each, and the team owns exactly them", async () => {
    writeConfig({ defaultWebsite: "shop" }, { shop: { id: SITE }, blog: { id: OTHER_SITES[0] } });
    const fake = fakeUmami(prodLikeState());
    const r = await run(fake, ["provision", "agent", "--apply", "--json"]);
    expect(r.code).toBe(0);
    const d = r.json().data;
    expect(d.steps.map((s: { id: string }) => s.id)).toEqual(["user", "team", "membership", "transfer:shop", "transfer:blog", "recorder:shop", "recorder:blog", "key"]);
    const team = fake.state.teams.find((t) => t.name === "shop (agents)");
    expect(fake.state.websites.filter((w) => w.teamId === team?.id).map((w) => w.id).sort()).toEqual([SITE, OTHER_SITES[0]].sort());
    expect(d.readBack.assertions.filter((a: { ok: boolean }) => !a.ok)).toEqual([]);
    expect(d.readBack.assertions.map((a: { id: string }) => a.id)).toContain("website_readable:blog");
  });

  it("a world-readable env file is tightened to 0600 when the key is written, and the summary says so", async () => {
    chmodSync(envFile, 0o644);
    const fake = fakeUmami(prodLikeState());
    const r = await run(fake, ["provision", "agent", "--apply"]);
    expect(r.code).toBe(0);
    expect(statSync(envFile).mode & 0o777).toBe(0o600);
    expect(r.text).toMatch(/key: umami_\w+… written to lab\.env as UMAMI_API_KEY \(appended, mode 0644 → 0600\)/);
    expect(r.text).toContain("next: umami-harness doctor");
  });

  it("partial state: user exists without a key, team exists, website already moved → password reset + key only", async () => {
    const fake = fakeUmami(prodLikeState({ recorder: false }));
    await run(fake, ["provision", "agent", "--apply"]);
    writeFileSync(envFile, "OTHER_SETTING=keep-me\n");
    const before = fake.writes().length;
    const r = await run(fake, ["provision", "agent", "--apply", "--json"]);
    expect(r.code).toBe(0);
    expect(writePaths(fake).slice(before)).toEqual(["POST /api/users/:id", "POST /api/me/api-keys"]);
    expect(r.json().data.key).toMatchObject({ envAction: "appended", otherKeys: 1 });
    expect(r.json().warnings.map((w: { message: string }) => w.message).join("\n")).toMatch(/note: umami-harness-agent already had 1 other key/);
    expect(r.err).toBe("");
  });

  it("a wrong team role and a wrong global role are corrected, not duplicated", async () => {
    const fake = fakeUmami(prodLikeState({ recorder: false }));
    await run(fake, ["provision", "agent", "--apply"]);
    const agent = fake.state.users.find((u) => u.username === "umami-harness-agent");
    const team = fake.state.teams.find((t) => t.name === "shop (agents)");
    const m = team?.members.find((x) => x.userId === agent?.id);
    if (!agent || !m) throw new Error("setup");
    m.role = "team-manager";
    agent.role = "user";
    const before = fake.writes().length;
    const r = await run(fake, ["provision", "agent", "--apply"]);
    expect(r.code).toBe(0);
    expect(writePaths(fake).slice(before)).toEqual(["POST /api/users/:id", "POST /api/teams/:id/users/:id"]);
    expect(m.role).toBe("team-view-only");
    expect(agent.role).toBe("view-only");
  });

  it("--recorder-off clears the website's replayConfig and checks it through the read-only client", async () => {
    const fake = fakeUmami(prodLikeState());
    const r = await run(fake, ["provision", "agent", "--apply", "--recorder-off", "--json"]);
    expect(r.code).toBe(0);
    expect(writePaths(fake)).toContain("POST /api/websites/:id");
    expect(fake.state.websites.find((w) => w.id === SITE)?.recorderEnabled).toBe(false);
    expect(r.json().data.readBack.assertions.find((a: { id: string }) => a.id === "recorder_off:shop")).toMatchObject({ ok: true });
  });

  it("a plan blocked by a state it must not fix writes nothing and exits 10", async () => {
    const fake = fakeUmami(prodLikeState());
    await run(fake, ["provision", "agent", "--apply"]);
    const team = fake.state.teams.find((t) => t.name === "shop (agents)");
    const other = fake.state.websites.find((w) => w.id === OTHER_SITES[1]);
    if (!other || !team) throw new Error("setup");
    other.teamId = team.id;
    const before = fake.writes().length;
    const r = await run(fake, ["provision", "agent", "--apply"]);
    expect(r.code).toBe(10);
    expect(fake.writes()).toHaveLength(before);
    expect(r.text).toMatch(/\[BLOCKED {2}\] team .*also owns "Example Docs"/);
    expect(r.err).toContain("the plan is blocked; nothing was written");
    expect((await run(fake, ["provision", "agent"])).text).toContain("plan (BLOCKED");
  });

  it("two teams with the agents' name: blocked", async () => {
    const state: FakeState = prodLikeState();
    state.teams.push({ id: "cccccccc-0000-4000-8000-000000000001", name: "shop (agents)", members: [] }, { id: "cccccccc-0000-4000-8000-000000000002", name: "shop (agents)", members: [] });
    const fake = fakeUmami(state);
    const r = await run(fake, ["provision", "agent", "--json"]);
    expect(r.code).toBe(10);
    expect(r.json().data.steps.find((s: { id: string }) => s.id === "team")).toMatchObject({ status: "blocked" });
  });
});

describe("provision check", () => {
  it("passes after an apply", async () => {
    const fake = fakeUmami(prodLikeState());
    const cache = mkdtempSync(join(tmpdir(), "uh-proof-"));
    const env = { UMAMI_HARNESS_TOKEN_CACHE: join(cache, "tokens.json") };
    await run(fake, ["provision", "agent", "--apply"], env);
    const before = fake.writes().length;
    rmSync(join(cache, "proofs.json"), { force: true });
    const r = await run(fake, ["provision", "check"], env);
    expect(r.code).toBe(0);
    expect(fake.writes()).toHaveLength(before);
    expect(r.text).toContain("read-back PASSED");
    // The passed read-back is recorded outside the project, for doctor to cite (GLOBAL-C S2).
    expect(Object.values(JSON.parse(readFileSync(join(cache, "proofs.json"), "utf8")).proofs)).toEqual([{ provedAt: new Date(NOW).toISOString() }]);
    expect(statSync(join(cache, "proofs.json")).mode & 0o777).toBe(0o600);
    rmSync(cache, { recursive: true, force: true });
  });

  it("FAILS when the agent can still read another website (it joined the old team)", async () => {
    const fake = fakeUmami(prodLikeState());
    await run(fake, ["provision", "agent", "--apply"]);
    const agent = fake.state.users.find((u) => u.username === "umami-harness-agent");
    fake.state.teams.find((t) => t.id === OLD_TEAM)?.members.push({ id: "m-x", userId: agent?.id ?? "", role: "team-view-only" });
    const r = await run(fake, ["provision", "check", "--json"]);
    expect(r.code).toBe(10);
    const a = r.json().data.readBack.assertions.find((x: { id: string }) => x.id === "other_websites_refused");
    expect(a).toMatchObject({ ok: false });
    expect(a.detail).toContain("Example Blog");
  });

  it("FAILS when a stranger is a member of the agents' team, and the plan is blocked", async () => {
    const fake = fakeUmami(prodLikeState());
    await run(fake, ["provision", "agent", "--apply"]);
    fake.state.users.push({ id: "dddddddd-0000-4000-8000-000000000001", username: "stranger", role: "user", password: "x" });
    fake.state.teams.find((t) => t.name === "shop (agents)")?.members.push({ id: "m-s", userId: "dddddddd-0000-4000-8000-000000000001", role: "team-member" });
    const r = await run(fake, ["provision", "check", "--json"]);
    expect(r.code).toBe(10);
    expect(r.json().data.readBack.assertions.find((x: { id: string }) => x.id === "team_members")).toMatchObject({ ok: false });
    expect((await run(fake, ["provision", "agent"])).text).toMatch(/BLOCKED.*stranger \(team-member\)/);
  });

  it("a working key of ANOTHER user in the env file is not 'satisfied'", async () => {
    const fake = fakeUmami(prodLikeState());
    fake.state.keys.push({ id: "k1", userId: ADMIN_ID, name: "admin key", key: `umami_${"A".repeat(32)}`, keyPrefix: "umami_AAAAAAAA", createdAt: "2026-01-01" });
    writeFileSync(envFile, `UMAMI_API_KEY=umami_${"A".repeat(32)}\n`);
    const r = await run(fake, ["provision", "agent", "--json"]);
    expect(r.json().data.steps.find((s: { id: string }) => s.id === "key")).toMatchObject({ status: "todo" });
    expect(r.json().data.steps.find((s: { id: string }) => s.id === "key").detail).toContain('belongs to "admin"');
    expectNoSecrets(fake, r.all);
  });

  it("FAILS without a key in the env file; a refused or malformed key is reported as such", async () => {
    const fake = fakeUmami(prodLikeState());
    let r = await run(fake, ["provision", "check", "--json"]);
    expect(r.code).toBe(10);
    expect(r.json().data.readBack.assertions[0]).toMatchObject({ id: "agent_key", ok: false });
    writeFileSync(envFile, `UMAMI_API_KEY=umami_${"B".repeat(32)}\n`);
    r = await run(fake, ["provision", "agent", "--json"]);
    expect(r.json().data.steps.find((s: { id: string }) => s.id === "key").detail).toContain("Umami refuses");
    r = await run(fake, ["provision", "check", "--json"]);
    expect(r.json().data.readBack.assertions[0]).toMatchObject({ id: "agent_key", ok: false });
    writeFileSync(envFile, "UMAMI_API_KEY=umami_short\n");
    r = await run(fake, ["provision", "agent", "--json"]);
    expect(r.json().data.steps.find((s: { id: string }) => s.id === "key").detail).toContain("is not an Umami API key");
  });
});

describe("provision: errors and usage", () => {
  it("the admin behind 2FA: a clean auth error, nothing written", async () => {
    const fake = fakeUmami(prodLikeState({ twoFactor: ["admin"] }));
    const r = await run(fake, ["provision", "agent", "--apply"]);
    expect(r.code).toBe(4);
    expect(r.err).toContain("second factor");
    expect(fake.writes()).toEqual([]);
    expectNoSecrets(fake, r.all);
  });

  it("a wrong admin password: a clean 401 that does not echo it", async () => {
    writeFileSync(pwFile, "not-the-password-0000\n");
    const fake = fakeUmami(prodLikeState());
    const r = await run(fake, ["provision", "agent"]);
    expect(r.code).toBe(4);
    expect(r.err).toContain("HTTP 401");
    expect(r.all).not.toContain("not-the-password-0000");
  });

  it("refuses a password file open to others, or no file at all, before any request", async () => {
    chmodSync(pwFile, 0o644);
    const fake = fakeUmami(prodLikeState());
    let r = await run(fake, ["provision", "agent", "--json"]);
    expect(r.code).toBe(3);
    expect(r.json().error).toMatchObject({ kind: "config", code: "ADMIN_PASSWORD_FILE" });
    expect(r.json().error.fix).toBe(`chmod 600 ${pwFile}`);
    r = await run(fake, ["provision", "agent", "--json"], { UMAMI_ADMIN_PASSWORD_FILE: "" });
    expect(r.json().error.message).toContain("UMAMI_ADMIN_PASSWORD_FILE is not set");
    expect(fake.calls).toEqual([]);
  });

  it("the password file variable may live in the dotenv file, under the name the config gives", async () => {
    writeConfig({ provision: { adminPasswordFileEnv: "LAB_UMAMI_PW_FILE" } });
    writeFileSync(envFile, `LAB_UMAMI_PW_FILE=${pwFile}\n`);
    const fake = fakeUmami(prodLikeState());
    const r = await run(fake, ["provision", "agent"], { UMAMI_ADMIN_PASSWORD_FILE: "" });
    expect(r.code).toBe(0);
  });

  it("usage: a subcommand is needed, unknown ones are refused, check never writes, no password on the command line", async () => {
    const fake = fakeUmami(prodLikeState());
    expect((await run(fake, ["provision"])).err).toContain("needs a subcommand");
    expect((await run(fake, ["provision", "nuke"])).err).toContain('unknown provision subcommand "nuke"');
    expect((await run(fake, ["provision", "check", "--apply"])).code).toBe(2);
    expect((await run(fake, ["provision", "agent", "hunter2"])).err).toContain('unexpected argument "hunter2"');
    expect((await run(fake, ["provision", "agent", "--password", "x"])).code).toBe(2);
    expect(fake.calls).toEqual([]);
  });

  it("Umami Cloud: provision is refused (config error)", async () => {
    writeFileSync(join(dir, "umami-harness.config.json"), JSON.stringify({ version: 1, instance: { cloud: true }, websites: { shop: { id: SITE } } }));
    const r = await run(fakeUmami(prodLikeState()), ["provision", "agent", "--json"]);
    expect(r.json().error).toMatchObject({ kind: "config", code: "CLOUD_UNSUPPORTED" });
  });

  it("dotenv false and no --dotenv: a usage error; --dotenv PATH writes there", async () => {
    writeConfig({ dotenv: false });
    const fake = fakeUmami(prodLikeState({ recorder: false }));
    expect((await run(fake, ["provision", "agent", "--json"])).json().error.message).toContain("dotenv to false");
    const r = await run(fake, ["provision", "agent", "--apply", "--dotenv", "other.env"]);
    expect(r.code).toBe(0);
    expect(readFileSync(join(dir, "other.env"), "utf8")).toMatch(/^UMAMI_API_KEY=umami_\w{32}\n$/);
  });

  it("an unknown website id: a config error naming the key", async () => {
    writeConfig({}, { shop: { id: "99999999-0000-4000-8000-000000000000" } });
    const r = await run(fakeUmami(prodLikeState()), ["provision", "agent", "--json"]);
    expect(r.json().error).toMatchObject({ kind: "config", code: "WEBSITE_UNKNOWN" });
    expect(r.json().error.message).toContain('website "shop"');
  });

  it("a non-admin login is refused", async () => {
    writeConfig({ provision: { adminUsername: "plain" } });
    const state = prodLikeState();
    state.users.push({ id: "eeeeeeee-0000-4000-8000-000000000001", username: "plain", role: "user", password: ADMIN_PASSWORD });
    const fake = fakeUmami(state);
    const r = await run(fake, ["provision", "agent", "--json"]);
    expect(r.json().error).toMatchObject({ kind: "auth", code: "NOT_ADMIN" });
    expect(fake.writes()).toEqual([]);
  });

  it("a key in the process environment is noted: it overrides the file for the read commands", async () => {
    const fake = fakeUmami(prodLikeState());
    const r = await run(fake, ["provision", "agent"], { UMAMI_API_KEY: `umami_${"C".repeat(32)}` });
    expect(r.err).toContain("UMAMI_API_KEY is set in the process environment");
    expect(r.all).not.toContain("C".repeat(32));
  });
});

describe("provision agent --apply: the dotenv file must be git-ignored", () => {
  // git check-ignore must not read this machine's global or system ignore files.
  process.env.GIT_CONFIG_GLOBAL = "/dev/null";
  process.env.GIT_CONFIG_NOSYSTEM = "1";
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { stdio: "pipe" });

  it("refuses a dotenv file that is not git-ignored (DOTENV_NOT_IGNORED, nothing written); --force writes anyway", async () => {
    git("init", "-q");
    const fake = fakeUmami(prodLikeState());
    const r = await run(fake, ["provision", "agent", "--apply", "--json"]);
    expect(r.code).toBe(3);
    expect(r.json().error).toMatchObject({ code: "DOTENV_NOT_IGNORED" });
    expect(r.json().error.fix).toContain('add "lab.env" to');
    expect(fake.calls).toEqual([]);
    // A dry run writes nothing: allowed, and it says what --apply will refuse.
    const dry = await run(fake, ["provision", "agent", "--json"]);
    expect(dry.code).toBe(0);
    expect(dry.json().warnings).toContainEqual({ code: "dotenv_not_ignored", message: expect.stringContaining('--apply will refuse: lab.env is not git-ignored; add "lab.env" to') });
    const forced = await run(fakeUmami(prodLikeState()), ["provision", "agent", "--apply", "--force", "--json"]);
    expect(forced.code).toBe(0);
    expect(readFileSync(envFile, "utf8")).toMatch(/^UMAMI_API_KEY=umami_/m);
  });

  it("refuses a TRACKED dotenv file even with --force, ignored or not", async () => {
    git("init", "-q");
    git("add", "lab.env");
    writeFileSync(join(dir, ".gitignore"), "lab.env\n");
    const fake = fakeUmami(prodLikeState());
    const r = await run(fake, ["provision", "agent", "--apply", "--force", "--json"]);
    expect(r.code).toBe(3);
    expect(r.json().error).toMatchObject({ code: "DOTENV_NOT_IGNORED" });
    expect(r.json().error.message).toContain("tracked by git");
    expect(fake.calls).toEqual([]);
  });

  it("stops before any admin call when the index cannot confirm the key file is untracked", async () => {
    git("init", "-q");
    writeFileSync(join(dir, ".gitignore"), "lab.env\n");
    writeFileSync(join(dir, ".git", "index"), "broken index");
    const fake = fakeUmami(prodLikeState());
    const r = await run(fake, ["provision", "agent", "--apply", "--force", "--json"]);
    expect(r.json().error).toMatchObject({ code: "DOTENV_NOT_IGNORED", fix: expect.stringContaining("--dotenv") });
    expect(fake.calls).toEqual([]);
  });

  it("an ignored, untracked dotenv file goes through", async () => {
    git("init", "-q");
    writeFileSync(join(dir, ".gitignore"), "lab.env\n");
    expect((await run(fakeUmami(prodLikeState()), ["provision", "agent", "--apply", "--json"])).code).toBe(0);
  });
});
