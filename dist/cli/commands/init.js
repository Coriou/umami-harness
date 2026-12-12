/** `init`: set umami-harness up in this project (config, optional key in .env, devDependency and npm script, the agent skill on request), then doctor. */
import { relative, resolve } from "node:path";
import { runDoctor, renderDoctor } from "../../onboarding/doctor.js";
import { renderInit, runInit } from "../../onboarding/init.js";
import { envNameProblem } from "../../config/spec.js";
import { usageError } from "../../errors.js";
import { docsUrl } from "../../version.js";
import { exclusive } from "./common.js";
export const init = {
    name: "init",
    needs: "none",
    summary: "set umami-harness up in this project: config, key, devDependency and npm script, offers the agent skill, then doctor",
    synopsis: "[--url URL | --cloud [--region eu|us]] [--website-id UUID | --website-name NAME] [--key-env NAME | --key KEY] [--hostname H[,H]] [--timezone TZ] [--skill claude|agents|none] [--agents-md [FILE]] [--script NAME | --no-script] [--npx] [--yes] [--force] [--no-doctor]",
    options: [
        { name: "url", kind: "value", value: "URL", help: "the self-hosted Umami instance (default: detected from the tracker tag)" },
        { name: "cloud", kind: "boolean", help: "Umami Cloud instead of a self-hosted instance" },
        { name: "region", kind: "value", value: "eu|us", help: "Umami Cloud region (default: the account's)" },
        { name: "website-id", kind: "value", value: "UUID", help: "the website (default: data-website-id in the project, or the only website the key sees)" },
        { name: "website-name", kind: "value", value: "NAME", help: "the website, by its name in Umami (needs a key)" },
        { name: "key-env", kind: "value", value: "NAME", help: "read the API key from the environment variable NAME (keeps it out of shell history and ps)" },
        { name: "key", kind: "value", value: "KEY", help: "an API key on the command line (shell history and ps see it: prefer --key-env); stored in .env as UMAMI_API_KEY (mode 0600), never printed" },
        { name: "hostname", kind: "value", value: "H[,H]", help: "production hostname(s) (default: the website's domain in Umami)" },
        { name: "timezone", kind: "value", value: "TZ", help: "IANA time zone for calendar days (default: this machine's)" },
        { name: "skill", kind: "value", value: "claude|agents|none", help: "install the agent skill in .claude/skills or .agents/skills" },
        { name: "agents-md", kind: "optional", value: "FILE", help: "add the umami-harness block to AGENTS.md (or FILE; CLAUDE.md when only that exists)" },
        { name: "script", kind: "value", value: "NAME", help: "the package.json script to add (default: umami)" },
        { name: "no-script", kind: "boolean", help: "do not touch package.json" },
        { name: "npx", kind: "boolean", help: "the script runs the pinned npx form instead of adding umami-harness as a devDependency (no install, but seconds per call)" },
        { name: "yes", kind: "boolean", help: "accept detected values, never ask (also installs the skill where the project already has .claude/, .agents/ or AGENTS.md)" },
        { name: "force", kind: "boolean", help: "replace an existing config, script or skill file" },
        { name: "no-doctor", kind: "boolean", help: "do not run doctor at the end" },
    ],
    details: [
        "The project root is the nearest directory upward holding package.json or .git. The config written is minimal",
        `and strict (anonymous aggregates only); ${docsUrl("docs/configuration.md")} describes what else it can hold. init never`,
        "edits .gitignore. It only stores a key in an ignored, untracked file or outside git.",
        "With credentials and no prompts, confirm the destination with --url or --cloud.",
        "With a package.json, init adds umami-harness as a devDependency on this version's release tarball and a script",
        "running it (run your package manager's install next); --npx writes the no-install npx form instead.",
    ],
    async run(ctx) {
        const { args } = ctx;
        exclusive(args, "url", "cloud");
        exclusive(args, "website-id", "website-name");
        exclusive(args, "script", "no-script");
        exclusive(args, "key", "key-env");
        exclusive(args, "npx", "no-script");
        let key = args.opts.key;
        const keyEnv = args.opts["key-env"];
        if (keyEnv !== undefined) {
            const problem = envNameProblem(keyEnv, { onCommandLine: true });
            if (problem)
                throw usageError("BAD_VALUE", `--key-env: ${problem}`, "pass the variable's NAME, not the key: --key-env UMAMI_API_KEY");
            key = ctx.env[keyEnv];
            if (!key)
                throw usageError("MISSING_OPTION", `--key-env ${keyEnv}: the variable is not set (or empty) in the environment`, `export ${keyEnv}=… in this shell first (read -s ${keyEnv} keeps it off the screen)`);
        }
        const data = await runInit({
            cwd: ctx.cwd, env: ctx.env, now: ctx.now, url: args.opts.url, cloud: Boolean(args.flags.cloud), region: args.opts.region,
            websiteId: args.opts["website-id"], websiteName: args.opts["website-name"], key, hostname: args.opts.hostname, timezone: args.opts.timezone,
            skill: args.opts.skill, agentsMd: args.opts["agents-md"], script: args.flags["no-script"] ? null : args.opts.script, npx: Boolean(args.flags.npx), yes: Boolean(args.flags.yes), force: Boolean(args.flags.force),
            prompt: ctx.prompt, fetch: ctx.fetch, sleep: ctx.sleep, addSecrets: ctx.addSecrets, log: ctx.log,
        });
        let doctor = null;
        if (!args.flags["no-doctor"]) {
            doctor = (await runDoctor({ cwd: data.root, configPath: resolve(ctx.cwd, data.config), env: ctx.env, now: ctx.now, fetch: ctx.fetch, sleep: ctx.sleep, addSecrets: ctx.addSecrets, log: ctx.log })).data;
            for (const c of doctor.checks)
                if (c.id === "config.found")
                    c.message = relative(ctx.cwd, `${data.root}/${c.message}`) || c.message;
        }
        return { data: { ...data, doctor }, text: renderInit(data, doctor ? renderDoctor(doctor) : null) };
    },
};
