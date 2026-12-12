import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, expectTypeOf, it } from "vitest";
import * as lib from "../src/index.js";
import { loadConfig } from "../src/config/load.js";
import { labFetch, loadLab } from "./lab.js";

const ROOT = join(import.meta.dirname, "..");
const PROJECT = join(ROOT, "test", "fixtures", "project-attribution");
const KEY = `umami_SENTINEL${"0123456789abcdefghijklmn"}`;

/**
 * The package's public runtime surface, pinned: a new export is a conscious change (SPEC §4). Nothing here takes a
 * profile, guard rules or name families to read Umami with: the only way to read is connect(), from a validated
 * config.
 */
const PUBLIC = [
  "BREAKDOWNS", "ENVELOPE_SCHEMA", "ERROR_CODES", "EXIT_CODES", "HARNESS_VERSION", "HarnessError", "PROFILES", "SUPPORTED_UMAMI", "TRAFFIC_MEANING", "WITHHELD",
  "checkRequest", "connect", "isAcquisitionLike", "isIdentifierLike", "loadConfig", "localDate", "looksPersonal", "main", "parseTsObjectCatalogue", "readCatalogue",
  "resolvePeriod", "run", "sanitizeResponse", "startOfDay", "validateConfig",
];

describe("the public exports", () => {
  it("are exactly the pinned list", () => {
    expect(Object.keys(lib).sort()).toEqual([...PUBLIC].sort());
  });

  it("offer no client factory, no scrubber and no way to read the credential", () => {
    for (const name of ["createUmamiClient", "scrub", "credentialEnv", "detectVersion", "createAuth"]) expect(lib).not.toHaveProperty(name);
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { exports: Record<string, unknown> };
    // No deep import path either: only the entry, the CLI entry and package.json are resolvable.
    expect(Object.keys(pkg.exports).sort()).toEqual([".", "./cli", "./package.json"]);
  });

  it("a harness exposes no secrets() and its config is deeply frozen; the privacy flag comes from the profile captured at connect", async () => {
    const lab = loadLab("3.5.1");
    const loaded = loadConfig({ cwd: PROJECT, env: {} });
    const h = lib.connect({ config: loaded, env: { UMAMI_API_KEY: KEY }, fetch: labFetch(lab).fetch, now: () => lab.now, sleep: async () => {} });
    expect(Object.isFrozen(lib.BREAKDOWNS.channel)).toBe(true);
    expect("secrets" in h).toBe(false);
    expect(Object.isFrozen(h.config.config.privacy)).toBe(true);
    expect(Object.isFrozen(h.config.config.websites)).toBe(true);
    expect(() => {
      (h.config.config.privacy as { profile: string }).profile = "strict";
    }).toThrow(TypeError);
    expect(h.privacyFlag(true)).toMatchObject({ profile: "attribution", widened: true, affected: true });
  });
});

it("types withheld counts and privacy metadata on the public answers", () => {
  type Events = Awaited<ReturnType<lib.Harness["events"]>>;
  expectTypeOf<Events["events"][number]["current"]>().toEqualTypeOf<number | null>();
  expectTypeOf<Events["filter"]>().toEqualTypeOf<lib.FilterInfo | undefined>();
  expectTypeOf<Events["privacy"]>().toEqualTypeOf<lib.PrivacyFlag | undefined>();
  expectTypeOf<lib.GoalData["sessions"]["delta"]>().toEqualTypeOf<number | null>();
  expectTypeOf<lib.EventSeriesData["events"][number]["counts"]>().toEqualTypeOf<(number | null)[]>();
  expectTypeOf<lib.OrderedFunnelData["steps"][number]["sessions"]>().toEqualTypeOf<number | null>();
  expectTypeOf<lib.JourneysData["journeys"][number]["count"]>().toEqualTypeOf<number | null>();
  expectTypeOf<lib.TrafficData["metrics"]["views"]["current"]>().toEqualTypeOf<number>();
});
