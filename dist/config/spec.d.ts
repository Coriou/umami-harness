/**
 * The configuration file's schema, declared once. It drives the validator (validate.ts, every problem in one
 * run, with JSON paths and "did you mean" suggestions) and the JSON Schema (scripts/gen-schema.mjs writes
 * schema/config.schema.json from `toJsonSchema`). Rules that a JSON Schema cannot express (a timezone known to
 * Intl, a URL's shape, cross-field rules) are `check` functions here or in validate.ts, and are described in
 * docs/configuration.md.
 */
export declare const CONFIG_FILE = "umami-harness.config.json";
export declare const ACKNOWLEDGEMENTS: Readonly<{
    readonly attribution: "I understand that attribution joins conversions to how visitors arrived, and that this may need consent.";
}>;
/** The commands that read Umami (what `caveats[].commands` and `privacy.disabledCommands` may name). */
export declare const READ_COMMANDS: readonly string[];
export type Spec = {
    kind: "object";
    description?: string;
    properties: Record<string, Prop>;
} | {
    kind: "map";
    description?: string;
    keyPattern: RegExp;
    keyDescription: string;
    values: Spec;
    minProperties?: number;
    maxProperties?: number;
} | {
    kind: "string";
    description?: string;
    pattern?: RegExp;
    patternDescription?: string;
    schemaPattern?: RegExp;
    enum?: readonly string[];
    minLength?: number;
    maxLength?: number;
    check?: (v: string) => string | null;
} | {
    kind: "integer";
    description?: string;
    minimum: number;
    maximum: number;
} | {
    kind: "boolean";
    description?: string;
} | {
    kind: "const";
    description?: string;
    value: string | number | boolean;
} | {
    kind: "array";
    description?: string;
    items: Spec;
    minItems?: number;
    maxItems?: number;
    unique?: boolean;
} | {
    kind: "oneOf";
    description?: string;
    options: readonly Spec[];
    pick: (v: unknown) => number | null;
    mismatch: string;
};
export interface PropMeta {
    required?: boolean;
    default?: unknown;
}
export type Prop = Spec & PropMeta;
export declare const UUID_RE: RegExp;
export declare const KEY_RE: RegExp;
export declare const ENV_NAME_RE: RegExp;
/** The longest variable name a `*Env` field takes: a longer value is far more likely a pasted secret. */
export declare const ENV_NAME_MAX = 40;
/**
 * A `*Env` field holds the NAME of an environment variable. Its value is never echoed in an error: an easy
 * mistake is to paste the key or the password itself there, and the error would print it.
 */
export declare function envNameProblem(v: string, o?: {
    onCommandLine?: boolean;
}): string | null;
export declare const HOSTNAME_RE: RegExp;
export declare const SITE_PATH_RE: RegExp;
/** An ordered-funnel step: "path:/a" (a `*` only as the whole first or last segment: "path:/a/*", or a leading `*` segment) or "event:Any name". */
export declare const isOrderedStep: (s: string) => boolean;
export declare const IDENTIFIER_RE: RegExp;
export declare const PROPERTY_NAME_RE: RegExp;
/** The instance URL rule: an http(s) origin plus an optional base path; no query, fragment or userinfo. */
export declare function checkInstanceUrl(v: string): string | null;
export declare function checkTimezone(v: string): string | null;
export declare const CONFIG_SPEC: Spec;
type Json = Record<string, unknown>;
/** The JSON Schema (draft 2020-12) of a spec. */
export declare function toJsonSchema(spec: Spec): Json;
/** The whole schema document. */
export declare function configJsonSchema(version: string): Json;
export declare const schemaUrl: (version: string) => string;
export {};
