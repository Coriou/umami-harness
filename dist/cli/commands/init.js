/** `init`: set umami-harness up in this project (config, optional key in .env, agent skill, npm script), then doctor. */
import { relative } from "node:path";
import { runDoctor, renderDoctor } from "../../onboarding/doctor.js";
import { renderInit, runInit } from "../../onboarding/init.js";
import { exclusive } from "./common.js";
export const init = {
    name: "init",
    needs: "none",
    summary: "set umami-harness up in this project: config, key, agent skill, npm script, then doctor",
    synopsis: "[--url URL | --cloud [--region eu|us]] [--website-id UUID | --website-name NAME] [--key KEY] [--hostname H[,H]] [--timezone TZ] [--skill claude|agents|none] [--agents-md [FILE]] [--script NAME | --no-script] [--yes] [--force] [--no-doctor]",
    options: [
        { name: "url", kind: "value", value: "URL", help: "the self-hosted Umami instance (default: detected from the tracker tag)" },
        { name: "cloud", kind: "boolean", help: "Umami Cloud instead of a self-hosted instance" },
        { name: "region", kind: "value", value: "eu|us", help: "Umami Cloud region (default: the account's)" },
        { name: "website-id", kind: "value", value: "UUID", help: "the website (default: data-website-id in the project, or the only website the key sees)" },
        { name: "website-name", kind: "value", value: "NAME", help: "the website, by its name in Umami (needs a key)" },
        { name: "key", kind: "value", value: "KEY", help: "an API key: stored in .env as UMAMI_API_KEY (mode 0600), never printed" },
        { name: "hostname", kind: "value", value: "H[,H]", help: "production hostname(s) (default: the website's domain in Umami)" },
        { name: "timezone", kind: "value", value: "TZ", help: "IANA time zone for calendar days (default: this machine's)" },
        { name: "skill", kind: "value", value: "claude|agents|none", help: "install the agent skill in .claude/skills or .agents/skills" },
        { name: "agents-md", kind: "optional", value: "FILE", help: "add the umami-harness block to AGENTS.md (or FILE; CLAUDE.md when only that exists)" },
        { name: "script", kind: "value", value: "NAME", help: "the package.json script to add (default: umami)" },
        { name: "no-script", kind: "boolean", help: "do not touch package.json" },
        { name: "yes", kind: "boolean", help: "accept detected values, never ask (also installs the skill where the project already has .claude/, .agents/ or AGENTS.md)" },
        { name: "force", kind: "boolean", help: "replace an existing config, script or skill file" },
        { name: "no-doctor", kind: "boolean", help: "do not run doctor at the end" },
    ],
    details: [
        "The project root is the nearest directory upward holding package.json or .git. The config written is minimal",
        "and strict (anonymous aggregates only); docs/configuration.md describes what else it can hold. init never",
        "edits .gitignore: it warns when .env is not ignored. On a terminal, missing values are asked for.",
    ],
    async run(ctx) {
        const { args } = ctx;
        exclusive(args, "url", "cloud");
        exclusive(args, "website-id", "website-name");
        exclusive(args, "script", "no-script");
        const data = await runInit({
            cwd: ctx.cwd, env: ctx.env, now: ctx.now, url: args.opts.url, cloud: Boolean(args.flags.cloud), region: args.opts.region,
            websiteId: args.opts["website-id"], websiteName: args.opts["website-name"], key: args.opts.key, hostname: args.opts.hostname, timezone: args.opts.timezone,
            skill: args.opts.skill, agentsMd: args.opts["agents-md"], script: args.flags["no-script"] ? null : args.opts.script, yes: Boolean(args.flags.yes), force: Boolean(args.flags.force),
            prompt: ctx.prompt, fetch: ctx.fetch, sleep: ctx.sleep, addSecrets: ctx.addSecrets, log: ctx.log,
        });
        let doctor = null;
        if (!args.flags["no-doctor"]) {
            doctor = (await runDoctor({ cwd: data.root, env: ctx.env, now: ctx.now, fetch: ctx.fetch, sleep: ctx.sleep, addSecrets: ctx.addSecrets, log: ctx.log })).data;
            for (const c of doctor.checks)
                if (c.id === "config.found")
                    c.message = relative(ctx.cwd, `${data.root}/${c.message}`) || c.message;
        }
        return { data: { ...data, doctor }, text: renderInit(data, doctor ? renderDoctor(doctor) : null) };
    },
};
