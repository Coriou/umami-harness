import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { nodeTooOld } from "../src/cli/main.js";
import { EXIT_CODES, HarnessError } from "../src/errors.js";
import { HARNESS_VERSION, compareVersions, versionLine } from "../src/version.js";

describe("version", () => {
  it("HARNESS_VERSION equals package.json's version", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    expect(HARNESS_VERSION).toBe(pkg.version);
  });

  it("every place that names the release agrees: README's install URLs, the schema's $id, the CHANGELOG, the docs", async () => {
    const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    const { RELEASE_URL } = await import("../src/onboarding/package-json.js");
    const v = HARNESS_VERSION;
    // the release workflow packs package.json's name and version: `pnpm pack` names it <name>-<version>.tgz
    const pkg = JSON.parse(read("package.json")) as { name: string };
    expect(RELEASE_URL()).toBe(`https://github.com/Coriou/umami-harness/releases/download/v${v}/${pkg.name}-${v}.tgz`);
    const readme = read("README.md");
    expect(readme).toContain(RELEASE_URL());
    for (const m of readme.matchAll(/releases\/download\/(v[^/]+)\/umami-harness-([^\s)`]+)\.tgz/g)) expect([m[1], m[2]]).toEqual([`v${v}`, v]);
    expect((JSON.parse(read("schema/config.schema.json")) as { $id: string }).$id).toBe(`https://raw.githubusercontent.com/Coriou/umami-harness/v${v}/schema/config.schema.json`);
    expect(read("docs/configuration.md")).toContain(`umami-harness/v${v}/schema/config.schema.json`);
    expect(read("CHANGELOG.md")).toMatch(new RegExp(`^## \\[${v.replace(/\./g, "\\.")}\\] - \\d{4}-\\d{2}-\\d{2}$`, "m"));
    expect(read("CHANGELOG.md")).toContain(`[${v}]: https://github.com/Coriou/umami-harness/releases/tag/v${v}`);
  });

  it("the --version line names the floor and the tested versions", () => {
    expect(versionLine()).toBe(`umami-harness ${HARNESS_VERSION} (Umami 3.4.0+, tested 3.4.0, 3.4.1, 3.5.1)`);
  });

  it("compares versions numerically", () => {
    expect(compareVersions("3.10.0", "3.9.9")).toBeGreaterThan(0);
    expect(compareVersions("3.4.0", "3.4")).toBe(0);
    expect(compareVersions("3.4.1", "3.5.0")).toBeLessThan(0);
  });

  it("refuses Node.js below 22 with one line naming the version found", () => {
    expect(nodeTooOld("20.19.0")).toBe("umami-harness needs Node.js 22 or newer (found 20.19.0): install it from https://nodejs.org");
    expect(nodeTooOld("22.0.0")).toBeNull();
    expect(nodeTooOld("24.0.0")).toBeNull();
    expect(nodeTooOld("26.1.0")).toBeNull();
  });
});

describe("errors", () => {
  it("each kind has its exit code", () => {
    expect(EXIT_CODES).toEqual({ internal: 1, usage: 2, config: 3, auth: 4, privacy_guard: 5, upstream: 6, network: 7, findings: 10 });
    const e = new HarnessError({ kind: "privacy_guard", code: "PARAM_REFUSED", message: "m", fix: "f" });
    expect(e.exitCode).toBe(5);
    expect(e).toBeInstanceOf(Error);
  });
});

describe("the CLI entry", async () => {
  const { run, isMainModule } = await import("../src/cli/main.js");
  const { usageError, configError, authError, isHarnessError } = await import("../src/errors.js");
  it("answers --version through the dynamic import", async () => {
    const writes: string[] = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((s: string) => (writes.push(s), true)) as typeof process.stdout.write;
    try {
      expect(await run(["--version"])).toBe(0);
    } finally {
      process.stdout.write = orig;
    }
    expect(writes.join("")).toContain(`umami-harness ${HARNESS_VERSION}`);
    const errs: string[] = [];
    const origErr = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((s: string) => (errs.push(s), true)) as typeof process.stderr.write;
    try {
      const { main } = await import("../src/cli/main.js");
      expect(await main(["nothing"])).toBe(2);
    } finally {
      process.stderr.write = origErr;
    }
    expect(isMainModule(import.meta.url, undefined)).toBe(false);
    expect(isMainModule("not-a-url", "/nope")).toBe(false);
  });
  it("error shorthands carry their kind", () => {
    expect(usageError("BAD_VALUE", "m").exitCode).toBe(2);
    expect(configError("CONFIG_INVALID", "m", "f").fix).toBe("f");
    expect(isHarnessError(authError("CREDENTIAL_MISSING", "m"))).toBe(true);
    expect(isHarnessError(new Error("x"))).toBe(false);
  });
});
