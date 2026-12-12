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
export const IDENTIFIER_EXACT = Object.freeze([
  "userId", "user_id", "accountId", "email", "phone", "customerId", "orderId", "cartId", "checkoutId", "fingerprintId",
  "visitorId", "authUserId", "submissionId", "ip", "distinctId", "sessionId", "deviceId",
  "uid", "clientId", "anonymousId", "orderNumber", "tel", "telephone", "mobileNumber", "ipAddress", "token",
]);
export const IDENTIFIER_EMBEDDED = Object.freeze(["email", "phone", "fingerprint"]);
/** Suffixes: any vendor's `…CustomerId` (a commerce platform's customer id) too. */
export const IDENTIFIER_SUFFIXES = Object.freeze(["hash", "token", "customerid", "userid", "visitorid", "sessionid", "distinctid", "orderid", "checkoutid", "accountid"]);

/**
 * 2. Acquisition: how the visitor arrived, carried ON an event, which joins the event to its channel (conversion
 * attribution; Umami already records UTM and click ids per pageview from the URL, an event never needs them).
 * UTM parameters by prefix, the ad click ids, referrer, channel, campaign. Bare `source` and `medium` are
 * deliberately NOT here: in tracking plans `source` usually means "which button or surface fired it", so it
 * would flag legitimate events; `utm_source` is caught by the prefix.
 */
export const ACQUISITION_PREFIXES = Object.freeze(["utm"]);
export const ACQUISITION_EXACT = Object.freeze(["gclid", "fbclid", "msclkid", "ttclid", "twclid", "li_fat_id", "dclid", "wbraid", "gbraid"]);
export const ACQUISITION_EMBEDDED = Object.freeze(["referrer", "referer", "channel", "campaign", "utmsource", "utmmedium", "utmterm", "utmcontent", ...ACQUISITION_EXACT]);

export const normaliseName = (s: unknown): string => String(s ?? "").toLowerCase().replace(/[\s_:.\-]/g, "");

export type NameMatcher = (name: unknown) => boolean;

interface FamilySpec {
  exact?: readonly string[];
  embedded?: readonly string[];
  prefixes?: readonly string[];
  suffixes?: readonly string[];
}

/** A matcher for one family of names: exact, embedded, prefix, suffix, all normalised. */
export function family({ exact = [], embedded = [], prefixes = [], suffixes = [] }: FamilySpec): NameMatcher {
  const set = new Set(exact.map(normaliseName));
  const [emb, pre, suf] = [embedded, prefixes, suffixes].map((xs) => xs.map(normaliseName).filter(Boolean)) as [string[], string[], string[]];
  return (name) => {
    const n = normaliseName(name);
    const device = /^(?:iphone|headphones?|microphones?)(?:model|color|brand|type|size)?$/.test(n);
    return set.has(n) || emb.some((e) => n.includes(e) && !(e === "phone" && device)) || pre.some((p) => n.startsWith(p)) || suf.some((s) => n.endsWith(s));
  };
}

export interface NameFamilies {
  isIdentifierLike: NameMatcher;
  isAcquisitionLike: NameMatcher;
}

/**
 * The two families, optionally NARROWED by a project (`privacy.extraIdentifierNames` /
 * `privacy.extraAcquisitionNames`: exact names added to each family). A project can add names, never remove one.
 */
export function nameFamilies(o: { extraIdentifierNames?: readonly string[]; extraAcquisitionNames?: readonly string[] } = {}): NameFamilies {
  return Object.freeze({
    isIdentifierLike: family({ exact: [...IDENTIFIER_EXACT, ...(o.extraIdentifierNames ?? [])], embedded: IDENTIFIER_EMBEDDED, suffixes: IDENTIFIER_SUFFIXES }),
    isAcquisitionLike: family({ exact: [...ACQUISITION_EXACT, ...(o.extraAcquisitionNames ?? [])], embedded: ACQUISITION_EMBEDDED, prefixes: ACQUISITION_PREFIXES }),
  });
}

const DEFAULT = nameFamilies();
/** True when a property name looks like a user-level identifier (package families only). */
export const isIdentifierLike: NameMatcher = DEFAULT.isIdentifierLike;
/** True when a property name carries how the visitor arrived (package families only). */
export const isAcquisitionLike: NameMatcher = DEFAULT.isAcquisitionLike;
