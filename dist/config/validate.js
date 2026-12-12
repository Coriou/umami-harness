/**
 * Config validation: structure from the declarative spec (spec.ts), then the rules across fields. Every problem
 * is collected and reported in one run, each with its JSON path. Unknown keys are errors, with a suggestion.
 */
import { HarnessError } from "../errors.js";
import { HARNESS_VERSION } from "../version.js";
import { nameFamilies } from "../privacy/names.js";
import { ACKNOWLEDGEMENTS, CONFIG_FILE, CONFIG_SPEC } from "./spec.js";
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const show = (v) => {
    const s = JSON.stringify(v);
    return s === undefined ? String(v) : s.length > 60 ? `${s.slice(0, 57)}…` : s;
};
const typeName = (v) => (v === null ? "null" : Array.isArray(v) ? "an array" : typeof v === "object" ? "an object" : `a ${typeof v}`);
const join = (base, key) => (typeof key === "number" ? `${base}[${key}]` : base ? `${base}.${key}` : key);
/** Levenshtein distance, for "did you mean". */
export function distance(a, b) {
    const m = a.length;
    const n = b.length;
    const row = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
        let prev = row[0];
        row[0] = i;
        for (let j = 1; j <= n; j++) {
            const tmp = row[j];
            row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
            prev = tmp;
        }
    }
    return row[n];
}
export function suggest(key, known) {
    let best = null;
    let bestD = Infinity;
    for (const k of known) {
        const d = distance(key.toLowerCase(), k.toLowerCase());
        if (d < bestD) {
            best = k;
            bestD = d;
        }
    }
    return best !== null && bestD <= Math.max(2, Math.floor(key.length / 3)) ? best : null;
}
/** Validate `v` against `spec`, pushing problems; returns the value with defaults applied. */
function walk(spec, v, path, problems) {
    const p = (message) => {
        problems.push({ path: path || "(top level)", message });
        return v;
    };
    switch (spec.kind) {
        case "object": {
            if (!isObj(v))
                return p(`must be an object (got ${typeName(v)})`);
            const out = {};
            const known = Object.keys(spec.properties);
            for (const k of Object.keys(v)) {
                if (!(k in spec.properties)) {
                    const s = suggest(k, known);
                    problems.push({ path: join(path, k), message: `unknown key${s ? ` (did you mean "${s}"?)` : ` (known: ${known.join(", ")})`}` });
                }
            }
            for (const [k, prop] of Object.entries(spec.properties)) {
                if (v[k] === undefined) {
                    if (prop.required)
                        problems.push({ path: join(path, k), message: "is required" });
                    else if (prop.default !== undefined)
                        out[k] = walk(prop, structuredClone(prop.default), join(path, k), problems);
                    continue;
                }
                out[k] = walk(prop, v[k], join(path, k), problems);
            }
            return out;
        }
        case "map": {
            if (!isObj(v))
                return p(`must be an object (got ${typeName(v)})`);
            const keys = Object.keys(v);
            if (spec.minProperties !== undefined && keys.length < spec.minProperties)
                p(`needs at least ${spec.minProperties} entr${spec.minProperties === 1 ? "y" : "ies"}`);
            if (spec.maxProperties !== undefined && keys.length > spec.maxProperties)
                p(`holds at most ${spec.maxProperties} entries`);
            const out = {};
            for (const k of keys) {
                if (!spec.keyPattern.test(k))
                    problems.push({ path: join(path, k), message: `not a valid key (${spec.keyDescription})` });
                out[k] = walk(spec.values, v[k], join(path, k), problems);
            }
            return out;
        }
        case "string": {
            if (typeof v !== "string")
                return p(`must be a string (got ${typeName(v)})`);
            if (spec.enum && !spec.enum.includes(v)) {
                const s = suggest(v, spec.enum);
                return p(`must be one of ${spec.enum.map((e) => `"${e}"`).join(", ")} (got ${show(v)})${s ? `; did you mean "${s}"?` : ""}`);
            }
            if (spec.minLength !== undefined && v.length < spec.minLength)
                return p(spec.minLength === 1 ? "must not be empty" : `must be at least ${spec.minLength} characters`);
            if (spec.maxLength !== undefined && v.length > spec.maxLength)
                return p(`must be at most ${spec.maxLength} characters`);
            if (spec.pattern && !spec.pattern.test(v))
                return p(`not ${spec.patternDescription ?? `matching ${spec.pattern.source}`}: ${show(v)}`);
            const c = spec.check?.(v);
            if (c)
                return p(c);
            return v;
        }
        case "integer":
            if (typeof v !== "number" || !Number.isInteger(v))
                return p(`must be an integer (got ${show(v)})`);
            if (v < spec.minimum || v > spec.maximum)
                return p(`must be from ${spec.minimum} to ${spec.maximum} (got ${v})`);
            return v;
        case "boolean":
            if (typeof v !== "boolean")
                return p(`must be true or false (got ${show(v)})`);
            return v;
        case "const":
            if (v !== spec.value)
                return p(`must be ${show(spec.value)} (got ${show(v)})`);
            return v;
        case "array": {
            if (!Array.isArray(v))
                return p(`must be an array (got ${typeName(v)})`);
            if (spec.minItems !== undefined && v.length < spec.minItems)
                p(`needs at least ${spec.minItems} item(s)`);
            if (spec.maxItems !== undefined && v.length > spec.maxItems)
                p(`holds at most ${spec.maxItems} items`);
            if (spec.unique) {
                const seen = new Set();
                for (const x of v) {
                    const k = JSON.stringify(x);
                    if (seen.has(k))
                        p(`lists ${show(x)} twice`);
                    seen.add(k);
                }
            }
            return v.map((x, i) => walk(spec.items, x, join(path, i), problems));
        }
        case "oneOf": {
            const i = spec.pick(v);
            const option = i === null ? undefined : spec.options[i];
            if (!option)
                return p(spec.mismatch);
            return walk(option, v, path, problems);
        }
    }
}
/** The rules across fields (run on the structurally valid parts). */
function crossChecks(c, problems) {
    const add = (path, message) => problems.push({ path, message });
    const websites = Object.keys(c.websites ?? {});
    if (c.defaultWebsite !== undefined && !websites.includes(c.defaultWebsite))
        add("defaultWebsite", `names no website (websites: ${websites.join(", ")})`);
    if (c.defaultWebsite === undefined && websites.length > 1)
        add("defaultWebsite", `is required when websites has more than one entry (${websites.join(", ")})`);
    const privacy = c.privacy ?? {};
    const names = nameFamilies({ extraIdentifierNames: privacy.extraIdentifierNames ?? [], extraAcquisitionNames: privacy.extraAcquisitionNames ?? [] });
    for (const [key, w] of Object.entries(c.websites ?? {})) {
        if (!w || typeof w !== "object")
            continue;
        const funnels = Object.keys(w.funnels ?? {});
        if (w.defaultFunnel !== undefined && !funnels.includes(w.defaultFunnel))
            add(`websites.${key}.defaultFunnel`, `names no funnel (funnels: ${funnels.join(", ") || "none"})`);
        if (w.defaultFunnel === undefined && funnels.length > 1)
            add(`websites.${key}.defaultFunnel`, `is required when funnels has more than one entry (${funnels.join(", ")})`);
        for (const [fk, f] of Object.entries(w.funnels ?? {})) {
            if (f && typeof f === "object" && !f.aggregate && !f.ordered)
                add(`websites.${key}.funnels.${fk}`, 'needs "aggregate", "ordered" or both');
        }
        const vp = w.events?.valueProperties ?? [];
        const flagged = Array.isArray(vp) ? vp.filter((n) => typeof n === "string" && (names.isIdentifierLike(n) || names.isAcquisitionLike(n))) : [];
        if (flagged.length) {
            add(`websites.${key}.events.valueProperties`, `${flagged.map((n) => `"${n}"`).join(", ")} read${flagged.length === 1 ? "s" : ""} as an identifier or as how the visitor arrived: the values of such properties are never read (remove ${flagged.length === 1 ? "it" : "them"})`);
        }
    }
    const profile = privacy.profile;
    if (profile && profile !== "strict") {
        const sentence = ACKNOWLEDGEMENTS[profile];
        if (privacy.acknowledge !== sentence) {
            add("privacy.acknowledge", `the "${profile}" profile needs privacy.acknowledge to be exactly: "${sentence}"${privacy.acknowledge === undefined ? " (it is missing)" : ""}`);
        }
    }
    else if (privacy.minCount !== undefined) {
        add("privacy.minCount", 'applies to the "attribution" profile only');
    }
}
const ACK_PATH = "privacy.acknowledge";
/** Every problem of a raw config value (empty when valid). */
export function configProblems(raw) {
    const problems = [];
    const value = walk(CONFIG_SPEC, raw, "", problems);
    if (isObj(value))
        crossChecks(value, problems);
    return { problems, value };
}
/** Freeze a value and everything it holds: a validated config cannot be changed afterwards (its privacy profile least of all). */
function deepFreeze(x, seen = new WeakSet()) {
    if (x && typeof x === "object" && !seen.has(x)) {
        seen.add(x);
        Object.freeze(x);
        for (const v of Object.values(x))
            deepFreeze(v, seen);
    }
    return x;
}
/** Validate a parsed config; throws one HarnessError (kind config) listing every problem. */
export function validateConfig(raw, file = CONFIG_FILE) {
    const { problems, value } = configProblems(raw);
    if (!problems.length)
        return deepFreeze(value);
    const notAcknowledged = problems.some((x) => x.path === ACK_PATH);
    throw new HarnessError({
        kind: "config",
        code: notAcknowledged ? "CONFIG_PROFILE_NOT_ACKNOWLEDGED" : "CONFIG_INVALID",
        message: `${file} is not valid (${problems.length} problem${problems.length === 1 ? "" : "s"})\n${problems.map((x) => `  ${x.path}: ${x.message}`).join("\n")}`,
        fix: `edit the file; every key is described at https://github.com/Coriou/umami-harness/blob/v${HARNESS_VERSION}/docs/configuration.md`,
    });
}
/** `line:column` (1-based) of a character offset in `text`. */
export function lineColumn(text, offset) {
    const before = text.slice(0, offset);
    const line = before.split("\n").length;
    return { line, column: offset - before.lastIndexOf("\n") };
}
/** Where JSON.parse fails in `text` (a character offset), found from its message or by bisecting prefixes. */
export function jsonErrorOffset(text, message) {
    const pos = /position (\d+)/.exec(message);
    if (pos)
        return Number(pos[1]);
    // Some messages ("Unexpected token ']', "…" is not valid JSON") carry no position: a prefix that ends before
    // the bad character fails only as "incomplete" (or parses), one that includes it fails otherwise.
    const incomplete = (k) => {
        try {
            JSON.parse(text.slice(0, k));
            return true;
        }
        catch (e) {
            const m = e instanceof Error ? e.message : "";
            const p = /position (\d+)/.exec(m);
            return /end of JSON input/i.test(m) || (p !== null && Number(p[1]) >= k);
        }
    };
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (incomplete(mid + 1))
            lo = mid + 1;
        else
            hi = mid;
    }
    return lo;
}
/** JSON.parse with a config error that names line:column and shows the source line. */
export function parseConfigJson(text, file) {
    const body = text.replace(/^\uFEFF/, "");
    try {
        return JSON.parse(body);
    }
    catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const where = lineColumn(body, Math.min(jsonErrorOffset(body, msg), body.length));
        // The source line is shown for a .json file only, with KEY=VALUE shapes masked: an env file passed as the
        // config (--config .env) must not have its secrets printed.
        const src = /\.json$/i.test(file) ? (body.split("\n")[where.line - 1] ?? "").replace(/\b([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\S+/g, "$1=…") : null;
        // Node quotes the start of the text ("FakePassw0"... is not valid JSON): never shown. For a file that is not
        // .json (a password or key file passed by mistake) not even the unexpected character is shown.
        const reason = src === null
            ? "the file is not JSON"
            : msg.replace(/\s*\(line \d+ column \d+\)/, "").replace(/ in JSON at position \d+/, "").replace(/, ".*?"(\.\.\.)? is not valid JSON$/s, "").replace(/\r/g, "\\r").replace(/\n/g, "\\n");
        throw new HarnessError({
            kind: "config",
            code: "CONFIG_INVALID_JSON",
            message: `${file}:${where.line}:${where.column} is not valid JSON: ${reason}${src === null ? "" : `\n  ${src}\n  ${" ".repeat(Math.max(0, where.column - 1))}^`}`,
            fix: src === null ? "the config is a JSON file (umami-harness.config.json); an env file goes in --dotenv, never --config" : "fix the JSON syntax (no comments, no trailing commas, double quotes)",
        });
    }
}
