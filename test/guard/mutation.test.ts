import { describe, expect, it } from "vitest";
import { HarnessError } from "../../src/errors.js";
import { checkRequest, makeCheckRequest } from "../../src/privacy/guard.js";
import { PROFILES } from "../../src/privacy/profiles.js";
import { RULES, type GuardRule } from "../../src/privacy/rules.js";
import { REPRODUCTIONS, VALUE_PROPERTIES, W, type Reproduction } from "./reproductions.js";

type Check = ReturnType<typeof makeCheckRequest>;
const outcome = (check: Check, rep: Reproduction): { allowed: boolean; rule?: string | undefined } => {
  const profile = PROFILES[rep.profile];
  if (!profile) throw new Error(`profile ${rep.profile} is not defined`);
  try {
    check(rep.request.method, rep.request.path, rep.request.query ?? {}, {
      websiteId: W, profile, valueProperties: rep.request.ctx?.valueProperties ?? VALUE_PROPERTIES, countIdentified: rep.request.ctx?.countIdentified ?? false,
    });
    return { allowed: true };
  } catch (e) {
    expect(e).toBeInstanceOf(HarnessError);
    expect((e as HarnessError).kind).toBe("privacy_guard");
    return { allowed: false, rule: (e as HarnessError).rule };
  }
};
const without = (ids: readonly string[]): readonly GuardRule[] => RULES.filter((r) => !ids.includes(r.id));

describe("guard reproductions", () => {
  it("rule ids are unique", () => {
    expect(new Set(RULES.map((r) => r.id)).size).toBe(RULES.length);
  });

  it("every rule has at least one refused reproduction", () => {
    for (const rule of RULES) {
      if (!rule.profiles.some((p) => PROFILES[p])) continue;
      expect(REPRODUCTIONS.filter((x) => x.ruleId === rule.id && x.expect === "refused").length, rule.id).toBeGreaterThan(0);
    }
  });

  it("every reproduction has the expected outcome, refused by ITS rule", () => {
    for (const rep of REPRODUCTIONS) {
      const o = outcome(checkRequest, rep);
      expect(o.allowed, `${rep.ruleId} ${rep.request.path} ${JSON.stringify(rep.request.query)}`).toBe(rep.expect === "allowed");
      if (rep.expect === "refused") expect(o.rule, `${rep.request.path} ${JSON.stringify(rep.request.query)}`).toBe(rep.ruleId);
    }
  });
});

describe("mutation test: every rule is load-bearing", () => {
  for (const rule of RULES) {
    if (!rule.profiles.some((p) => PROFILES[p])) continue;
    const mine = REPRODUCTIONS.filter((x) => x.ruleId === rule.id && x.expect === "refused");
    if (!rule.backstop) {
      it(`without "${rule.id}", one of its reproductions gets through`, () => {
        const check = makeCheckRequest(without([rule.id]));
        expect(mine.some((rep) => outcome(check, rep).allowed), rule.id).toBe(true);
      });
    } else {
      const backstop = rule.backstop;
      it(`"${rule.id}" is defense in depth: without it ${backstop.join(", ")} still refuses; without both, a reproduction gets through`, () => {
        const alone = makeCheckRequest(without([rule.id]));
        for (const rep of mine) {
          const o = outcome(alone, rep);
          expect(o.allowed, `${rep.request.path}`).toBe(false);
        }
        const both = makeCheckRequest(without([rule.id, ...backstop]));
        expect(mine.some((rep) => outcome(both, rep).allowed), rule.id).toBe(true);
        // and the backstop alone (rule kept) still refuses them: each layer blocks on its own
        const backstopOnly = makeCheckRequest(without(backstop));
        for (const rep of mine) expect(outcome(backstopOnly, rep).allowed, `${rep.request.path}`).toBe(false);
      });
    }
  }
});
