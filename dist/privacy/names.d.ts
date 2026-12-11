/**
 * Property-name families shared by the privacy check and the guard: identifier-like names and acquisition-like
 * names. Names are compared after normalising (lower case, no `_`, `-`, `.` or spaces), so `user_id`, `userId`
 * and `User-ID` are one. Each family has EXACT names, EMBEDDED parts (matched inside a longer name: `userEmail`,
 * `billingPhone`), and PREFIXES or SUFFIXES. Short or ambiguous words stay exact: `ip` must not match `tooltip`
 * or `ship`, `tel` not `hotel`, `uid` not `guide`. Pure, no I/O.
 */
/**
 * 1. Identifier-shaped: a user-level id, a hash or token standing for one, contact details, order numbers.
 * The most likely silent privacy breakage in a tracking plan.
 */
export declare const IDENTIFIER_EXACT: readonly string[];
export declare const IDENTIFIER_EMBEDDED: readonly string[];
/** Suffixes: any vendor's `…CustomerId` (a commerce platform's customer id) too. */
export declare const IDENTIFIER_SUFFIXES: readonly string[];
/**
 * 2. Acquisition: how the visitor arrived, carried ON an event, which joins the event to its channel (conversion
 * attribution; Umami already records UTM and click ids per pageview from the URL, an event never needs them).
 * UTM parameters by prefix, the ad click ids, referrer, channel, campaign. Bare `source` and `medium` are
 * deliberately NOT here: in tracking plans `source` usually means "which button or surface fired it", so it
 * would flag legitimate events; `utm_source` is caught by the prefix.
 */
export declare const ACQUISITION_PREFIXES: readonly string[];
export declare const ACQUISITION_EXACT: readonly string[];
export declare const ACQUISITION_EMBEDDED: readonly string[];
export declare const normaliseName: (s: unknown) => string;
export type NameMatcher = (name: unknown) => boolean;
interface FamilySpec {
    exact?: readonly string[];
    embedded?: readonly string[];
    prefixes?: readonly string[];
    suffixes?: readonly string[];
}
/** A matcher for one family of names: exact, embedded, prefix, suffix, all normalised. */
export declare function family({ exact, embedded, prefixes, suffixes }: FamilySpec): NameMatcher;
export interface NameFamilies {
    isIdentifierLike: NameMatcher;
    isAcquisitionLike: NameMatcher;
}
/**
 * The two families, optionally NARROWED by a project (`privacy.extraIdentifierNames` /
 * `privacy.extraAcquisitionNames`: exact names added to each family). A project can add names, never remove one.
 */
export declare function nameFamilies(o?: {
    extraIdentifierNames?: readonly string[];
    extraAcquisitionNames?: readonly string[];
}): NameFamilies;
/** True when a property name looks like a user-level identifier (package families only). */
export declare const isIdentifierLike: NameMatcher;
/** True when a property name carries how the visitor arrived (package families only). */
export declare const isAcquisitionLike: NameMatcher;
export {};
