/**
 * The request guard as data: an ordered list of rules, each with a stable id. `checkRequest` (guard.ts) runs the
 * rules of the active profile in order; the first that throws refuses the request. Every rule has reproductions in
 * test/guard/reproductions.ts, and a mutation test proves each rule is load-bearing: with the rule removed, at
 * least one of its reproductions gets through. A rule with a `backstop` is defense in depth (it exists for a
 * clearer refusal): its reproductions get through only when the backstop rules are removed too, and the test
 * proves exactly that.
 *
 * Pure functions, no I/O. Ported from the guard of the project this harness was extracted from, rule for rule.
 */
import { HarnessError } from "../errors.js";
import type { NameFamilies } from "./names.js";
import { type Endpoint, type Profile, type ProfileName } from "./profiles.js";
export type QueryValue = string | number | boolean;
/** A request as the rules see it (computed once by checkRequest). */
export interface GuardRequest {
    readonly method: string;
    /** The URL path, without a query string, as the self-hosted API spells it (/api/…). */
    readonly path: string;
    /** The query with undefined / null / "" values dropped. Values are unknown until `scalar-params` has run. */
    readonly query: Readonly<Record<string, unknown>>;
    /** The allow-list entry for (method, path) under the active profile, or null. */
    readonly endpoint: Endpoint | null;
    /** The website id the path names (`:id`), when the endpoint has one. */
    readonly pathWebsiteId: string | null;
    /** The query's keys without a trailing repeat suffix (referrer1 → referrer), as Umami reads them. */
    readonly bases: ReadonlySet<string>;
}
export interface GuardContext {
    /** The selected website: the only one `:id` may name. */
    readonly websiteId: string;
    readonly profile: Profile;
    /** The project's event properties whose aggregated values may be read (events.valueProperties). */
    readonly valueProperties: readonly string[];
    /** The name families (with the project's extra names). */
    readonly names: NameFamilies;
    /** The privacy check's one exception: metrics type=distinctId, reduced to a count in the client. */
    readonly countIdentified?: boolean;
}
export interface GuardRule {
    readonly id: string;
    readonly profiles: readonly ProfileName[];
    /** What it refuses, in one line (rendered in docs/privacy.md). */
    readonly refuses: string;
    /** Rules that also refuse this rule's reproductions (defense in depth); see the header. */
    readonly backstop?: readonly string[];
    check(req: GuardRequest, ctx: GuardContext): void;
}
export declare const baseOf: (k: string) => string;
/** A refusal. Never retried, never worked around. */
export declare function refusal(rule: string, code: string, req: Pick<GuardRequest, "method" | "path">, message: string, profile: ProfileName, fix?: string): HarnessError;
/** Umami's event-name column is varchar(50). */
export declare const EVENT_NAME_MAX = 50;
/**
 * An event name as Umami stores it: 1 to 50 characters, spaces, letter case and punctuation included
 * ("Signup button", "signup-click"). Refused: control characters, leading or trailing spaces, a comma (Umami reads
 * `a,b` in a filter as two values, and --steps separates steps with it), `?` or `#` (a query or a fragment), a URL,
 * a leading `/` (that reads as a path), and an e-mail address. Digits, dates and long names pass: the site chose them.
 */
export declare function isEventName(v: string): boolean;
/**
 * A site path as a step or a filter: `/`, then RFC 3986 path characters, at most 200. Never a query string, a
 * fragment or a comma. Umami's `*` wildcard is allowed ONLY as the whole first and/or last segment: `/blog/*`,
 * `/*`, a leading `*` segment (`*` + `/watches/x` matches every locale's page), or both. Umami 3.5 matches a `*`
 * anywhere (SQL LIKE), so a `*` inside a segment (`/account/jane.doe@example.c*`, `/account/*@example.com`) would
 * turn a goal or a funnel count into a character-by-character oracle on a value the personal-value rule withholds;
 * a whole-segment `*` cannot, as every literal segment is bounded by `/` or by the end of the value and is checked
 * like any other path. A middle `*` (`/fr/*` + `/pricing`) is refused on every version: Umami 3.4 honours `*` only
 * at the start or the end and would match it literally (a silent zero). Umami 3.4 also turns a leading or trailing
 * `*` into LIKE without escaping `_` and `%`, so a path with a `*` takes neither (a `_` would match any one
 * character). A path without a `*` is matched exactly and takes both.
 */
export declare const PATH_STEP: {
    test(v: string): boolean;
};
/** A step: a site path or a custom event name. Never a query string, never a URL. */
export declare const STEP: Readonly<Record<"path" | "event", {
    test(v: string): boolean;
}>>;
export declare const isStep: (v: string) => boolean;
/** A journey step as Umami answers it: a literal path or an event name. */
export declare const isAnsweredStep: (v: string) => boolean;
export declare const RULES: readonly GuardRule[];
