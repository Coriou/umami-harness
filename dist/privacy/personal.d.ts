/** What replaces a value the harness will not show (a personal-looking value, a filter value it never applies). */
export declare const WITHHELD = "(withheld)";
/**
 * A value that could be about a person, withheld from an answer even on an allowed property: an e-mail address,
 * a phone-like run of 8+ digits and separators, or a long token (24+ characters of letters, digits, `_`, `-`,
 * with at least one digit). Site paths, labels, sizes and codes pass.
 */
export declare function looksPersonal(v: unknown): boolean;
