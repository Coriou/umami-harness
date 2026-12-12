import { HarnessError } from "../errors.js";
/** What replaces a value the harness will not show (a personal-looking value, a filter value it never applies). */
export const WITHHELD = "(withheld)";
/*
 * What identifies a person, or works as a credential, in a value a visitor's browser sent: an e-mail address, a
 * phone number, or a long opaque id (a UUID, a hash, a long number, a random token). Ordinary site values pass:
 * dated or long slugs, SKUs, versions, locale paths, IP addresses and hostnames. A value is also read
 * percent-decoded (twice at most), so `%2B33…` and `jane%40example%2Ecom` are caught like their plain forms.
 * test/privacy/personal.test.ts holds both corpora and the random-id floors.
 */
/**
 * An e-mail address, plain or URL-encoded (`%40`), with Unicode local parts and domains (`zoë@exämple.de`,
 * `jane@例え.jp`, punycode TLDs). The local part never holds a `/`, so `/@scope/pkg` passes.
 */
const EMAIL = /[\p{L}\p{M}\p{N}._%+-]+(?:@|%40)[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)*\.(?:\p{L}[\p{L}\p{M}]+|xn--[a-z0-9-]+)/iu;
/** The same, spelled out to dodge scrapers: `jane(at)example.com`, `jane [at] example [dot] com`. */
const AT = String.raw `\s*[(\[{]\s*at\s*[)\]}]\s*`;
const DOT = String.raw `(?:\s*[(\[{]\s*dot\s*[)\]}]\s*|\.)`;
const SPELLED_EMAIL = new RegExp(String.raw `[\p{L}\p{M}\p{N}._%+-]+${AT}[\p{L}\p{M}\p{N}-]+(?:${DOT}[\p{L}\p{M}\p{N}-]+)*${DOT}\p{L}{2,}`, "iu");
const hasEmail = (s) => EMAIL.test(s) || SPELLED_EMAIL.test(s);
const isbn10 = (m) => {
    const d = m.replace(/-/g, "").toUpperCase();
    if (!/^\d{9}[\dX]$/.test(d))
        return false;
    let sum = 0;
    for (let i = 0; i < 10; i++)
        sum += (10 - i) * (d[i] === "X" ? 10 : Number(d[i]));
    return sum % 11 === 0;
};
const octets = (m) => m.split(/[-.]/).every((o) => Number(o) <= 255);
/** Digit runs that read as phone-like but are dates, times, IPv4 addresses or ISBNs; blanked before the phone rules. */
const NOT_PHONE = [
    [/(?<=\/versions?\/)\d{1,4}\.\d{1,4}\.\d{1,4}(?=\/|$)/gi], // explicit version path
    [/(?<![0-9])\d{4}[-./_]\d{1,2}[-./_]\d{1,2}(?![0-9])/g], // 2026-12-11, 2026.12.11
    [/(?<![0-9])\d{1,2}[-./_]\d{1,2}[-./_]\d{4}(?![0-9])/g], // 11-12-2026
    [/(?<![0-9])\d{1,2}:\d{2}(?::\d{2})?(?![0-9])/g], // 10:30:00
    [/(?<![0-9]|[0-9]\.)\d{1,3}(?:\.\d{1,3}){3}(?![0-9]|\.[0-9])/g, octets], // 127.0.0.1, 192.168.100.200.nip.io
    [/(?<![0-9]|[0-9]-)\d{1,3}(?:-\d{1,3}){3}(?![0-9]|-[0-9])/g, octets], // ip-172-31-45-120.…compute.internal, 203-0-113-195.nip.io
    [/(?<![0-9])97[89]-\d{1,5}-\d{1,7}-\d{1,7}-[0-9X](?![0-9])/g], // ISBN-13
    [/(?<![0-9]|[0-9]-)\d{1,5}-\d{1,7}-\d{1,7}-[0-9X](?![0-9]|-[0-9])/g, isbn10], // ISBN-10, its check digit valid
];
const AN = "A-Za-z0-9";
/** `+` and 8 to 15 digits, with separators: +33 6 12 34 56 78, +1-555-123-4567, +33612345678. */
const INTERNATIONAL = new RegExp(`(?<![${AN}])\\+\\d[\\d ().-]{6,20}\\d(?![${AN}])`, "g");
/** 9 to 15 digits in groups: 06 12 34 56 78, (555) 123-4567, 555.123.4567. */
const GROUPED = new RegExp(`(?<![${AN}+])\\(?\\d[\\d ().-]{7,20}\\d(?![${AN}])`, "g");
const digitCount = (s) => s.replace(/\D/g, "").length;
function hasPhone(s) {
    let t = s;
    for (const [re, ok] of NOT_PHONE)
        t = t.replace(re, (m) => (!ok || ok(m) ? "~" : m));
    for (const m of t.match(INTERNATIONAL) ?? [])
        if (digitCount(m) >= 8 && digitCount(m) <= 15)
            return true;
    for (const m of t.match(GROUPED) ?? [])
        if (/[ ().-]/.test(m) && digitCount(m) >= 9 && digitCount(m) <= 15)
            return true;
    return false;
}
/** A UUID; a run of 16+ hex characters with letters and digits (a hash, a reset token). */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const HEX = new RegExp(`(?<![${AN}])(?=[0-9a-f]*\\d)(?=[0-9a-f]*[a-f])[0-9a-f]{16,}(?![${AN}])`, "i");
/**
 * A number of 10+ digits (a phone without separators, a customer or order id), unless what names it says it is a
 * product or a campaign: a path segment or query key just before it (`/p/4006381333931`, `?variant=44123456789012`,
 * `/campaigns/120208765432100123`), or the dimension the value belongs to (`utmCampaign`: `{{campaign.id}}` UTM
 * values; an event property named `product_id`, `variant`, `sku`…).
 */
const LONG_NUMBER = new RegExp(`(?<![${AN}])\\d{10,}(?![${AN}])`, "g");
const ID_WORDS = "p|dp|products?|items?|variants?|skus?|gtins?|eans?|upcs?|barcodes?|campaigns?|adgroups?|adsets?|ads?|creatives?|listings?|offers?|collections?";
const ID_KEY = new RegExp(`(?:^|[/?&#;_.-])(?:${ID_WORDS})(?:[_-]?ids?)?[/=:]$`, "i");
const ID_CONTEXT_WORD = new RegExp(`^(?:${ID_WORDS})$`, "i");
/** The words of a dimension or property name: `utmCampaign` → utm, campaign; `product_id` → product, id. */
const words = (name) => name.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).filter(Boolean);
/** A dimension or property name that names product or campaign ids (never a person's). */
export const isIdContext = (name) => typeof name === "string" && words(name).some((w) => ID_CONTEXT_WORD.test(w));
/** A national phone number written without separators (0 and 9 digits): a phone whatever the context. */
const NATIONAL_PHONE = new RegExp(`(?<![${AN}])0\\d{9}(?![${AN}])`);
function hasLongNumber(s, idContext) {
    if (idContext)
        return NATIONAL_PHONE.test(s);
    for (const m of s.matchAll(LONG_NUMBER))
        if (!ID_KEY.test(s.slice(0, m.index)))
            return true;
    return false;
}
/** lower, upper or digit. */
const kind = (c) => (c >= "0" && c <= "9" ? 0 : c >= "a" && c <= "z" ? 1 : 2);
const count = (s, re) => (s.match(re) ?? []).length;
/**
 * A random token (base64, base64url, base36, Crockford base32: a session or magic-link token, an OAuth code, a JWT
 * part, a cuid, a ULID, a nanoid), found in a run of 16+ characters of letters, digits, `_` and `-`, by any of:
 * 1. its pieces of 10+ characters switch between lower case, upper case and digits at least 6 times and on at least
 *    35% of adjacent pairs. Words do not: `iphone-15-pro-max-256gb` switches once, `Getting-Started-With-OAuth2`
 *    about one pair in five, a random token about two in three;
 * 2. a run of both cases switches on at least half of the pairs inside its pieces, at least 6 times (a nanoid with
 *    `_` or `-`, whose pieces are short);
 * 3. a single-case piece of 16+ letters and digits, without separators, alternates letters and digits: lower case
 *    (base36: cuid, PHP session ids) at least 2 runs of each, upper case (ULID) at least 3 of each. A word with a
 *    year suffix has one digit run; a tracking number (`1Z999AA10123456784`) two letter runs.
 * Probabilistic: a short random id (under 16 characters) passes, and about 1 in 14 random 16-character base36 ids.
 */
function hasRandomToken(s) {
    for (const run of s.match(/[A-Za-z0-9_-]{16,}/g) ?? []) {
        const pieces = run.split(/[_-]+/);
        let pairs = 0;
        let switches = 0;
        let allPairs = 0;
        let allSwitches = 0;
        for (const piece of pieces) {
            for (let i = 1; i < piece.length; i++) {
                const sw = kind(piece[i - 1]) !== kind(piece[i]) ? 1 : 0;
                allPairs += 1;
                allSwitches += sw;
                if (piece.length >= 10) {
                    pairs += 1; // a short piece is a word, a size or a deployment hash (abc123xyz)
                    switches += sw;
                }
            }
        }
        if (switches >= 6 && switches >= 0.35 * pairs)
            return true;
        if (/[a-z]/.test(run) && /[A-Z]/.test(run) && allSwitches >= 6 && allSwitches >= 0.5 * allPairs)
            return true;
        for (const p of pieces) {
            if (p.length < 16)
                continue;
            const min = /^[a-z0-9]+$/.test(p) ? 2 : /^[A-Z0-9]+$/.test(p) ? 3 : 0;
            if (min && count(p, /\d+/g) >= min && count(p, /[A-Za-z]+/g) >= min)
                return true;
        }
    }
    return false;
}
/** Percent-decodes the valid `%XX` sequences of `s`. */
const decodeOnce = (s) => s.replace(/(?:%[0-9A-Fa-f]{2})+/g, (m) => {
    try {
        return decodeURIComponent(m);
    }
    catch {
        // An invalid UTF-8 byte must not hide valid escapes in the same run.
        return Buffer.from(m.replaceAll("%", ""), "hex").toString("utf8");
    }
});
/**
 * Umami stores at most 500 characters of a path, title, referrer or event value; a longer value is not one of its
 * answers, and the rules are quadratic on very long input, so it is withheld whole, unread.
 */
export const MAX_READ = 2048;
/** The readings of a value: as sent, percent-decoded once and twice (double encoding), a form's `+` between digits as a space, and regex escapes removed. Bounded: 5 strings. */
function readings(v) {
    const s = String(v ?? "");
    const out = [s];
    let t = s;
    for (let i = 0; i < 2 && t.includes("%"); i++) {
        const d = decodeOnce(t);
        if (d === t)
            break;
        out.push(d);
        t = d;
    }
    const spaced = t.replace(/(?<=\d)\+(?=\d)/g, " ");
    if (spaced !== t)
        out.push(spaced);
    // A regular expression (a saved segment's `re` value) escapes its dots: `jane\.doe@example\.com`.
    const unescaped = t.replace(/\\(.)/g, "$1");
    if (unescaped !== t)
        out.push(unescaped);
    return out;
}
/**
 * A value a visitor's browser sent (a path, a page title, a query string, a referrer, a UTM or event-data value)
 * that could identify a person: an e-mail address, a phone number, or a long opaque id (UUID, hash, 10+ digit
 * number, random token). Such a value is withheld from an answer and refused as a filter. `context`: the dimension
 * or property the value belongs to (`utmCampaign`, `product_id`): one that names product or campaign ids lets a long
 * number through.
 */
export function looksPersonal(v, context) {
    if (String(v ?? "").length > MAX_READ)
        return true;
    const idContext = isIdContext(context);
    return readings(v).some((s) => hasEmail(s) || hasPhone(s) || UUID.test(s) || HEX.test(s) || hasLongNumber(s, idContext) || hasRandomToken(s));
}
/**
 * A name the site chose, not a visitor (an event name, a property name, a hostname): withheld only when it holds an
 * e-mail address or a phone number (a visitor's data pasted into a name). Digits, dates, hashes and long names are
 * a developer's naming, never a person's data.
 */
export function nameLooksPersonal(v) {
    if (String(v ?? "").length > MAX_READ)
        return true;
    return readings(v).some((s) => hasEmail(s) || hasPhone(s));
}
/**
 * A flag value that reads as one person's data (an e-mail address, a phone number, a long id) is a privacy refusal,
 * exit 5, like every other one; the value is not echoed. `name`: an event name, which the site chose, so only an
 * e-mail address or a phone number is refused (a digit, a date, a long number or a long name is ordinary naming).
 */
export function refusePersonal(flag, value, kind = "value", context) {
    if (value === undefined || !(kind === "name" ? nameLooksPersonal(value) : looksPersonal(value, context)))
        return;
    throw new HarnessError({
        kind: "privacy_guard", code: "PERSONAL_VALUE",
        message: `${flag} looks like personal data (an e-mail address, a phone number or a long identifier): umami-harness never asks Umami about one person`,
        fix: "this is the answer, not a syntax error: ask about a page or an event name instead",
    });
}
