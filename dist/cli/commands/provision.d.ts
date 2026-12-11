/**
 * `provision agent` and `provision check`: the agents' least-privilege credential on a self-hosted Umami, run by
 * the owner with the Umami ADMIN password in a file. The result is an API key of a view-only user, member of a team
 * that owns only the configured websites, written to the dotenv file.
 *
 *   agent   the plan (dry run), then with --apply only the missing steps, then the read-back.
 *   check   the read-back alone.
 *
 * The admin calls go through their own allow-list (admin/guard.ts); the read-only client's allow-list is not
 * widened. The admin's session token is held in memory only.
 */
import { type LoadedConfig } from "../../config/types.js";
import { type AppliedKey } from "../../admin/apply.js";
import type { AdminNames } from "../../admin/guard.js";
import { type Plan, type Step, type Transfer } from "../../admin/plan.js";
import { type ReadBack } from "../../admin/readback.js";
import type { ConfigCommand } from "../command.js";
export interface ProvisionData {
    mode: "dry-run" | "apply" | "check";
    instance: {
        baseUrl: string;
    };
    websites: {
        key: string;
        id: string;
        name: string;
    }[];
    envFile: string;
    keyVar: string;
    admin: string;
    agent: string;
    team: string;
    steps?: Step[];
    transfers?: Transfer[];
    shares?: Plan["shares"];
    key?: AppliedKey | null;
    writes?: string[];
    readBack: ReadBack | null;
}
/** The names provision uses, from the config (the team name defaults to "<first website key> (agents)"). */
export declare function adminNamesOf(loaded: LoadedConfig): AdminNames & {
    adminUsername: string;
};
export declare function renderReadBack(rb: ReadBack): string;
export declare function renderProvision(r: ProvisionData): string;
export declare const provision: ConfigCommand;
