/**
 * Perform a plan's `todo` steps, in order, each through the admin allow-list. Every secret made here (the agent's
 * random password, its session token, the new key) is handed to `addSecrets` before it is sent anywhere, so no
 * output can carry it.
 */
import { type AdminNames } from "./guard.js";
import type { AdminHttp } from "./http.js";
import type { AdminState, Plan } from "./plan.js";
export interface AppliedKey {
    prefix: string;
    name: string;
    envFile: string;
    envAction: "replaced" | "appended" | "created";
    mode: string;
    previousMode: string | null;
    otherKeys: number;
}
export declare function applyPlan(o: {
    http: AdminHttp;
    adminToken: string;
    state: AdminState;
    plan: Plan;
    names: AdminNames;
    envFile: string;
    keyVar: string;
    keyName: string;
    addSecrets: (...s: string[]) => void;
    log: (line: string) => void;
}): Promise<{
    key: AppliedKey | null;
}>;
