/**
 * `doctor`: every check that decides whether umami-harness works in this project, in order, each
 * pass / warn / fail / skip with a fix. A check whose prerequisite failed is skipped. --offline stops after the
 * local checks. Runs without a config (that is its first check).
 */
import { type UmamiVersion } from "../client/detect.js";
import { type Env } from "../config/load.js";
import { type LoadedConfig } from "../config/types.js";
export type CheckStatus = "pass" | "warn" | "fail" | "skip";
export interface Check {
    id: string;
    status: CheckStatus;
    message: string;
    fix?: string;
    /** The configured website the check is about, when it is about one. */
    website?: string;
}
export interface DoctorData {
    config: string | null;
    checks: Check[];
    summary: Record<CheckStatus, number>;
}
export interface DoctorOptions {
    cwd: string;
    env: Env;
    configPath?: string | undefined;
    dotenvPath?: string | undefined;
    offline?: boolean;
    fetch?: typeof fetch | undefined;
    sleep?: ((ms: number) => Promise<void>) | undefined;
    now: number;
    nodeVersion?: string;
    addSecrets?: (...s: string[]) => void;
    log?: (line: string) => void;
}
/** Whether `file` is covered by a .gitignore between its directory and the repository top (simple matching). */
export declare function isGitIgnored(file: string, top: string): boolean;
export declare function runDoctor(o: DoctorOptions): Promise<{
    data: DoctorData;
    loaded: LoadedConfig | null;
    version: UmamiVersion | null;
}>;
export declare function renderDoctor(d: DoctorData): string;
