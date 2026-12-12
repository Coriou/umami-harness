/**
 * The docs that are generated from the code (docs/privacy.md's rule table and attribution deltas) and the facts the
 * docs must keep in step with it (versions, every error / warning / finding code). `UPDATE_DOCS=1` rewrites the
 * generated blocks.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "../src/errors.js";
import { ATTRIBUTION_DELTAS, ATTRIBUTION_ENDPOINT, EVENT_ACQUISITION_FILTERS } from "../src/privacy/profiles.js";
import { RULES } from "../src/privacy/rules.js";
import { HARNESS_VERSION, SUPPORTED_UMAMI } from "../src/version.js";

const ROOT = join(import.meta.dirname, "..");
const read = (f: string): string => readFileSync(join(ROOT, f), "utf8");
const UPDATE = process.env.UPDATE_DOCS === "1";

function block(file: string, name: string, content: string): void {
  const text = read(file);
  const begin = `<!-- generated:${name}:begin -->\n`;
  const end = `<!-- generated:${name}:end -->`;
  const a = text.indexOf(begin);
  const b = text.indexOf(end);
  expect(a, `${file} has no ${name} block`).toBeGreaterThan(-1);
  const next = `${text.slice(0, a + begin.length)}${content}\n${text.slice(b)}`;
  if (UPDATE) writeFileSync(join(ROOT, file), next);
  else expect(text.slice(a + begin.length, b)).toBe(`${content}\n`);
}

describe("docs/privacy.md is generated from the guard", () => {
  it("the rule table", () => {
    const rows = RULES.map((r) => `| \`${r.id}\` | ${r.profiles.join(", ")} | ${r.refuses} |`);
    block("docs/privacy.md", "rules", ["| Rule | Profiles | Refuses |", "|---|---|---|", ...rows].join("\n"));
  });

  it("the attribution deltas", () => {
    const eps = ATTRIBUTION_DELTAS.eventAcquisitionEndpoints.map((p) => `\`${p}\``).join(", ");
    block("docs/privacy.md", "attribution-deltas", [
      "| Unlock | Precisely |",
      "|---|---|",
      `| \`${ATTRIBUTION_DELTAS.unlocked[0]}\` | \`${ATTRIBUTION_ENDPOINT.method} ${ATTRIBUTION_ENDPOINT.path}\` with \`${ATTRIBUTION_ENDPOINT.params.join(", ")}\` only: one conversion (a site path or an event name, rule \`attribution-shape\`), \`first-click\` or \`last-click\`. Never \`currency\`, never another filter. |`,
      `| \`${ATTRIBUTION_DELTAS.unlocked[1]}\` | \`${EVENT_ACQUISITION_FILTERS.join(", ")}\` (with digit-suffixed repeats and \`match\`) on ${eps}. Still refused on event-data, session-data, realtime and active. |`,
      "| Refused surfaces | The same as strict, except the attribution report itself; the saved-report form (`/reports/attribution`) stays refused. |",
    ].join("\n"));
  });
});

describe("the docs keep in step with the code", () => {
  it("README, CHANGELOG and the release URL carry this version", () => {
    const readme = read("README.md");
    expect(readme).toContain(`releases/download/v${HARNESS_VERSION}/umami-harness-${HARNESS_VERSION}.tgz`);
    expect(readme.match(/releases\/download\/v(\d+\.\d+\.\d+)\//g)?.every((m) => m.includes(`v${HARNESS_VERSION}/`))).toBe(true);
    expect(read("CHANGELOG.md")).toMatch(new RegExp(`^## \\[${HARNESS_VERSION.replaceAll(".", "\\.")}\\] - \\d{4}-\\d{2}-\\d{2}$`, "m"));
    expect(JSON.parse(read("package.json")).version).toBe(HARNESS_VERSION);
    // A released README describes the release: no notes about an unreleased checkout.
    expect(readme).not.toMatch(/unreleased|this checkout/i);
    expect(read("docs/json-output.md")).not.toMatch(/this checkout/i);
    for (const v of SUPPORTED_UMAMI.tested) {
      expect(readme, `README: Umami ${v}`).toContain(v);
      expect(read(".github/workflows/integration.yml"), `integration matrix: ${v}`).toContain(`"${v}"`);
    }
  });

  it("docs/json-output.md names every error, warning and finding code", () => {
    const doc = read("docs/json-output.md");
    const codes: string[] = [...Object.values(ERROR_CODES).flat()];
    const src = ["src/report/build.ts", "src/core/harness.ts", "src/cli/run.ts", "src/cli/commands/common.ts", "src/config/load.ts", "src/client/http.ts", "src/admin/plan.ts"]
      .map(read).join("\n");
    for (const m of src.matchAll(/code: "([a-z_]+)"/g)) codes.push(m[1] as string);
    for (const c of new Set(codes)) expect(doc, c).toContain(`\`${c}\``);
  });
});
