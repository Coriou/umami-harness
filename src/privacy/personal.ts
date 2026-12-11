/** What replaces a value the harness will not show (a personal-looking value, a filter value it never applies). */
export const WITHHELD = "(withheld)";

/**
 * A value that could be about a person, withheld from an answer even on an allowed property: an e-mail address,
 * a phone-like run of 8+ digits and separators, or a long token (24+ characters of letters, digits, `_`, `-`,
 * with at least one digit). Site paths, labels, sizes and codes pass.
 */
export function looksPersonal(v: unknown): boolean {
  const s = String(v ?? "");
  return /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(s) || /\+?\d[\d\s().-]{6,}\d/.test(s) || /(?=[\w-]*\d)[\w-]{24,}/.test(s);
}
