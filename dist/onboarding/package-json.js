/**
 * The project's package.json, for `init`: how agents should run the harness here, and an npm script for it.
 * Edits keep the file's indentation, key order and final newline.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HARNESS_VERSION } from "../version.js";
export const RELEASE_URL = (v = HARNESS_VERSION) => `https://github.com/Coriou/umami-harness/releases/download/v${v}/umami-harness-${v}.tgz`;
/** The pinned one-off form: works anywhere, no install, but resolves the package on every call (seconds each). */
export const NPX_COMMAND = (v = HARNESS_VERSION) => `npx --yes --package=${RELEASE_URL(v)} -- umami-harness`;
export function readPackageJson(root) {
    const file = join(root, "package.json");
    if (!existsSync(file))
        return null;
    const text = readFileSync(file, "utf8");
    try {
        const json = JSON.parse(text);
        return json && typeof json === "object" && !Array.isArray(json) ? { file, text, json: json } : null;
    }
    catch {
        return null;
    }
}
const deps = (p) => ({ ...(p.json.devDependencies ?? {}), ...(p.json.dependencies ?? {}) });
export const hasHarnessDependency = (p) => Object.hasOwn(deps(p), "umami-harness");
/** The script value init writes: the installed bin when the package is a dependency, else the pinned npx form. */
export const scriptValue = (p) => (hasHarnessDependency(p) ? "umami-harness" : NPX_COMMAND());
/** The name of a script that already runs the harness, or null. */
export function harnessScript(p) {
    const scripts = (p?.json.scripts ?? {});
    for (const [name, value] of Object.entries(scripts))
        if (typeof value === "string" && /(^|[\s/])umami-harness(\s|$)/.test(value))
            return name;
    return null;
}
/** The package manager of a project, from its lock file. */
export function packageManager(root) {
    if (existsSync(join(root, "pnpm-lock.yaml")))
        return "pnpm";
    if (existsSync(join(root, "yarn.lock")))
        return "yarn";
    if (existsSync(join(root, "bun.lockb")) || existsSync(join(root, "bun.lock")))
        return "bun";
    return "npm";
}
/** How an agent runs the harness in this project: through the npm script when there is one, else the pinned npx form. */
export function runCommand(root, script = harnessScript(readPackageJson(root))) {
    if (!script)
        return NPX_COMMAND();
    switch (packageManager(root)) {
        case "pnpm":
            return `pnpm --silent ${script}`;
        case "yarn":
            return `yarn --silent ${script}`;
        case "bun":
            return `bun run --silent ${script}`;
        default:
            return `npm run --silent ${script} --`;
    }
}
/** The indentation a JSON text uses (2 spaces when it cannot tell). */
export function indentOf(text) {
    const m = /^[{[]\s*\n([ \t]+)\S/.exec(text);
    return m ? m[1] : 2;
}
/** Write `json` back to the file in the file's own style, and keep `p` in step so later edits compose. */
function save(p, json) {
    const eol = p.text.includes("\r\n") ? "\r\n" : "\n";
    const text = `${JSON.stringify(json, null, indentOf(p.text)).replace(/\n/g, eol)}${p.text.endsWith("\n") ? eol : ""}`;
    writeFileSync(p.file, text);
    p.text = text;
    p.json = json;
}
/** Set `<section>[name]` in package.json. An existing different value is kept unless `force`. Returns what happened. */
function setEntry(p, section, name, value, force) {
    const entries = (p.json[section] && typeof p.json[section] === "object" ? p.json[section] : null);
    const current = entries?.[name];
    if (current === value)
        return "unchanged";
    if (current !== undefined && !force)
        return "kept";
    save(p, { ...p.json, [section]: { ...(entries ?? {}), [name]: value } });
    return current === undefined ? "added" : "replaced";
}
/** Set `scripts[name]` in package.json. An existing different value is kept unless `force`. Returns what happened. */
export const setScript = (p, name, value, force) => setEntry(p, "scripts", name, value, force);
/** Add umami-harness as a devDependency on this version's release tarball (a no-op when it is already a dependency). */
export const addHarnessDependency = (p) => (hasHarnessDependency(p) ? "unchanged" : setEntry(p, "devDependencies", "umami-harness", RELEASE_URL(), false));
/** The command that installs a project's dependencies. */
export const installCommand = (root) => `${packageManager(root)} install`;
