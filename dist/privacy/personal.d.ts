/** What replaces a value the harness will not show (a personal-looking value, a filter value it never applies). */
export declare const WITHHELD = "(withheld)";
/**
 * A value a visitor's browser sent (a path, a page title, a query string, a referrer, a UTM or event-data value)
 * that could identify a person: an e-mail address, a phone number, or a long opaque id (UUID, hash, 10+ digit
 * number, random token). Such a value is withheld from an answer and refused as a filter.
 */
export declare function looksPersonal(v: unknown): boolean;
/**
 * A name the site chose, not a visitor (an event name, a hostname): withheld only when it holds an e-mail address or
 * a phone number (a visitor's data pasted into a name). Digits, dates, hashes and long names are a developer's
 * naming, never a person's data.
 */
export declare function nameLooksPersonal(v: unknown): boolean;
