import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it("the seed refuses a non-loopback origin before fetching anything", () => {
  const dir = mkdtempSync(join(tmpdir(), "lab-safety-"));
  try {
    const stub = join(dir, "no-network.mjs");
    writeFileSync(stub, "globalThis.fetch = () => { throw Error('unexpected network call') };");
    for (const url of ["https://example.invalid", "http://localhost.example.invalid", "http://127.0.0.1@example.invalid"]) {
      const result = spawnSync(process.execPath, ["--import", stub, "scripts/lab/seed.mjs", "--url", url, "--out", join(dir, "lab.json")], { encoding: "utf8" });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("labs are local");
      expect(result.stderr).not.toContain("unexpected network call");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
