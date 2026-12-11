/** `install-skill`: write or update the agent skill, or the AGENTS.md / CLAUDE.md block. */

import { usageError } from "../../errors.js";
import { projectRoot } from "../../onboarding/init.js";
import { runCommand } from "../../onboarding/package-json.js";
import { installSkill, SKILL_TARGETS, type SkillTarget } from "../../onboarding/skill.js";
import type { FreeCommand } from "../command.js";

export const installSkillCommand: FreeCommand = {
  name: "install-skill",
  needs: "none",
  summary: "install the agent skill (claude, agents) or the AGENTS.md block (agents-md [FILE]); updates its own files in place",
  synopsis: "claude | agents | agents-md [FILE] [--force]",
  maxPositionals: 2,
  options: [{ name: "force", kind: "boolean", help: "replace a file umami-harness did not write" }],
  details: [
    "claude      .claude/skills/umami-harness/SKILL.md (Claude Code)",
    "agents      .agents/skills/umami-harness/SKILL.md (the shared agent-skills convention)",
    "agents-md   a block between <!-- umami-harness:begin --> and <!-- umami-harness:end --> in FILE",
    "            (default AGENTS.md, or CLAUDE.md when only that exists)",
    "The project root is the nearest directory upward holding package.json or .git. The skill tells agents how",
    "to run the harness here: through the package.json script that runs it, else the pinned npx command.",
  ],
  async run(ctx) {
    const [target, file] = ctx.args.positional;
    if (!target) throw usageError("MISSING_OPTION", "install-skill needs a target: claude, agents or agents-md", "umami-harness help install-skill");
    if (!SKILL_TARGETS.includes(target as SkillTarget)) throw usageError("BAD_VALUE", `unknown target "${target}" (claude, agents or agents-md)`, "umami-harness help install-skill");
    if (file !== undefined && target !== "agents-md") throw usageError("UNKNOWN_OPTION", `unexpected argument "${file}": only agents-md takes a FILE`);
    const root = projectRoot(ctx.cwd);
    const run = runCommand(root);
    const w = installSkill({ target: target as SkillTarget, root, run, file, force: Boolean(ctx.args.flags.force) });
    return { data: { root, target, run, file: w }, text: `${w.action}: ${w.path}\nagents run: ${run} <command>` };
  },
};
