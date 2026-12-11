/**
 * The JSON envelope `umami-harness.v1`: one document on stdout for success and for error. Fields are added, never
 * removed or retyped, within v1 (docs/json-output.md).
 */

import { HarnessError, EXIT_CODES } from "../errors.js";
import type { PrivacyFlag } from "../core/harness.js";
import { ENVELOPE_SCHEMA, HARNESS_VERSION } from "../version.js";

export interface Warning {
  code: string;
  message: string;
}

export interface EnvelopeHead {
  command: string | null;
  generatedAt: string;
  umami: { flavor: string; baseUrl: string; version: { value: string; source: string } | null } | null;
  website: { key: string; id: string } | null;
  privacy: PrivacyFlag | null;
}

export interface SuccessEnvelope extends EnvelopeHead {
  schema: typeof ENVELOPE_SCHEMA;
  ok: true;
  harness: { version: string };
  data: unknown;
  warnings: Warning[];
}

export interface ErrorEnvelope extends EnvelopeHead {
  schema: typeof ENVELOPE_SCHEMA;
  ok: false;
  harness: { version: string };
  error: { kind: string; code: string; message: string; fix?: string; status?: number; rule?: string; policy?: string; exitCode: number };
  warnings: Warning[];
}

export function successEnvelope(head: EnvelopeHead, data: unknown, warnings: Warning[]): SuccessEnvelope {
  return { schema: ENVELOPE_SCHEMA, ok: true, command: head.command, generatedAt: head.generatedAt, harness: { version: HARNESS_VERSION }, umami: head.umami, website: head.website, privacy: head.privacy, data, warnings };
}

export function errorEnvelope(head: EnvelopeHead, e: HarnessError, warnings: Warning[], policy?: string): ErrorEnvelope {
  return {
    schema: ENVELOPE_SCHEMA, ok: false, command: head.command, generatedAt: head.generatedAt, harness: { version: HARNESS_VERSION }, umami: head.umami, website: head.website, privacy: head.privacy,
    error: {
      kind: e.kind, code: e.code, message: e.message,
      ...(e.fix ? { fix: e.fix } : {}), ...(e.status !== undefined ? { status: e.status } : {}), ...(e.rule ? { rule: e.rule } : {}), ...(policy ? { policy } : {}),
      exitCode: EXIT_CODES[e.kind],
    },
    warnings,
  };
}

/** Any thrown value as a HarnessError: an unexpected one is an internal error (a bug). */
export function asHarnessError(e: unknown): HarnessError {
  if (e instanceof HarnessError) return e;
  const message = e instanceof Error ? e.message : String(e);
  return new HarnessError({ kind: "internal", code: "INTERNAL", message: `internal error: ${message}`, fix: "this is a bug: please report it with the output of the same command run with UMAMI_HARNESS_DEBUG=1", cause: e });
}

/** The text form of an error (stderr): the kind, the message, then fix and policy lines. */
export function errorText(e: HarnessError, o: { policyRef?: string | undefined; debug?: boolean } = {}): string {
  return [
    `umami-harness: ${e.kind}: ${e.message}`,
    ...(e.fix ? [`  fix: ${e.fix}`] : []),
    ...(e.kind === "privacy_guard" && o.policyRef ? [`  policy: ${o.policyRef}`] : []),
    ...(o.debug && e.kind === "internal" && e.cause instanceof Error && e.cause.stack ? [e.cause.stack] : []),
  ].join("\n");
}
