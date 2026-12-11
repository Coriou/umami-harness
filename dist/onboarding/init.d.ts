/**
 * `init`: set umami-harness up in a project in one command. It finds the project root, detects the tracker tag
 * (website id, instance) and Umami variable names, optionally stores a key in the dotenv file, matches the website
 * through the API when a credential is available, writes a minimal strict config, installs the agent skill and an
 * npm script, warns when the dotenv file is not git-ignored, then runs doctor.
 *
 * Non-interactive with flags or --yes; on a terminal, missing values are asked for, with detected defaults.
 */
import { type Env } from "../config/load.js";
import type { InstanceConfig } from "../config/types.js";
import type { Prompt } from "../cli/command.js";
import { type Detected } from "./detect.js";
export declare const SCHEMA_URL: (v?: string) => string;
/** The project root: the nearest directory upward holding package.json or .git, else `cwd`. */
export declare function projectRoot(cwd: string): string;
export interface InitOptions {
    cwd: string;
    env: Env;
    now: number;
    url?: string | undefined;
    cloud?: boolean;
    region?: string | undefined;
    websiteId?: string | undefined;
    websiteName?: string | undefined;
    key?: string | undefined;
    hostname?: string | undefined;
    timezone?: string | undefined;
    /** claude | agents | none; undefined: decided by --yes / the prompt. */
    skill?: string | undefined;
    /** --agents-md [FILE]: "" for the default file. */
    agentsMd?: string | undefined;
    /** The npm script name; null with --no-script. */
    script?: string | null | undefined;
    /** --npx: the script runs the pinned npx form instead of adding a devDependency. */
    npx?: boolean;
    yes?: boolean;
    force?: boolean;
    prompt?: Prompt | undefined;
    fetch?: typeof fetch | undefined;
    sleep?: ((ms: number) => Promise<void>) | undefined;
    addSecrets: (...s: string[]) => void;
    log: (line: string) => void;
}
export interface FileChange {
    path: string;
    action: string;
    note?: string;
}
export interface InitData {
    root: string;
    config: string;
    detected: Detected[];
    website: {
        key: string;
        id: string;
        name: string | null;
        hostnames: string[];
        timezone: string;
        source: string;
    };
    instance: InstanceConfig;
    credential: {
        variable: string;
        source: "flag" | "environment" | ".env" | null;
    };
    run: string;
    files: FileChange[];
    warnings: string[];
    next: string[];
}
/** A config key from a website name or hostname. */
export declare function websiteKey(name: string | null | undefined, hostname?: string): string;
export declare function runInit(o: InitOptions): Promise<InitData>;
export declare function renderInit(d: InitData, doctorText: string | null): string;
