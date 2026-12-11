/**
 * The JSON envelope `umami-harness.v1`: one document on stdout for success and for error. Fields are added, never
 * removed or retyped, within v1 (docs/json-output.md).
 */
import { HarnessError } from "../errors.js";
import type { PrivacyFlag } from "../core/harness.js";
import { ENVELOPE_SCHEMA } from "../version.js";
export interface Warning {
    code: string;
    message: string;
}
export interface EnvelopeHead {
    command: string | null;
    generatedAt: string;
    umami: {
        flavor: string;
        baseUrl: string;
        version: {
            value: string;
            source: string;
        } | null;
    } | null;
    website: {
        key: string;
        id: string;
    } | null;
    privacy: PrivacyFlag | null;
}
export interface SuccessEnvelope extends EnvelopeHead {
    schema: typeof ENVELOPE_SCHEMA;
    ok: true;
    harness: {
        version: string;
    };
    data: unknown;
    warnings: Warning[];
}
export interface ErrorEnvelope extends EnvelopeHead {
    schema: typeof ENVELOPE_SCHEMA;
    ok: false;
    harness: {
        version: string;
    };
    error: {
        kind: string;
        code: string;
        message: string;
        fix?: string;
        status?: number;
        rule?: string;
        policy?: string;
        exitCode: number;
    };
    warnings: Warning[];
}
export declare function successEnvelope(head: EnvelopeHead, data: unknown, warnings: Warning[]): SuccessEnvelope;
export declare function errorEnvelope(head: EnvelopeHead, e: HarnessError, warnings: Warning[], policy?: string): ErrorEnvelope;
/** Any thrown value as a HarnessError: an unexpected one is an internal error (a bug). */
export declare function asHarnessError(e: unknown): HarnessError;
/** The text form of an error (stderr): the kind, the message, then fix and policy lines. */
export declare function errorText(e: HarnessError, o?: {
    policyRef?: string | undefined;
    debug?: boolean;
}): string;
