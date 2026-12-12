/**
 * Least-privilege proofs: when `provision check` (or `provision agent --apply`) has read every team and website as
 * the admin and the read-back passed, it records the date here, next to the login token cache (outside the project).
 * `doctor` cites it where the agent's own key cannot prove least privilege (Umami 3.4.x lists a team's websites only
 * to its owners and managers). A proof is for one instance, one agent user and one exact set of configured websites.
 */
import * as nodeFs from "node:fs";
import { dirname, join } from "node:path";
import { writePrivateFile } from "./private-file.js";
const keyOf = (baseUrl, username, websiteIds) => [baseUrl, username, ...[...websiteIds].map((id) => id.toLowerCase()).sort()].join(" ");
/** The proofs file: beside the token cache. */
export const proofsFile = (tokenCacheFile) => join(dirname(tokenCacheFile), "proofs.json");
function readAll(file, fs) {
    try {
        const data = JSON.parse(fs.readFileSync(file, "utf8"));
        return data?.proofs && typeof data.proofs === "object" ? data.proofs : {};
    }
    catch {
        return {};
    }
}
export function recordProof(file, o, fs = nodeFs) {
    const proofs = readAll(file, fs);
    proofs[keyOf(o.baseUrl, o.username, o.websiteIds)] = { provedAt: new Date(o.at).toISOString() };
    const created = fs.mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    if (created !== undefined)
        fs.chmodSync(dirname(file), 0o700);
    writePrivateFile(file, `${JSON.stringify({ version: 1, proofs })}\n`, fs);
}
export function readProof(file, o, fs = nodeFs) {
    return readAll(file, fs)[keyOf(o.baseUrl, o.username, o.websiteIds)] ?? null;
}
