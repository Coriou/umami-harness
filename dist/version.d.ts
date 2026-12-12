/** The harness's own version (semver, independent of Umami's). Kept equal to package.json by a test. */
export declare const HARNESS_VERSION = "0.2.1";
/**
 * The Umami versions this release supports. `floor`: the oldest that works (self-hosted API keys and the
 * website-scoped report endpoints first appear in 3.4.0). `tested`: verified by the integration suite.
 * `cloud`: Umami Cloud is built from Umami's docs and API client, with no live test yet.
 */
export declare const SUPPORTED_UMAMI: Readonly<{
    readonly floor: "3.4.0";
    readonly tested: readonly string[];
    readonly cloud: "unverified";
}>;
/** A page of this release's documentation on GitHub (the package ships no docs/), pinned to the release tag. */
export declare const docsUrl: (path: string, anchor?: string) => string;
/** The JSON envelope's schema string. Changes only on a breaking change. */
export declare const ENVELOPE_SCHEMA = "umami-harness.v1";
/** `umami-harness 0.2.1 (Umami 3.4.0+, tested 3.4.0, 3.4.1, 3.5.1)` */
export declare const versionLine: () => string;
/** Compare two dotted versions numerically: negative when a < b. Non-numeric parts count as 0. */
export declare function compareVersions(a: string, b: string): number;
