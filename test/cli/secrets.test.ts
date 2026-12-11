import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/run.js";
import { scrub } from "../../src/client/http.js";
import { labFetch, loadLab } from "../lab.js";

const PROJECT = join(import.meta.dirname, "..", "fixtures", "project");
/** A key-shaped value nobody registered as a secret: only the shape can catch it. */
const PASTED = `umami_${"Zq7".repeat(10)}Wk`;
const lab = loadLab("3.5.1");

async function cli(argv: string[], cwd: string, env: Record<string, string> = {}) {
  const out: string[] = [];
  const code = await runCli(argv, { env, cwd, fetch: labFetch(lab).fetch, now: () => lab.now, sleep: async () => {}, stdout: (s) => void out.push(s), stderr: (s) => void out.push(s) });
  return { code, all: out.join("\n") };
}
const project = (): string => {
  const d = mkdtempSync(join(tmpdir(), "uh-secrets-"));
  cpSync(PROJECT, d, { recursive: true });
  return d;
};

describe("a secret in the wrong place is never printed", () => {
  it("a key pasted into credentials.apiKeyEnv: status, doctor and --json name the mistake, never the key", async () => {
    const d = project();
    const file = join(d, "umami-harness.config.json");
    const cfg = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    writeFileSync(file, JSON.stringify({ ...cfg, credentials: { apiKeyEnv: PASTED } }));
    for (const argv of [["status"], ["status", "--json"], ["doctor"], ["doctor", "--json"], ["traffic"]]) {
      const r = await cli(argv, d);
      expect([3, 10], argv.join(" ")).toContain(r.code); // doctor reports the config as a failed check
      expect(r.all).toContain("looks like the key itself");
      expect(r.all).not.toContain(PASTED);
      expect(r.all).not.toContain(PASTED.slice(6, 20));
    }
  });

  it("an env file passed as the config (--config .env, UMAMI_HARNESS_CONFIG=.env): the JSON error does not show its lines", async () => {
    const d = project();
    writeFileSync(join(d, ".env"), `UMAMI_API_KEY=${PASTED}\n`);
    for (const [argv, env] of [[["status", "--config", ".env"], {}], [["status", "--json"], { UMAMI_HARNESS_CONFIG: ".env" }], [["traffic", "--config", ".env", "--json"], {}]] as const) {
      const r = await cli([...argv], d, { ...env });
      expect(r.code).toBe(3);
      expect(r.all).toContain("is not valid JSON");
      expect(r.all).not.toContain(PASTED);
      expect(r.all).not.toContain("UMAMI_API_KEY=umami");
    }
  });

  it("scrub: a secret is cut out in its JSON-escaped spelling too, and key shapes whatever their source", () => {
    const pw = 'pa"ss\\word!';
    expect(scrub(JSON.stringify({ message: `login as x with ${pw}` }), [pw])).not.toContain("ss\\\\word");
    expect(scrub(`fix: set ${PASTED} in .env`)).toBe("fix: set [redacted] in .env");
    expect(scrub("a cloud key api_0123456789abcdefXY here")).toBe("a cloud key [redacted] here");
    // Not key-shaped: kept.
    expect(scrub("GET /api/me/api-keys and umami_harness and api_key")).toBe("GET /api/me/api-keys and umami_harness and api_key");
  });
});
