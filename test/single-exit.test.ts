/**
 * Structural guarantees, checked on the source: ONE way out to the network (client/http.ts; admin/http.ts for
 * provisioning), ONE place that reads the process environment (config/load.ts, plus the Node check in cli/main.ts),
 * ONE place that starts a process (doctor.ts's read-only `git check-ignore`), and no way to pick the privacy profile except the project config (no --profile flag, no environment variable).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "src");
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
/** Source without comments (block and line), so a comment that names a forbidden thing does not count. */
const code = (file: string): string => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
const SOURCES = files(SRC).map((f) => ({ file: relative(SRC, f), code: code(f) }));
const offenders = (re: RegExp, allowed: readonly string[]): string[] => SOURCES.filter((s) => re.test(s.code) && !allowed.includes(s.file)).map((s) => s.file);

export const NETWORK = /\bfetch(Impl)?\s*\(|globalThis\.fetch|["'`](node:)?(http|https|http2|net|tls|dgram|undici)["'`]|\bXMLHttpRequest\b|\bWebSocket\b/;
export const CHILD = /["'`](node:)?child_process["'`]/;
export const ENV = /\bprocess\.env\b|\bprocess\[["']env["']\]/;

describe("single exits", () => {
  it("only client/http.ts (and admin/http.ts) touch the network", () => {
    expect(offenders(NETWORK, ["client/http.ts", "admin/http.ts"])).toEqual([]);
    expect(SOURCES.find((s) => s.file === "client/http.ts")?.code).toMatch(NETWORK);
  });

  it("only onboarding/doctor.ts starts a process (git check-ignore, read-only)", () => {
    expect(offenders(CHILD, ["onboarding/doctor.ts"])).toEqual([]);
    expect(SOURCES.find((s) => s.file === "onboarding/doctor.ts")?.code).toMatch(CHILD);
  });

  it("only config/load.ts and cli/main.ts read the process environment", () => {
    expect(offenders(ENV, ["config/load.ts", "cli/main.ts"])).toEqual([]);
  });

  it("the privacy profile comes from the config only: no --profile flag, no environment variable", () => {
    expect(offenders(/["'`]--profile\b|\bprofile:\s*\{\s*type:/, [])).toEqual([]);
    expect(offenders(/UMAMI_HARNESS_PROFILE|env(\.|\[["'])\w*PROFILE/i, [])).toEqual([]);
  });

  it("the patterns catch what they must (no vacuous pass)", () => {
    expect(NETWORK.test("await fetch(url)")).toBe(true);
    expect(NETWORK.test("const r = await fetchImpl(url, {})")).toBe(true);
    expect(NETWORK.test('import { request } from "node:https"')).toBe(true);
    for (const spec of ['"http"', "'https'", '"net"', '"undici"', '"node:http2"', '"tls"']) expect(NETWORK.test(`import x from ${spec}`), spec).toBe(true);
    expect(NETWORK.test('await import("node:http")')).toBe(true);
    expect(NETWORK.test('const scheme = "https:"; const u = "http://x"')).toBe(false);
    expect(NETWORK.test("const x = fetchy")).toBe(false);
    expect(CHILD.test('import { spawnSync } from "node:child_process"')).toBe(true);
    expect(CHILD.test("await import('child_process')")).toBe(true);
    expect(ENV.test("const e = process.env.X")).toBe(true);
    expect(ENV.test('process["env"]')).toBe(true);
    expect(code(join(SRC, "config", "dotenv.ts"))).not.toMatch(ENV); // its comment mentions process.env
  });
});
