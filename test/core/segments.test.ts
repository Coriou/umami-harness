import { describe, expect, it } from "vitest";
import { HarnessError } from "../../src/errors.js";
import { sanitizeSegment, type SanitizedSegment } from "../../src/privacy/guard.js";
import { CLIENT_SIDE_NOTE, PER_HIT_NOTE, buildScope, describeFilter, directFilters, encodeFilters, hostFilter, pickSegment, refusalOf } from "../../src/core/segments.js";

const HOSTS = ["www.example.com"];
const seg = (id: string, name: string, parameters: object, type = "segment"): SanitizedSegment =>
  sanitizeSegment({ id, name, type, parameters, userId: "owner-uuid", websiteId: "w" }) as SanitizedSegment;

/** A segment of three referrers, any of them. */
const PRESS = seg("bdf8b620-19e6-4ef7-837c-699463f45532", "Press", {
  match: "any",
  filters: [
    { name: "referrer", operator: "eq", value: "news.example.org" },
    { name: "referrer", operator: "eq", value: "video.example" },
    { name: "referrer", operator: "eq", value: "m.video.example" },
  ],
});

const thrown = (f: () => unknown): HarnessError => {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(HarnessError);
    return e as HarnessError;
  }
  throw new Error("did not throw");
};

describe("refusalOf / pickSegment: what a segment may be applied with", () => {
  const all = [
    PRESS,
    seg("2", "Identified", { filters: [{ name: "distinctId", operator: "s", value: "" }] }),
    seg("3", "Props", { filters: [{ name: "path", operator: "eq", value: "/" }], sessionPropertyFilters: [{ propertyName: "plan", dataType: 1, operator: "eq", value: "x" }] }),
    seg("4", "Converters", { action: { type: "event", value: "signup_done" }, dateRange: "30day", filters: [{ name: "referrer", operator: "eq", value: "video.example" }] }, "cohort"),
    seg("5", "Readers", { action: { type: "path", value: "/blog" }, dateRange: "30day", filters: [] }, "cohort"),
    seg("6", "By event", { filters: [{ name: "event", operator: "eq", value: "signup_done" }, { name: "referrer", operator: "eq", value: "video.example" }] }),
    seg("7", "Lyon", { filters: [{ name: "city", operator: "eq", value: "Lyon" }] }),
    seg("8", "Odd", { filters: [{ name: "screen", operator: "eq", value: "1x1" }] }),
    seg("9", "Twin", { filters: [{ name: "path", operator: "eq", value: "/a" }] }),
    seg("10", "twin", { filters: [{ name: "path", operator: "eq", value: "/b" }] }),
    seg("12", "One invite", { filters: [{ name: "path", operator: "eq", value: "/invite/9f8e7d6c5b4a39281706f5e4d3c2b1a0" }] }),
    seg("11", "Readers by id", { action: { type: "path", value: "/blog" }, dateRange: "30day", filters: [{ name: "distinctId", operator: "s", value: "" }] }, "cohort"),
  ];

  it("applies a referrer segment, by name (any case) or by id", () => {
    expect(refusalOf(PRESS)).toBeNull();
    expect(pickSegment(all, "press").id).toBe(PRESS.id);
    expect(pickSegment(all, String(PRESS.id).toUpperCase()).name).toBe("Press");
  });

  it("refuses identity-like and event fields, session properties and event cohorts as privacy_guard, naming why", () => {
    const refused = (ref: string) => {
      const e = thrown(() => pickSegment(all, ref));
      expect(e.kind, ref).toBe("privacy_guard");
      expect(e.code).toBe("SEGMENT_REFUSED");
      return e.message;
    };
    expect(refused("One invite")).toMatch(/its path filter value looks personal.*could select one visitor/);
    expect(refused("Identified")).toMatch(/segment "Identified" is not applied: it filters on distinctId: identified-user ids/);
    expect(refused("Props")).toMatch(/session properties \(plan\).*identify\(\)/);
    expect(refused("Converters")).toMatch(/cohort of visitors who fired the event "signup_done".*conversion attribution/);
    expect(refused("By event")).toMatch(/filters on event: an event.*conversion attribution/);
    expect(refused("Lyon")).toMatch(/filters on city: a location too fine/);
    expect(refused("Odd")).toMatch(/filters on screen: a field this tool does not apply/);
    expect(refused("Readers by id")).toMatch(/cohort "Readers by id" is not applied: it filters on distinctId/);
  });

  it("an unknown, ambiguous or merely unsupported reference is a usage error", () => {
    expect(thrown(() => pickSegment(all, "nope"))).toMatchObject({ kind: "usage", code: "UNKNOWN_SEGMENT" });
    expect(thrown(() => pickSegment(all, "nope")).message).toMatch(/"Press" \(segment\)/);
    expect(thrown(() => pickSegment(all, "twin"))).toMatchObject({ code: "AMBIGUOUS_SEGMENT", message: expect.stringMatching(/names 2 segments.*pass the id/) });
    expect(thrown(() => pickSegment(all, "Readers"))).toMatchObject({ kind: "usage", message: expect.stringMatching(/cohort.*applies segments only/) });
    expect(thrown(() => pickSegment([seg("x", "Op", { filters: [{ name: "path", operator: "gt", value: "1" }] })], "Op")).message).toMatch(/operator "gt"/);
    expect(thrown(() => pickSegment([], "x")).message).toMatch(/no saved segment/);
    expect(refusalOf(seg("y", "M", { match: "most", filters: [{ name: "path", operator: "eq", value: "/" }] }))).toEqual({ privacy: false, reason: 'unknown match "most"' });
    expect(refusalOf(seg("z", "E", { filters: [] }))).toEqual({ privacy: false, reason: "it has no filter" });
    expect(refusalOf(seg("t", "T", { filters: [] }, "board"))).toEqual({ privacy: false, reason: 'unknown type "board"' });
  });

  it("refuses partial matches (contains, regex) on paths and titles: a pattern there is an oracle on withheld values (GLOBAL-A B1)", () => {
    for (const operator of ["c", "dnc", "re", "nre"]) {
      for (const name of ["path", "title"]) {
        const why = refusalOf(seg("p", "P", { filters: [{ name, operator, value: "jane" }] }));
        expect(why?.privacy, `${name} ${operator}`).toBe(true);
        expect(why?.reason).toMatch(/partial match/);
      }
    }
    expect(refusalOf(seg("p", "P", { filters: [{ name: "path", operator: "eq", value: "/blog" }] }))).toBeNull();
    expect(refusalOf(seg("p", "P", { filters: [{ name: "referrer", operator: "c", value: "news" }] }))).toBeNull();
  });
});

describe("buildScope: the filter parameters sent (Umami's own encoding of a segment)", () => {
  it("any of three referrers on ONE field is one IN filter, ANDed with the hostname", () => {
    const s = buildScope({ segment: PRESS, hosts: HOSTS });
    expect(s.query).toEqual({ hostname: "eq.www.example.com", referrer: "eq.news.example.org,video.example,m.video.example" });
    expect(s.query).not.toHaveProperty("match");
    expect(s.hostnames).toEqual(HOSTS);
    expect(s.notes).toEqual([CLIENT_SIDE_NOTE, PER_HIT_NOTE]);
    expect(s.description).toMatchObject({ segment: { id: PRESS.id, name: "Press", match: "any" }, applied: "referrer is news.example.org,video.example,m.video.example" });
  });

  it("any across different fields keeps match=any and drops the hostname filter (Umami would OR it in), and says so", () => {
    const mixed = seg("m", "Mixed", { match: "any", filters: [{ name: "referrer", operator: "eq", value: "a.example" }, { name: "utmSource", operator: "eq", value: "nl" }] });
    const s = buildScope({ segment: mixed, hosts: HOSTS });
    expect(s.query).toEqual({ referrer: "eq.a.example", utmSource: "eq.nl", match: "any" });
    expect(s.hostnames).toBe("all");
    expect(s.notes.join(" ")).toMatch(/counts cover all hostnames/);
    expect(s.description.applied).toBe("referrer is a.example OR utmSource is nl");
    expect(() => buildScope({ segment: mixed, direct: directFilters({ referrer: "b.example" }), hosts: HOSTS })).toThrow(/cannot be combined/);
  });

  it("all: repeats are suffixed as Umami does (path, path1…), direct filters ANDed after the segment's", () => {
    const both = seg("b", "Both", { filters: [{ name: "path", operator: "c", value: "/docs" }, { name: "path", operator: "neq", value: "/docs/x" }] });
    const s = buildScope({ segment: both, direct: directFilters({ referrer: "Video.example", utmSource: "partner" }), hosts: HOSTS });
    expect(s.query).toEqual({ hostname: "eq.www.example.com", path: "c./docs", path1: "neq./docs/x", referrer: "eq.video.example", utmSource: "eq.partner" });
    expect(s.description.applied).toBe("path contains /docs AND path is not /docs/x AND referrer is video.example AND utmSource is partner");
  });

  it("a segment's own hostname filter replaces the configured one; all hosts (or none configured) sends none", () => {
    const h = buildScope({ segment: seg("h", "Host", { filters: [{ name: "hostname", operator: "eq", value: "example.com" }] }), hosts: HOSTS });
    expect(h.query).toEqual({ hostname: "eq.example.com" });
    expect(h.hostnames).toMatch(/segment's hostname filter \(example\.com\)/);
    expect(buildScope({ direct: directFilters({ referrer: "a.example" }), hosts: "all" }).query).toEqual({ referrer: "eq.a.example" });
    expect(buildScope({ direct: directFilters({ referrer: "a.example" }), hosts: [] }).query).toEqual({ referrer: "eq.a.example" });
  });

  it("direct filters alone: no segment note; the per-hit note only for acquisition fields", () => {
    expect(buildScope({ direct: directFilters({ utmSource: "a,b" }), hosts: HOSTS })).toMatchObject({ query: { hostname: "eq.www.example.com", utmSource: "eq.a,b" }, notes: [PER_HIT_NOTE] });
    expect(buildScope({ segment: seg("p", "P", { filters: [{ name: "country", operator: "eq", value: "FR" }] }), hosts: HOSTS }).notes).toEqual([CLIENT_SIDE_NOTE]);
  });

  it("directFilters validates before anything is sent", () => {
    for (const bad of ["", ",", "a b.com", "https://a.com", "a.com/x", "-a.com"]) expect(() => directFilters({ referrer: bad }), bad).toThrow(HarnessError);
    for (const bad of ["", "a b", "x&y=1"]) expect(() => directFilters({ utmSource: bad }), bad).toThrow(HarnessError);
    expect(directFilters({ referrer: " a.com , B.com " })).toEqual([{ name: "referrer", operator: "eq", value: "a.com,b.com" }]);
    expect(directFilters({ referrer: ["a.com", "b.com"] })).toEqual([{ name: "referrer", operator: "eq", value: "a.com,b.com" }]);
    expect(directFilters({ referrer: "www.video.example,WWW.news.example.org" })[0]?.value).toBe("video.example,news.example.org");
    expect(encodeFilters([{ name: "x", operator: "eq", value: "1" }, { name: "x", operator: "eq", value: "2" }, { name: "x", operator: "eq", value: "3" }])).toEqual({ x: "eq.1", x1: "eq.2", x2: "eq.3" });
    expect(() => encodeFilters(Array.from({ length: 100 }, () => ({ name: "x", operator: "eq", value: "1" })))).toThrow("more than 99");
    expect(describeFilter({ name: "path", operator: "zz", value: "/" })).toBe("path zz /");
    expect(hostFilter(["a", "b"])).toEqual({ hostname: "eq.a,b" });
    // A hostname that starts with one of Umami's operator labels is still an equals filter on the whole name.
    for (const h of ["c.example.com", "s.example.com", "re.example.org", "eq.example.net", "gt.example.io"]) expect(hostFilter([h])).toEqual({ hostname: `eq.${h}` });
  });
});
