/**
 * The admin HTTP client (provision only). Every call goes through `request`, which asks the admin allow-list
 * (admin/guard.ts) first. GETs are retried on 429 / 5xx / network failures; writes never are. Redirects are never
 * followed (the admin token would travel).
 *
 * Secrets (the admin password, every session token, the agent's generated password, the new API key) only ever go
 * into a request body or the Authorization header. No message built here contains one, and every message is
 * scrubbed of all of them as a last line of defence. Nothing is cached on disk.
 */
import { type AdminNames } from "./guard.js";
export interface AdminHttpOptions {
    baseUrl: string;
    websiteIds: readonly string[];
    names: AdminNames;
    fetch?: typeof fetch | undefined;
    env?: Readonly<Record<string, string | undefined>>;
    secrets: () => readonly string[];
    sleep?: ((ms: number) => Promise<void>) | undefined;
    log?: (line: string) => void;
    maxTries?: number;
    timeoutMs?: number;
}
export interface AdminSession {
    token: string;
    user: {
        id?: string;
        username?: string;
        role?: string;
        isAdmin?: boolean;
        passwordChangeRequired?: boolean;
    };
}
export interface AdminHttp {
    request(method: "GET" | "POST", path: string, o?: {
        token?: string;
        query?: Record<string, unknown>;
        body?: unknown;
    }): Promise<unknown>;
    listAll(path: string, token: string, pageSize?: number): Promise<unknown[]>;
    login(username: string, password: string, who: string): Promise<AdminSession>;
    /** The non-login writes sent so far ("POST /api/…"). */
    readonly writes: string[];
    /** The ids the allow-list binds, learned from this client's own answers. */
    bound(): {
        agentUserId: string | null;
        agentsTeamId: string | null;
    };
}
export declare function createAdminHttp(o: AdminHttpOptions): AdminHttp;
