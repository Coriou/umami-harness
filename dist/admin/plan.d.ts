/**
 * Provision's plan: read the instance's state as admin, then one step per part of the target state, each
 * satisfied / todo / available / blocked. The target state, for the configured websites:
 *   user        the agent user, global role view-only (created with a random password, never shown)
 *   team        the agents' team, the admin its owner, owning ONLY the configured websites
 *   membership  the agent a team-view-only member of it
 *   transfer:K  each configured website K moved to that team (the dry run lists who loses access)
 *   recorder:K  session replay / heatmaps OFF, only with --recorder-off (otherwise "available" when on)
 *   key         an API key of the agent in the dotenv file
 */
import { type AdminNames } from "./guard.js";
import type { AdminHttp } from "./http.js";
export interface StateUser {
    id: string;
    username: string;
    role: string;
}
export interface StateMember {
    userId: string;
    username: string | null;
    role: string;
}
export interface StateTeam {
    id: string;
    name: string;
    members: StateMember[];
}
export interface StateWebsite {
    id: string;
    name: string;
    domain?: string;
    teamId: string | null;
    userId: string | null;
}
export interface StateSite extends StateWebsite {
    key: string;
    recorderOn: boolean;
    replay: {
        replayEnabled: boolean;
        heatmapEnabled: boolean;
    };
    shares: {
        count: number;
        links: {
            createdAt: string | null;
            sections: string[];
        }[];
    };
}
export interface AdminState {
    users: StateUser[];
    teams: StateTeam[];
    websites: StateWebsite[];
    sites: StateSite[];
}
/** Everything the plan needs, read as admin. Only the fields used are kept (listings carry share slugs: dropped). */
export declare function readState(http: AdminHttp, token: string, sites: readonly {
    key: string;
    id: string;
}[]): Promise<AdminState>;
export type KeyProbe = {
    status: "missing";
} | {
    status: "malformed";
} | {
    status: "refused";
    prefix: string;
} | {
    status: "valid";
    prefix: string;
    user: {
        id?: string;
        username?: string;
        role?: string;
        isAdmin?: boolean;
    };
};
export type StepStatus = "satisfied" | "todo" | "done" | "available" | "blocked";
export interface Step {
    id: string;
    status: StepStatus;
    detail: string;
}
export interface Transfer {
    website: string;
    from: {
        kind: "team" | "user" | "none";
        id: string | null;
        name: string | null;
    };
    losesAccess: {
        username: string;
        role: string;
    }[];
    adminKeepsAccess: true;
    fromKeeps: {
        id: string;
        name: string;
    }[];
}
export interface Plan {
    steps: Step[];
    transfers: Transfer[];
    shares: {
        website: string;
        count: number;
        links: {
            createdAt: string | null;
            sections: string[];
        }[];
    }[];
    blocked: Step[];
}
export interface PlanOptions {
    names: AdminNames;
    adminUser: {
        id: string;
        username: string;
    };
    keyProbe: KeyProbe;
    recorderOff: boolean;
    /** The dotenv file as shown, and the key variable. */
    envFile: string;
    keyVar: string;
    keyName: string;
    /** Whether the file has a key line (null: the file does not exist). */
    envFileHasKeyLine: boolean | null;
}
export declare function buildPlan(state: AdminState, o: PlanOptions): Plan;
