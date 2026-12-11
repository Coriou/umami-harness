import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs script with no type declarations
import { DENIED, entryOf, hitsIn, normalise, scan } from "../scripts/check-generic.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const SCRIPT = join(ROOT, "scripts", "check-generic.mjs");
const dirs: string[] = [];
const temp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "check-generic-"));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const run = (root: string): { code: number; err: string } => {
  try {
    execFileSync(process.execPath, [SCRIPT, root], { stdio: "pipe" });
    return { code: 0, err: "" };
  } catch (e) {
    const x = e as { status: number; stderr: Buffer };
    return { code: x.status, err: x.stderr.toString() };
  }
};

/**
 * A canary term is on the denylist so the mechanism can be proved here without a real term in this file. It is
 * spelled backwards, one word per string, so this source does not hold it in a form the guard would read.
 */
const CANARY_WORDS = ["yranac", "draug", "cireneg"].map((w) => [...w].reverse().join("")).reverse();
const canary = (sep: string): string => CANARY_WORDS.join(sep);

describe("check-generic", () => {
  it("the repository itself is clean", () => {
    expect(scan(ROOT)).toEqual([]);
  });

  it("holds digests only: no plaintext term in the script", () => {
    const entries = DENIED as [number, string, string][];
    expect(entries.length).toBeGreaterThanOrEqual(10);
    for (const [n, f, h] of entries) {
      expect(Number.isInteger(n) && n >= 5).toBe(true);
      expect(f).toMatch(/^[0-9a-f]{8}$/);
      expect(h).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(entries).toContainEqual(entryOf(canary(" ")));
    // no quoted lower-case word in the script is itself denied (the list is not spelled out anywhere)
    const words = readFileSync(SCRIPT, "utf8").match(/"[a-z ./-]{5,}"/g) ?? [];
    for (const w of words) expect(hitsIn(w.slice(1, -1)), w).toEqual([]);
  });

  it("fails on a planted term, in any case and with any separators (proved on a temp copy)", () => {
    const copy = temp();
    cpSync(join(ROOT, "src"), join(copy, "src"), { recursive: true });
    cpSync(SCRIPT, join(copy, "check-generic.mjs"));
    expect(run(copy).code).toBe(0);
    const term = normalise(canary(""));
    for (const spelled of [canary(" "), canary("-").toUpperCase(), canary("."), canary("_"), `https://www.${canary("")}.com/x`, `my${canary("")}store`]) {
      writeFileSync(join(copy, "src", "planted.ts"), `export const x = 1;\n// a note about ${spelled}\n`);
      expect(scan(copy), spelled).toEqual([{ file: join("src", "planted.ts"), line: 2, term }]);
    }
    const r = run(copy);
    expect(r.code).toBe(1);
    expect(r.err).toContain("src/planted.ts:2");
    // a near miss is not a hit
    writeFileSync(join(copy, "src", "planted.ts"), `// ${CANARY_WORDS.slice(0, 2).join(" ")} and ${CANARY_WORDS[2]}s elsewhere\n`);
    expect(scan(copy)).toEqual([]);
  }, 30_000);

  it("does not match itself", () => {
    const copy = temp();
    cpSync(SCRIPT, join(copy, "check-generic.mjs"));
    expect(run(copy).code).toBe(0);
  });
});
