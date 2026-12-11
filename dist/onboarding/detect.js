/**
 * What `init` can learn from a project without a credential: the tracker tag's website id and the instance it
 * loads its script from, and the names (never the values) of Umami variables in .env files. Bounded: at most
 * MAX_FILES files, none over MAX_BYTES, generated and vendored directories skipped.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
export const MAX_FILES = 3000;
export const MAX_BYTES = 512 * 1024;
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", ".nuxt", ".output", "coverage", ".svelte-kit", ".vercel", ".turbo", ".cache", "vendor"]);
const EXTENSIONS = new Set([".html", ".htm", ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".vue", ".svelte", ".astro", ".mdx", ".php", ".erb", ".liquid"]);
const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const WEBSITE_ID = new RegExp(`data-website-id\\s*=\\s*["'{\`]?\\s*["'\`]?(${UUID})`, "g");
/** A tracker script tag's src, absolute: https://host[/base]/script.js (or a custom script name ending in .js). */
const SCRIPT_SRC = /<script\b[^>]*\bsrc\s*=\s*["'{`]?\s*["'`]?(https?:\/\/[^"'`\s>]+?\.js)\b[^>]*>/gi;
const ENV_NAME = /^\s*(?:export\s+)?((?:NEXT_PUBLIC_|PUBLIC_|VITE_|NUXT_PUBLIC_|REACT_APP_)?UMAMI_[A-Z0-9_]+)\s*=/gm;
/** The instance a tracker script URL points at: "cloud" for Umami Cloud, else the origin plus base path. */
export function instanceOfScript(src) {
    let u;
    try {
        u = new URL(src);
    }
    catch {
        return null;
    }
    if (/(^|\.)umami\.is$/.test(u.hostname))
        return "cloud";
    const base = u.pathname.replace(/\/[^/]*$/, "");
    return `${u.origin}${base}`;
}
const lineOf = (text, index) => text.slice(0, index).split("\n").length;
/** Scan `root` for the tracker tag and Umami variable names. */
export function detectProject(root, o = {}) {
    const maxFiles = o.maxFiles ?? MAX_FILES;
    const found = [];
    const seen = new Set();
    const push = (d) => {
        const k = `${d.kind}|${d.value}`;
        if (seen.has(k))
            return;
        seen.add(k);
        found.push(d);
    };
    let scanned = 0;
    let truncated = false;
    const walk = (dir) => {
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        entries.sort((a, b) => a.name.localeCompare(b.name));
        for (const e of entries) {
            if (truncated)
                return;
            const p = join(dir, e.name);
            if (e.isDirectory()) {
                if (!SKIP_DIRS.has(e.name) && !e.name.startsWith("."))
                    walk(p);
                continue;
            }
            if (!e.isFile())
                continue;
            const isEnv = /^\.env(\..+)?$/.test(e.name);
            if (!isEnv && !EXTENSIONS.has(extname(e.name).toLowerCase()))
                continue;
            if (scanned >= maxFiles) {
                truncated = true;
                return;
            }
            scanned++;
            let text;
            try {
                if (statSync(p).size > MAX_BYTES)
                    continue;
                text = readFileSync(p, "utf8");
            }
            catch {
                continue;
            }
            const rel = relative(root, p);
            if (isEnv) {
                // Names only: a value is never read into the result.
                for (const m of text.matchAll(ENV_NAME))
                    push({ kind: "env_name", value: m[1], source: `${rel}:${lineOf(text, m.index)}` });
                continue;
            }
            for (const m of text.matchAll(WEBSITE_ID))
                push({ kind: "website_id", value: m[1].toLowerCase(), source: `${rel}:${lineOf(text, m.index)}` });
            for (const m of text.matchAll(SCRIPT_SRC)) {
                if (!/data-website-id/.test(m[0]) && !/umami/i.test(m[1]))
                    continue;
                const inst = instanceOfScript(m[1]);
                if (inst)
                    push({ kind: "script", value: inst, source: `${rel}:${lineOf(text, m.index)}` });
            }
        }
    };
    walk(root);
    return { found, scanned, truncated };
}
