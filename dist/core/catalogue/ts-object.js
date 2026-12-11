/**
 * A static reader of `export const <NAME> = { … }` (optionally `as const` / `satisfies …`) whose leaves are string
 * literals, nested up to 3 levels, read from a .ts/.js SOURCE without a toolchain. It is STRICT: comments are
 * dropped, every entry must be `key: "string"` or `key: { … }`, and anything else (a spread, a computed value, a
 * template literal, a fourth level) throws instead of returning a subset. An independent, cruder line count of the
 * entries must agree with the parse, or it throws: a layout the reader misunderstands never yields a subset.
 */
const fail = (file, msg) => new Error(`${file}: ${msg}`);
export const MAX_DEPTH = 3;
/**
 * Drop line and block comments IN SOURCE ORDER, outside strings: a small tokenizer, because two regex passes (block
 * comments first) let a line comment holding `/*` open a "block" that swallows real entries. Strings ('…', "…",
 * `…`, with backslash escapes) are copied untouched. Regex literals are not recognised.
 */
export function stripComments(s, file) {
    let out = "";
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === '"' || ch === "'" || ch === "`") {
            let j = i + 1;
            while (j < s.length && s[j] !== ch)
                j += s[j] === "\\" ? 2 : 1;
            if (j >= s.length)
                throw fail(file, "unterminated string");
            out += s.slice(i, j + 1);
            i = j;
        }
        else if (ch === "/" && s[i + 1] === "/") {
            const nl = s.indexOf("\n", i);
            if (nl === -1)
                break;
            i = nl - 1; // keep the newline
        }
        else if (ch === "/" && s[i + 1] === "*") {
            const end = s.indexOf("*/", i + 2);
            if (end === -1)
                throw fail(file, "unterminated block comment");
            out += " ";
            i = end + 1;
        }
        else {
            out += ch;
        }
    }
    return out;
}
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const KEY = String.raw `(?:\b\w+|"[^"\n]*"|'[^'\n]*')`;
const STRING = String.raw `(?:"[^"\n]*"|'[^'\n]*')`;
/**
 * The self-check: the number of `key: "string"` entries in the RAW block of `name`, counted line by line with a
 * deliberately different, cruder method (skip lines that start as a comment, cut a trailing ` //` comment, take
 * the text after a closing `*\/`). The block runs to the first line that starts with `}`.
 */
export function countEntriesByLine(source, name) {
    const block = new RegExp(String.raw `export const ${escapeRe(name)}\b[^=\n]*=\s*\{([\s\S]*?)\n\}`).exec(source);
    if (!block)
        return null;
    let n = 0;
    for (const raw of block[1].split("\n")) {
        let t = raw.trim();
        if (t.startsWith("/*"))
            t = t.includes("*/") ? t.slice(t.lastIndexOf("*/") + 2) : "";
        if (t.startsWith("//") || t.startsWith("*"))
            continue;
        t = t.replace(/\s\/\/.*$/, "");
        n += (t.match(new RegExp(`${KEY}\\s*:\\s*${STRING}`, "g")) ?? []).length;
    }
    return n;
}
/** The text between the brace at `open` and its matching close brace. */
function braceBody(src, open, file) {
    let depth = 0;
    for (let i = open; i < src.length; i++) {
        const ch = src[i];
        if (ch === '"' || ch === "'" || ch === "`") {
            const end = src.indexOf(ch, i + 1);
            if (end === -1)
                throw fail(file, "unterminated string");
            i = end;
        }
        else if (ch === "{")
            depth++;
        else if (ch === "}" && --depth === 0)
            return { body: src.slice(open + 1, i), end: i };
    }
    throw fail(file, "unbalanced braces");
}
const unquote = (k) => (k.startsWith('"') || k.startsWith("'") ? k.slice(1, -1) : k);
/** The leaves of an object body, in source order. */
function parseObject(body, file, where, depth, names) {
    let rest = body;
    const keys = new Set();
    const entry = new RegExp(String.raw `^\s*(\w+|"[^"\\\n]*"|'[^'\\\n]*')\s*:\s*`);
    for (;;) {
        rest = rest.replace(/^[\s,]+/, "");
        if (!rest)
            return;
        const k = entry.exec(rest);
        if (!k)
            throw fail(file, `${where} holds something other than "key: \\"name\\"" or "key: { … }" ("${rest.slice(0, 40).trim()}")`);
        const key = unquote(k[1]);
        if (keys.has(key))
            throw fail(file, `${where}.${key} appears twice`);
        keys.add(key);
        rest = rest.slice(k[0].length);
        const str = /^(?:"([^"\\\n]*)"|'([^'\\\n]*)')\s*(?:,|$)/.exec(rest);
        if (str) {
            names.push((str[1] ?? str[2]));
            rest = rest.slice(str[0].length);
            continue;
        }
        if (rest.startsWith("{")) {
            if (depth >= MAX_DEPTH)
                throw fail(file, `${where}.${key} nests deeper than ${MAX_DEPTH} levels`);
            const { body: inner, end } = braceBody(rest, 0, file);
            parseObject(inner, file, `${where}.${key}`, depth + 1, names);
            rest = rest.slice(end + 1);
            continue;
        }
        throw fail(file, `${where}.${key} is not a string literal or an object ("${rest.slice(0, 40).trim()}")`);
    }
}
/** The leaf strings of `export const <name> = { … }`, in source order. */
export function parseTsObjectCatalogue(source, name, file = "catalogue") {
    const src = stripComments(source, file);
    const decl = new RegExp(String.raw `export const ${escapeRe(name)}\b[^=\n{]*=\s*\{`).exec(src);
    if (!decl)
        throw fail(file, `no "export const ${name} = {" (did its shape change?)`);
    const { body } = braceBody(src, decl.index + decl[0].length - 1, file);
    const names = [];
    parseObject(body, file, name, 1, names);
    if (!names.length)
        throw fail(file, `${name} is empty`);
    const byLine = countEntriesByLine(source, name);
    if (byLine !== names.length) {
        throw fail(file, `parsed ${names.length} event names but an independent line count finds ${byLine ?? `no ${name} block closed by a "}" at the start of a line`} "key: name" entries in ${name}: a comment or a layout the reader does not understand (an entry after a block comment opened mid-line?); fix the layout or use kind "module" or "json" rather than trust a subset`);
    }
    return names;
}
