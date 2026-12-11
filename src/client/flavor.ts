/**
 * Self-hosted vs Umami Cloud. The guard always sees the self-hosted path (/api/…); the flavor maps it to the
 * URL actually requested. Cloud: base https://api.umami.is/v1 (optionally /eu or /us), the /api prefix dropped,
 * and the key sent both as a bearer and as x-umami-api-key (Umami's API client sends both; they must match).
 */

export type Flavor = "self-hosted" | "cloud";
export const CLOUD_BASE = "https://api.umami.is/v1";

/** The base URL of an instance config. */
export function baseUrlOf(instance: { url: string } | { cloud: true; region?: "eu" | "us" }): string {
  if ("cloud" in instance) return `${CLOUD_BASE}${instance.region ? `/${instance.region}` : ""}`;
  const u = new URL(instance.url);
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

/** The URL path for a guarded (self-hosted) path. */
export function urlPath(flavor: Flavor, path: string): string {
  return flavor === "cloud" ? path.replace(/^\/api(?=\/)/, "") : path;
}

/** The auth headers for a bearer value. */
export function authHeaders(flavor: Flavor, bearer: string | null): Record<string, string> {
  if (!bearer) return {};
  return flavor === "cloud" ? { authorization: `Bearer ${bearer}`, "x-umami-api-key": bearer } : { authorization: `Bearer ${bearer}` };
}
