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

  it("any non-JSON file passed as the config (a password file, a bare key): none of its characters are printed", async () => {
    const d = project();
    const password = "FakePassw0rdXq81Lm2v"; // 20 characters: Node's message quotes the first 10
    writeFileSync(join(d, "pw.txt"), `${password}\n`);
    writeFileSync(join(d, "key.txt"), `${PASTED}\n`);
    for (const [file, leaks] of [["pw.txt", [password.slice(0, 4), password.slice(0, 10)]], ["key.txt", [PASTED.slice(0, 10), PASTED.slice(6, 10)]]] as const) {
      for (const json of [[], ["--json"]]) {
        const r = await cli(["status", "--config", file, ...json], d);
        expect(r.code, file).toBe(3);
        expect(r.all, file).toContain("is not valid JSON");
        for (const leak of leaks) expect(r.all, `${file}: ${leak}`).not.toContain(leak);
        // not even its first character, which Node names as the unexpected token ("Unexpected token 'F'")
        const first = (file === "pw.txt" ? password : PASTED)[0] as string;
        expect(r.all, file).not.toMatch(/Unexpected token|Unexpected non-whitespace/);
        expect(r.all, file).not.toContain(`'${first}'`);
        expect(r.all, file).toContain("the file is not JSON");
      }
    }
    // a .json file shows its (masked) line with a caret, but never Node's quoted snippet, truncated or not
    writeFileSync(join(d, "bad.json"), `[${"x".repeat(30)}]\n`);
    const r = await cli(["status", "--config", "bad.json"], d);
    expect(r.all).not.toMatch(/"\.\.\. is not valid JSON|", ".*" is not valid/);
  });

  it("scrub: a secret is cut out in its JSON-escaped spelling too, and key shapes whatever their source", () => {
    const pw = 'pa"ss\\word!';
    expect(scrub(JSON.stringify({ message: `login as x with ${pw}` }), [pw])).not.toContain("ss\\\\word");
    expect(scrub(`fix: set ${PASTED} in .env`)).toBe("fix: set [redacted] in .env");
    expect(scrub("a cloud key api_0123456789abcdefXY here")).toBe("a cloud key [redacted] here");
    // Not key-shaped: kept.
    expect(scrub("GET /api/me/api-keys and umami_harness and api_key")).toBe("GET /api/me/api-keys and umami_harness and api_key");
    expect(scrub("/docs/api_authentication_guide and /docs/api_reference_for_webhooks")).toBe("/docs/api_authentication_guide and /docs/api_reference_for_webhooks");
    expect(scrub(`key api_${"AbCdEfGhIjKlMnOpQrStUvWxYz"} here`)).toBe("key [redacted] here");
    // snake_case paths with a digit in a word are not keys either (REVIEW-R3 NIT-6)
    expect(scrub("/docs/api_reference_v2_guide and /api_v1_endpoints_list")).toBe("/docs/api_reference_v2_guide and /api_v1_endpoints_list");
  });
});
