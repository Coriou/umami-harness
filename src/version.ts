/** The harness's own version (semver, independent of Umami's). Kept equal to package.json by a test. */
export const HARNESS_VERSION = "0.2.1";

/**
 * The Umami versions this release supports. `floor`: the oldest that works (self-hosted API keys and the
 * website-scoped report endpoints first appear in 3.4.0). `tested`: verified by the integration suite.
 * `cloud`: Umami Cloud is built from Umami's docs and API client, with no live test yet.
 */
export const SUPPORTED_UMAMI = Object.freeze({
  floor: "3.4.0",
  tested: Object.freeze(["3.4.0", "3.4.1", "3.5.1"]),
  cloud: "unverified",
} as const);

/** A page of this release's documentation on GitHub (the package ships no docs/), pinned to the release tag. */
export const docsUrl = (path: string, anchor?: string): string =>
  `https://github.com/Coriou/umami-harness/blob/v${HARNESS_VERSION}/${path}${anchor ? `#${anchor}` : ""}`;

/** The JSON envelope's schema string. Changes only on a breaking change. */
export const ENVELOPE_SCHEMA = "umami-harness.v1";

/** `umami-harness 0.2.1 (Umami 3.4.0+, tested 3.4.0, 3.4.1, 3.5.1)` */
export const versionLine = (): string =>
  `umami-harness ${HARNESS_VERSION} (Umami ${SUPPORTED_UMAMI.floor}+, tested ${SUPPORTED_UMAMI.tested.join(", ")})`;

/** Compare two dotted versions numerically: negative when a < b. Non-numeric parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(".").map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
