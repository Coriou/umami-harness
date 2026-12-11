import { describe, expect, it } from "vitest";
import { detectVersion, versionVerdict } from "../../src/client/detect.js";
import { createUmamiClient, type ClientAuth } from "../../src/client/http.js";
import { W } from "../guard/reproductions.js";
import { scripted, type Scripted } from "../helpers.js";

const auth: ClientAuth = { kind: "api_key", token: async () => "k", refresh: async () => false, secrets: () => [] };
const detect = async (responses: Scripted[], flavor: "self-hosted" | "cloud" = "self-hosted") => {
  const f = scripted(responses);
  const c = createUmamiClient({ baseUrl: "http://lab.invalid", websiteId: W, auth, fetch: f.fetch, flavor, sleep: async () => {}, log: () => {} });
  return { v: await detectVersion(c, { now: () => 86_400_000 * 2 }), calls: f.calls.map((x) => x.url) };
};
const NEXT_404: Scripted = { status: 404, body: "<!DOCTYPE html><html>404</html>" };

describe("Umami version detection", () => {
  it("telemetry with a version is exact", async () => {
    const { v, calls } = await detect([{ status: 200, body: "!function(){'https://i.umami.is/a.png?v=3.5.1'}()" }]);
    expect(v).toEqual({ value: "3.5.1", source: "telemetry" });
    expect(calls).toEqual(["http://lab.invalid/api/scripts/telemetry"]);
  });

  it("no telemetry version: /api/config present → 3.4.x (when journeys exist), absent → >=3.5.0", async () => {
    expect((await detect([{ status: 200, body: "" }, { status: 200, body: { telemetryDisabled: true } }, { status: 200, body: [] }])).v).toEqual({ value: "3.4.x", source: "probe" });
    const r = await detect([{ status: 200, body: "" }, NEXT_404]);
    expect(r.v).toEqual({ value: ">=3.5.0", source: "probe" });
    expect(r.calls).toEqual(["http://lab.invalid/api/scripts/telemetry", "http://lab.invalid/api/config"]);
  });

  it("floor: a journeys route that 404s with a non-JSON page is below 3.4.0", async () => {
    const r = await detect([NEXT_404, { status: 200, body: {} }, NEXT_404]);
    expect(r.v).toEqual({ value: "<3.4.0", source: "probe" });
    expect(r.calls[2]).toBe(`http://lab.invalid/api/websites/${W}/journeys?startAt=86400000&endAt=172800000&steps=2`);
    // a JSON 404 (the website is not readable) does not mean an old version
    expect((await detect([NEXT_404, { status: 200, body: {} }, { status: 404, body: { error: "Not found" } }])).v.value).toBe("3.4.x");
  });

  it("an answer that fits none of the probes is unknown; Cloud is the flavor", async () => {
    expect((await detect([NEXT_404, { status: 403, body: {} }])).v).toEqual({ value: "unknown", source: "unknown" });
    expect((await detect([], "cloud")).v).toEqual({ value: "cloud", source: "flavor" });
  });

  it("verdict against SUPPORTED_UMAMI: tested, untested (newer), unsupported (older)", () => {
    const at = (value: string) => versionVerdict({ value, source: "telemetry" });
    expect(at("3.4.1")).toBe("tested");
    expect(at("3.5.0")).toBe("tested");
    expect(at("3.6.0")).toBe("version_untested");
    expect(at("3.3.9")).toBe("version_unsupported");
    expect(at("<3.4.0")).toBe("version_unsupported");
    expect(at("3.4.x")).toBe("tested");
    expect(at(">=3.5.0")).toBe("version_inexact"); // 3.5.1, or a later release nobody tested
    expect(at("cloud")).toBe("unknown");
  });
});
