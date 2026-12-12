/**
 * Least-privilege proofs: when `provision check` (or `provision agent --apply`) has read every team and website as
 * the admin and the read-back passed, it records the date here, next to the login token cache (outside the project).
 * `doctor` cites it where the agent's own key cannot prove least privilege (Umami 3.4.x lists a team's websites only
 * to its owners and managers). A proof is for one instance, one agent user and one exact set of configured websites.
 */
import * as nodeFs from "node:fs";
type Fs = Pick<typeof nodeFs, "readFileSync" | "writeFileSync" | "chmodSync" | "renameSync" | "unlinkSync" | "mkdirSync">;
export interface Proof {
    provedAt: string;
}
/** The proofs file: beside the token cache. */
export declare const proofsFile: (tokenCacheFile: string) => string;
export declare function recordProof(file: string, o: {
    baseUrl: string;
    username: string;
    websiteIds: readonly string[];
    at: number;
}, fs?: Fs): void;
export declare function readProof(file: string, o: {
    baseUrl: string;
    username: string;
    websiteIds: readonly string[];
}, fs?: Fs): Proof | null;
export {};
