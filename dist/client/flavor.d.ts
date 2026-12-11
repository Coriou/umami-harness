/**
 * Self-hosted vs Umami Cloud. The guard always sees the self-hosted path (/api/…); the flavor maps it to the
 * URL actually requested. Cloud: base https://api.umami.is/v1 (optionally /eu or /us), the /api prefix dropped,
 * and the key sent both as a bearer and as x-umami-api-key (Umami's API client sends both; they must match).
 */
export type Flavor = "self-hosted" | "cloud";
export declare const CLOUD_BASE = "https://api.umami.is/v1";
/** The base URL of an instance config. */
export declare function baseUrlOf(instance: {
    url: string;
} | {
    cloud: true;
    region?: "eu" | "us";
}): string;
/** The URL path for a guarded (self-hosted) path. */
export declare function urlPath(flavor: Flavor, path: string): string;
/** The auth headers for a bearer value. */
export declare function authHeaders(flavor: Flavor, bearer: string | null): Record<string, string>;
