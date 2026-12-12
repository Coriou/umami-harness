import { describe, expect, it } from "vitest";
import { parseArgs } from "../../src/cli/args.js";
import { journeys } from "../../src/cli/commands/journeys.js";
import { realtime } from "../../src/cli/commands/realtime.js";

describe("UNKNOWN_OPTION lists the options as help does (FINAL-REVIEW N3)", () => {
  const message = (c: typeof realtime): string => {
    try {
      parseArgs(["--city"], c.name, c.options);
    } catch (e) {
      return (e as Error).message;
    }
    throw new Error("no error");
  };
  it("never a hidden option; a profile-bound one only as such", () => {
    expect(message(realtime)).toBe("unknown option --city for realtime (its options: --all-hosts)");
    const j = message(journeys);
    expect(j).not.toMatch(/its options: [^;]*--segment/);
    expect(j).toMatch(/; under the attribution profile also --segment, --referrer/);
  });
});
