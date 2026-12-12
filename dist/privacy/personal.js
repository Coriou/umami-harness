/** What replaces a value the harness will not show (a personal-looking value, a filter value it never applies). */
export const WITHHELD = "(withheld)";
/*
 * What identifies a person, or works as a credential, in a value a visitor's browser sent: an e-mail address, a
 * phone number, or a long opaque id (a UUID, a hash, a long number, a random token). Ordinary site values pass:
 * dated or long slugs, SKUs, versions, locale paths, IP addresses and hostnames. test/privacy/personal.test.ts holds
 * both corpora.
 */
/** An e-mail address, plain or URL-encoded (`%40`). The local part never holds a `/`, so `/@scope/pkg` passes. */
const EMAIL = /[A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
/** Digit runs that read as phone-like but are dates, times, IPv4 addresses or ISBNs; blanked before the phone rules. */
const NOT_PHONE = [
    /(?<![0-9])\d{4}[-./_]\d{1,2}[-./_]\d{1,2}(?![0-9])/g, // 2026-12-11, 2026.12.11
    /(?<![0-9])\d{1,2}[-./_]\d{1,2}[-./_]\d{4}(?![0-9])/g, // 11-12-2026
    /(?<![0-9])\d{1,2}:\d{2}(?::\d{2})?(?![0-9])/g, // 10:30:00
    /(?<![0-9]|[0-9]\.)\d{1,3}(?:\.\d{1,3}){3}(?![0-9]|\.[0-9])/g, // 127.0.0.1, 192.168.100.200.nip.io
    /(?<![0-9])97[89]-\d{1,5}-\d{1,7}-\d{1,7}-[0-9X](?![0-9])/g, // ISBN-13
];
const AN = "A-Za-z0-9";
/** `+` and 8 to 15 digits, with separators: +33 6 12 34 56 78, +1-555-123-4567, +33612345678. */
const INTERNATIONAL = new RegExp(`(?<![${AN}])\\+\\d[\\d ().-]{6,20}\\d(?![${AN}])`, "g");
/** 9 to 15 digits in groups: 06 12 34 56 78, (555) 123-4567, 555.123.4567. */
const GROUPED = new RegExp(`(?<![${AN}+])\\(?\\d[\\d ().-]{7,20}\\d(?![${AN}])`, "g");
const digitCount = (s) => s.replace(/\D/g, "").length;
function hasPhone(s) {
    let t = s;
    for (const re of NOT_PHONE)
        t = t.replace(re, "~");
    for (const m of t.match(INTERNATIONAL) ?? [])
        if (digitCount(m) >= 8 && digitCount(m) <= 15)
            return true;
    for (const m of t.match(GROUPED) ?? [])
        if (/[ ().-]/.test(m) && digitCount(m) >= 9 && digitCount(m) <= 15)
            return true;
    return false;
}
/** A UUID; a run of 16+ hex characters with letters and digits (a hash, a reset token); a number of 10+ digits (a phone without separators, a customer or order id). */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const HEX = new RegExp(`(?<![${AN}])(?=[0-9a-f]*\\d)(?=[0-9a-f]*[a-f])[0-9a-f]{16,}(?![${AN}])`, "i");
const LONG_NUMBER = new RegExp(`(?<![${AN}])\\d{10,}(?![${AN}])`);
/** lower, upper or digit. */
const kind = (c) => (c >= "0" && c <= "9" ? 0 : c >= "a" && c <= "z" ? 1 : 2);
/**
 * A random token (base64, base64url, base36: a session or magic-link token, an OAuth code, a JWT part): a run of
 * 16+ characters of letters, digits, `_` and `-` whose pieces of 10+ characters switch between lower case, upper
 * case and digits at least 6 times and on at least 35% of adjacent pairs. Words do not: `iphone-15-pro-max-256gb` switches once,
 * `Getting-Started-With-OAuth2` about one pair in five, a random token about two in three.
 */
function hasRandomToken(s) {
    for (const run of s.match(/[A-Za-z0-9_-]{16,}/g) ?? []) {
        let pairs = 0;
        let switches = 0;
        for (const piece of run.split(/[_-]+/)) {
            if (piece.length < 10)
                continue; // a short piece is a word, a size or a deployment hash (abc123xyz)
            for (let i = 1; i < piece.length; i++) {
                pairs += 1;
                if (kind(piece[i - 1]) !== kind(piece[i]))
                    switches += 1;
            }
        }
        if (switches >= 6 && switches >= 0.35 * pairs)
            return true;
    }
    return false;
}
/**
 * A value a visitor's browser sent (a path, a page title, a query string, a referrer, a UTM or event-data value)
 * that could identify a person: an e-mail address, a phone number, or a long opaque id (UUID, hash, 10+ digit
 * number, random token). Such a value is withheld from an answer and refused as a filter.
 */
export function looksPersonal(v) {
    const s = String(v ?? "");
    return EMAIL.test(s) || hasPhone(s) || UUID.test(s) || HEX.test(s) || LONG_NUMBER.test(s) || hasRandomToken(s);
}
/**
 * A name the site chose, not a visitor (an event name, a hostname): withheld only when it holds an e-mail address or
 * a phone number (a visitor's data pasted into a name). Digits, dates, hashes and long names are a developer's
 * naming, never a person's data.
 */
export function nameLooksPersonal(v) {
    const s = String(v ?? "");
    return EMAIL.test(s) || hasPhone(s);
}
