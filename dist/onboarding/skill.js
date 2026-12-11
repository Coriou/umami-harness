/**
 * The agent integration that ships with the package: a skill (Claude Code `.claude/skills/`, or the shared
 * `.agents/skills/` convention) and a short block for AGENTS.md / CLAUDE.md. Templates live in assets/; `{{RUN}}` is
 * how agents run the harness in this project and `{{VERSION}}` the harness version.
 *
 * The harness only ever overwrites its own files: a SKILL.md carrying the `umami-harness-version` marker, or the
 * block between the begin / end markers. Anything else needs --force.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { usageError } from "../errors.js";
import { HARNESS_VERSION } from "../version.js";
export const SKILL_TARGETS = Object.freeze(["claude", "agents", "agents-md"]);
export const BEGIN = "<!-- umami-harness:begin -->";
export const END = "<!-- umami-harness:end -->";
const MARKER = "umami-harness-version:";
/** The package's assets directory (dist/onboarding → ../../assets; src/onboarding under tests: the same). */
export const ASSETS = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "assets");
export function renderTemplate(name, run, assets = ASSETS) {
    return readFileSync(join(assets, name), "utf8").replaceAll("{{RUN}}", run).replaceAll("{{VERSION}}", HARNESS_VERSION);
}
/** The relative path a target writes to. */
export function targetPath(target, root, file) {
    if (target === "claude")
        return join(".claude", "skills", "umami-harness", "SKILL.md");
    if (target === "agents")
        return join(".agents", "skills", "umami-harness", "SKILL.md");
    if (file)
        return file;
    // AGENTS.md by default; CLAUDE.md when only that exists.
    return !existsSync(join(root, "AGENTS.md")) && existsSync(join(root, "CLAUDE.md")) ? "CLAUDE.md" : "AGENTS.md";
}
/** Write (or update) the skill or the snippet. Refuses to overwrite what the harness did not write, unless `force`. */
export function installSkill(o) {
    const rel = targetPath(o.target, o.root, o.file);
    const path = resolve(o.root, rel);
    const existing = existsSync(path) ? readFileSync(path, "utf8") : null;
    if (o.target !== "agents-md") {
        const next = renderTemplate("skill/SKILL.md", o.run, o.assets);
        if (existing === next)
            return { path: rel, action: "unchanged" };
        if (existing !== null && !existing.includes(MARKER) && !o.force) {
            throw usageError("CONFLICTING_OPTIONS", `${rel} exists and was not written by umami-harness`, "pass --force to replace it, or choose another target (claude, agents, agents-md)");
        }
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, next);
        return { path: rel, action: existing === null ? "created" : "updated" };
    }
    const block = renderTemplate("agents-snippet.md", o.run, o.assets).trimEnd();
    if (existing === null) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, `${block}\n`);
        return { path: rel, action: "created" };
    }
    const b = existing.indexOf(BEGIN);
    const e = existing.indexOf(END);
    if (b !== -1 && e > b) {
        const next = `${existing.slice(0, b)}${block}${existing.slice(e + END.length)}`;
        if (next === existing)
            return { path: rel, action: "unchanged" };
        writeFileSync(path, next);
        return { path: rel, action: "updated" };
    }
    if (b !== -1 || e !== -1) {
        if (!o.force)
            throw usageError("CONFLICTING_OPTIONS", `${rel} has only one of the umami-harness markers`, `fix the markers by hand (${BEGIN} … ${END}), or pass --force to append a fresh block`);
    }
    const sep = existing.endsWith("\n\n") ? "" : existing.endsWith("\n") ? "\n" : "\n\n";
    writeFileSync(path, `${existing}${sep}${block}\n`);
    return { path: rel, action: "inserted" };
}
/** The target `init --yes` picks when none is given: what the project already uses, or nothing. */
export function defaultTarget(root) {
    if (existsSync(join(root, ".claude")))
        return "claude";
    if (existsSync(join(root, ".agents")))
        return "agents";
    if (existsSync(join(root, "AGENTS.md")) || existsSync(join(root, "CLAUDE.md")))
        return "agents-md";
    return null;
}
