/**
 * What `init` can learn from a project without a credential: the tracker tag's website id and the instance it
 * loads its script from, and the names (never the values) of Umami variables in .env files. Bounded: at most
 * MAX_FILES files, none over MAX_BYTES, generated and vendored directories skipped.
 */
export declare const MAX_FILES = 3000;
export declare const MAX_BYTES: number;
export interface Detected {
    kind: "website_id" | "script" | "env_name";
    /** The website id, the instance (URL or "cloud"), or the variable name. */
    value: string;
    /** file:line, relative to the root. */
    source: string;
}
/** The instance a tracker script URL points at: "cloud" for Umami Cloud, else the origin plus base path. */
export declare function instanceOfScript(src: string): string | null;
/** Scan `root` for the tracker tag and Umami variable names. */
export declare function detectProject(root: string, o?: {
    maxFiles?: number;
}): {
    found: Detected[];
    scanned: number;
    truncated: boolean;
};
