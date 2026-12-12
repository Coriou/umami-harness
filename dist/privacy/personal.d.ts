/** What replaces a value the harness will not show (a personal-looking value, a filter value it never applies). */
export declare const WITHHELD = "(withheld)";
/** A dimension or property name that names product or campaign ids (never a person's). */
export declare const isIdContext: (name: unknown) => boolean;
/**
 * Umami stores at most 500 characters of a path, title, referrer or event value; a longer value is not one of its
 * answers, and the rules are quadratic on very long input, so it is withheld whole, unread.
 */
export declare const MAX_READ = 2048;
/**
 * A value a visitor's browser sent (a path, a page title, a query string, a referrer, a UTM or event-data value)
 * that could identify a person: an e-mail address, a phone number, or a long opaque id (UUID, hash, 10+ digit
 * number, random token). Such a value is withheld from an answer and refused as a filter. `context`: the dimension
 * or property the value belongs to (`utmCampaign`, `product_id`): one that names product or campaign ids lets a long
 * number through.
 */
export declare function looksPersonal(v: unknown, context?: string): boolean;
/**
 * A name the site chose, not a visitor (an event name, a property name, a hostname): withheld only when it holds an
 * e-mail address or a phone number (a visitor's data pasted into a name). Digits, dates, hashes and long names are
 * a developer's naming, never a person's data.
 */
export declare function nameLooksPersonal(v: unknown): boolean;
/**
 * A flag value that reads as one person's data (an e-mail address, a phone number, a long id) is a privacy refusal,
 * exit 5, like every other one; the value is not echoed. `name`: an event name, which the site chose, so only an
 * e-mail address or a phone number is refused (a digit, a date, a long number or a long name is ordinary naming).
 */
export declare function refusePersonal(flag: string, value: string | undefined, kind?: "value" | "name", context?: string): void;
