/**
 * `doctor`: every check that decides whether umami-harness works in this project, in order, each
 * pass / warn / fail / skip with a fix. A check whose prerequisite failed is skipped. --offline stops after the
 * local checks. Runs without a config (that is its first check).
 */
import { type UmamiVersion } from "../client/detect.js";
import { type Env } from "../config/load.js";
import { type LoadedConfig } from "../config/types.js";
/** info: worth knowing, nothing to do (e.g. the exact Umami version is hidden by its telemetry setting). */
export type CheckStatus = "pass" | "info" | "warn" | "fail" | "skip";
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
    /** The total time one request may take (default 15 s here: doctor is a quick check). */
    timeoutMs?: number | undefined;
}
/**
 * Whether `file` is git-ignored in the checkout at `top`. Asks git (`git check-ignore`) when it can; without git, a
 * model: `.git/info/exclude`, then each .gitignore from the top down to the file's directory (a later match wins).
 * The model does not read core.excludesFile. `git: false` forces the model (tests); so does Windows.
 */
export declare function isGitIgnored(file: string, top: string, o?: {
    git?: boolean;
    platform?: string;
}): boolean;
/**
 * How a file that holds a credential could reach git: null when it cannot (outside a repository, or ignored and
 * untracked), "tracked" when git already tracks it, "not_ignored" when one `git add .` would commit it.
 */
export declare function secretFileExposure(file: string): {
    kind: "tracked" | "not_ignored" | "unverified";
    top: string;
    target: string;
} | null;
export declare function runDoctor(o: DoctorOptions): Promise<{
    data: DoctorData;
    loaded: LoadedConfig | null;
    version: UmamiVersion | null;
}>;
export declare function renderDoctor(d: DoctorData): string;
