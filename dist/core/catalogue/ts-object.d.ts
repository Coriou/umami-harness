/**
 * A static reader of `export const <NAME> = { … }` (optionally `as const` / `satisfies …`) whose leaves are string
 * literals, nested up to 3 levels, read from a .ts/.js SOURCE without a toolchain. It is STRICT: comments are
 * dropped, every entry must be `key: "string"` or `key: { … }`, and anything else (a spread, a computed value, a
 * template literal, a fourth level) throws instead of returning a subset. An independent, cruder line count of the
 * entries must agree with the parse, or it throws: a layout the reader misunderstands never yields a subset.
 */
export declare const MAX_DEPTH = 3;
/**
 * Drop line and block comments IN SOURCE ORDER, outside strings: a small tokenizer, because two regex passes (block
 * comments first) let a line comment holding `/*` open a "block" that swallows real entries. Strings ('…', "…",
 * `…`, with backslash escapes) are copied untouched. Regex literals are not recognised.
 */
export declare function stripComments(s: string, file: string): string;
/**
 * The self-check: the number of `key: "string"` entries in the RAW block of `name`, counted line by line with a
 * deliberately different, cruder method (skip lines that start as a comment, cut a trailing ` //` comment, take
 * the text after a closing `*\/`). The block runs to the first line that starts with `}`.
 */
export declare function countEntriesByLine(source: string, name: string): number | null;
/** The leaf strings of `export const <name> = { … }`, in source order. */
export declare function parseTsObjectCatalogue(source: string, name: string, file?: string): string[];
