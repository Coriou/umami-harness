/**
 * The agent integration that ships with the package: a skill (Claude Code `.claude/skills/`, or the shared
 * `.agents/skills/` convention) and a short block for AGENTS.md / CLAUDE.md. Templates live in assets/; `{{RUN}}` is
 * how agents run the harness in this project and `{{VERSION}}` the harness version.
 *
 * The harness only ever overwrites its own files: a SKILL.md carrying the `umami-harness-version` marker, or the
 * block between the begin / end markers. Anything else needs --force.
 */
export type SkillTarget = "claude" | "agents" | "agents-md";
export declare const SKILL_TARGETS: readonly SkillTarget[];
export declare const BEGIN = "<!-- umami-harness:begin -->";
export declare const END = "<!-- umami-harness:end -->";
/** The package's assets directory (dist/onboarding → ../../assets; src/onboarding under tests: the same). */
export declare const ASSETS: string;
export declare function renderTemplate(name: "skill/SKILL.md" | "agents-snippet.md", run: string, assets?: string): string;
export interface Written {
    path: string;
    action: "created" | "updated" | "unchanged" | "inserted";
}
/** The relative path a target writes to. */
export declare function targetPath(target: SkillTarget, root: string, file?: string): string;
/** Write (or update) the skill or the snippet. Refuses to overwrite what the harness did not write, unless `force`. */
export declare function installSkill(o: {
    target: SkillTarget;
    root: string;
    run: string;
    file?: string | undefined;
    force?: boolean;
    assets?: string;
}): Written;
/** The target `init --yes` picks when none is given: what the project already uses, or nothing. */
export declare function defaultTarget(root: string): SkillTarget | null;
