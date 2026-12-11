/**
 * Provision's read-back: the target state asserted, agent side through the READ-ONLY client (the guard, the key
 * from the dotenv file) and admin side from a fresh admin read. `provision check` is this alone.
 */
import { type UmamiClient } from "../client/http.js";
import { type AdminNames } from "./guard.js";
import type { AdminState, KeyProbe } from "./plan.js";
export interface ReadOnlyOptions {
    baseUrl: string;
    keyVar: string;
    fetch?: typeof fetch | undefined;
    env?: Readonly<Record<string, string | undefined>>;
    sleep?: ((ms: number) => Promise<void>) | undefined;
    log?: (line: string) => void;
}
/** A read-only client (the privacy guard, strict) bound to one website, with an API key. */
export declare function readOnlyClient(o: ReadOnlyOptions & {
    websiteId: string;
    key: string;
}): UmamiClient;
/** What the dotenv file's key is: missing, malformed, refused, or valid (with its user, from GET /api/me). */
export declare function probeKey(key: string | null | undefined, o: ReadOnlyOptions & {
    websiteId: string;
}): Promise<KeyProbe>;
export interface Assertion {
    id: string;
    ok: boolean;
    detail: string;
}
export interface ReadBack {
    ok: boolean;
    assertions: Assertion[];
}
export declare function readBack(o: ReadOnlyOptions & {
    state: AdminState;
    names: AdminNames;
    adminUser: {
        id: string;
        username: string;
    };
    key: string | null;
    recorderOff: boolean;
}): Promise<ReadBack>;
