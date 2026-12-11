import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "..", "src");
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));

describe("the CLI entry", () => {
  it("is imported by nothing but the library index: a module that imports it while its top-level await runs deadlocks the CLI", () => {
    const importers = files(SRC)
      .filter((f) => /from\s+["'](\.\.?\/)+(cli\/)?main\.js["']/.test(readFileSync(f, "utf8")))
      .map((f) => relative(SRC, f));
    expect(importers).toEqual(["index.ts"]);
  });
});
