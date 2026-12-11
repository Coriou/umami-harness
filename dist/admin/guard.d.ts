/**
 * The admin allow-list, used by `provision` only. It is separate from the read-only client (client/http.ts and
 * privacy/*, which never write and never see an admin credential): this module allows exactly the calls that give
 * the agents their least-privilege access, each with the request bodies it may carry. Anything else is refused
 * before it leaves the process.
 *
 * Path placeholders are BOUND, never "any id": `:site` is one of the configured websites, `:agent` the agent user's
 * id and `:team` the agents' team's id. The last two are learned by the admin client from its own listings and
 * create answers (admin/http.ts); until an id is known, a call that needs it is refused.
 */
import { HarnessError } from "../errors.js";
/** The agent's roles: package constants, never config (a wider role would defeat the purpose). */
export declare const AGENT_ROLE = "view-only";
export declare const AGENT_TEAM_ROLE = "team-view-only";
/** The names the plan uses, from the config's `provision` block. */
export interface AdminNames {
    agentUsername: string;
    teamName: string;
    keyNamePrefix: string;
}
export interface AdminContext {
    /** The configured websites: the only ones `:site` may name. */
    websiteIds: readonly string[];
    agentUserId: string | null;
    agentsTeamId: string | null;
}
type Validator = (v: unknown, ctx: AdminContext) => boolean;
export interface AdminEndpoint {
    readonly method: "GET" | "POST";
    readonly path: string;
    readonly anonymous?: boolean;
    readonly query?: readonly string[];
    readonly body?: {
        readonly required?: Readonly<Record<string, Validator>>;
        readonly optional?: Readonly<Record<string, Validator>>;
    };
}
export declare const isUuid: (v: unknown) => v is string;
/** `v` is the given id, known (non-null) and equal ignoring case. */
export declare const sameId: (v: unknown, known: string | null | undefined) => boolean;
/** The calls provision may make, for the configured names. */
export declare function adminEndpoints(names: AdminNames): readonly AdminEndpoint[];
/** A request the admin allow-list refuses. Never retried, never worked around. */
export declare function adminRefusal(message: string): HarnessError;
/**
 * Throws a privacy_guard/ADMIN_REFUSED error unless (method, path, query, body) is on the allow-list with its ids
 * bound. A refused body value is never quoted (it may be a password).
 */
export declare function checkAdminRequest(endpoints: readonly AdminEndpoint[], names: AdminNames, method: string, path: string, o: {
    query?: Record<string, unknown>;
    body?: unknown;
    ctx: AdminContext;
}): {
    anonymous: boolean;
};
export {};
