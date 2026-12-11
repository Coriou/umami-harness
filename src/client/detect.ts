/**
 * Umami version detection (status, doctor). Umami has no version endpoint, so:
 *   1. GET /api/scripts/telemetry: a `v=X.Y.Z` in the script gives the exact version (only when telemetry is on);
 *   2. else GET /api/config: 200 JSON → "3.4.x" (the route exists in 3.4), 404 → ">=3.5.0" (gone in 3.5.0);
 *   3. floor: GET /api/websites/:id/journeys (2 steps, the last day): a 404 with a non-JSON body → "<3.4.0".
 * Cloud: { value: "cloud", source: "flavor" }. Probes never throw for a 4xx; a network or 5xx failure does.
 */

import { compareVersions, SUPPORTED_UMAMI } from "../version.js";
import type { UmamiClient } from "./http.js";

export interface UmamiVersion {
  value: string;
  source: "telemetry" | "probe" | "flavor" | "unknown";
}

/** version_inexact: a probe range (telemetry off) that holds tested versions and later ones alike. */
export type VersionVerdict = "tested" | "version_inexact" | "version_untested" | "version_unsupported" | "unknown";

export async function detectVersion(client: UmamiClient, o: { now?: () => number } = {}): Promise<UmamiVersion> {
  if (client.flavor === "cloud") return { value: "cloud", source: "flavor" };
  const tele = await client.probe("/api/scripts/telemetry");
  const v = tele.status === 200 ? (tele.body as { version?: string | null } | null)?.version : null;
  if (v) return { value: v, source: "telemetry" };
  const config = await client.probe("/api/config");
  if (config.status === 200 && config.json) {
    return (await below34(client, o.now)) ? { value: "<3.4.0", source: "probe" } : { value: "3.4.x", source: "probe" };
  }
  if (config.status === 404) return { value: ">=3.5.0", source: "probe" };
  return { value: "unknown", source: "unknown" };
}

/** The floor probe: before 3.4.0 the journeys route does not exist (a Next.js 404 page, not JSON). */
async function below34(client: UmamiClient, now: () => number = Date.now): Promise<boolean> {
  const endAt = now();
  const r = await client.probe(`/api/websites/${client.websiteId}/journeys`, { startAt: endAt - 86_400_000, endAt, steps: 2 });
  return r.status === 404 && !r.json;
}

/** Where a detected version stands against SUPPORTED_UMAMI. */
export function versionVerdict(v: UmamiVersion): VersionVerdict {
  const { floor, tested } = SUPPORTED_UMAMI;
  const newest = tested[tested.length - 1] ?? floor;
  if (v.value === "<3.4.0") return "version_unsupported";
  if (v.value === "3.4.x") return "tested";
  if (v.value === ">=3.5.0") return "version_inexact"; // a probe range cannot tell 3.5.1 from a later one
  if (/^\d+\.\d+\.\d+$/.test(v.value)) {
    if (compareVersions(v.value, floor) < 0) return "version_unsupported";
    if (tested.includes(v.value)) return "tested";
    return compareVersions(v.value, newest) > 0 ? "version_untested" : "tested";
  }
  return "unknown";
}
