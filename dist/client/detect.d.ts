/**
 * Umami version detection (status, doctor). Umami has no version endpoint, so:
 *   1. GET /api/scripts/telemetry: a `v=X.Y.Z` in the script gives the exact version (only when telemetry is on);
 *   2. else GET /api/config: 200 JSON → "3.4.x" (the route exists in 3.4), 404 → ">=3.5.0" (gone in 3.5.0);
 *   3. floor: GET /api/websites/:id/journeys (2 steps, the last day): a 404 with a non-JSON body → "<3.4.0".
 * Cloud: { value: "cloud", source: "flavor" }. Probes never throw for a 4xx; a network or 5xx failure does.
 */
import type { UmamiClient } from "./http.js";
export interface UmamiVersion {
    value: string;
    source: "telemetry" | "probe" | "flavor" | "unknown";
}
/** version_inexact: a probe range (telemetry off) that holds tested versions and later ones alike. */
export type VersionVerdict = "tested" | "version_inexact" | "version_untested" | "version_unsupported" | "unknown";
export declare function detectVersion(client: UmamiClient, o?: {
    now?: () => number;
}): Promise<UmamiVersion>;
/** Where a detected version stands against SUPPORTED_UMAMI. */
export declare function versionVerdict(v: UmamiVersion): VersionVerdict;
