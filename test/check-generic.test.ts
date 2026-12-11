import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs script with no type declarations
import { TERMS, scan } from "../scripts/check-generic.mjs";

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

describe("check-generic", () => {
  it("the repository itself is clean", () => {
    expect(scan(ROOT)).toEqual([]);
  });

  it("fails on a planted hit, for every term, in any letter case (proved on a temp copy)", () => {
    const copy = temp();
    cpSync(join(ROOT, "src"), join(copy, "src"), { recursive: true });
    cpSync(SCRIPT, join(copy, "check-generic.mjs"));
    expect(run(copy).code).toBe(0);
    for (const term of TERMS as string[]) {
      writeFileSync(join(copy, "src", "planted.ts"), `// a note about ${term.toUpperCase()}\n`);
      expect(scan(copy), term).toEqual([{ file: join("src", "planted.ts"), line: 1, term }]);
    }
    // and the script itself exits 1 naming the file
    const r = run(copy);
    expect(r.code).toBe(1);
    expect(r.err).toContain("src/planted.ts:1");
  }, 30_000);

  it("does not match itself (the terms are split in its source)", () => {
    const copy = temp();
    cpSync(SCRIPT, join(copy, "check-generic.mjs"));
    expect(run(copy).code).toBe(0);
  });
});
