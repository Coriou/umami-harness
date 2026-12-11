import type { ProfileName } from "../privacy/profiles.js";
export type CatalogueSource = {
    kind: "none";
} | {
    kind: "json";
    path: string;
} | {
    kind: "module";
    path: string;
    export: string;
} | {
    kind: "ts-object";
    path: string;
    export: string;
};
export interface FunnelConfig {
    label: string;
    aggregate?: {
        pages: string[];
        steps: string[];
        side: string[];
    };
    ordered?: {
        steps: string[];
        windowMinutes: number;
    };
}
export interface WebsiteConfig {
    id: string;
    hostnames: string[];
    timezone: string;
    defaultDays: number;
    staleHours: number;
    events: {
        catalogue: CatalogueSource;
        known: {
            name: string;
            reason: string;
        }[];
        legacy: ({
            prefix: string;
            reason: string;
        } | {
            name: string;
            reason: string;
        })[];
        valueProperties: string[];
    };
    funnels: Record<string, FunnelConfig>;
    defaultFunnel?: string;
    caveats: {
        at: string;
        commands: string[];
        text: string;
    }[];
    fixHints: {
        tracker?: string;
        events?: string;
        privacy?: string;
    };
}
export type InstanceConfig = {
    url: string;
} | {
    cloud: true;
    region?: "eu" | "us";
};
export interface HarnessConfig {
    $schema?: string;
    version: 1;
    instance: InstanceConfig;
    credentials: {
        apiKeyEnv: string;
        usernameEnv: string;
        passwordEnv: string;
    };
    dotenv: string | false;
    defaultWebsite?: string;
    websites: Record<string, WebsiteConfig>;
    privacy: {
        profile: ProfileName;
        acknowledge?: string;
        journeyMinVisits: number;
        minCount?: number;
        disabledCommands: string[];
        extraIdentifierNames: string[];
        extraAcquisitionNames: string[];
        policyRef?: string;
    };
    provision: {
        agentUsername: string;
        teamName?: string;
        keyNamePrefix: string;
        adminUsername: string;
        adminPasswordFileEnv: string;
    };
}
/** A config as loaded: the validated object, where it came from, and the project root (its directory). */
export interface LoadedConfig {
    readonly config: HarnessConfig;
    /** Absolute path of the file. */
    readonly file: string;
    /** The project root: the config file's directory. Every relative path in the config resolves from it. */
    readonly root: string;
    /** The file as shown in messages (relative to cwd when below it). */
    readonly display: string;
    /** True when found by discovery (not --config / UMAMI_HARNESS_CONFIG). */
    readonly discovered: boolean;
}
export declare const isCloud: (i: InstanceConfig) => i is {
    cloud: true;
    region?: "eu" | "us";
};
