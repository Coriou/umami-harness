import { usageError } from "../../errors.js";
import { isOrderedStep } from "../../config/spec.js";
import { renderFunnel, renderOrderedFunnel } from "../../report/render.js";
import { intOpt } from "../args.js";
import { ALL_HOSTS, ACQUISITION_OPTIONS, COMPARE_OPTION, PERIOD_OPTIONS, filterArg, noCompare, hostsArg, periodArg, refusePersonal, standardWarnings } from "./common.js";
export const funnel = {
    name: "funnel",
    summary: "a configured funnel as aggregate step counts; --ordered: Umami's funnel engine (sessions, in order)",
    synopsis: "[PERIOD] [--compare previous|year] [--name NAME] [--ordered [--window MIN] [--steps path:/a,event:b,…]] [--all-hosts]",
    options: [
        ...PERIOD_OPTIONS,
        COMPARE_OPTION,
        { name: "name", kind: "value", value: "NAME", help: "the funnel's key in the config (default: defaultFunnel or the only one)" },
        { name: "ordered", kind: "boolean", help: "Umami's ordered funnel: sessions that did each step after the previous ones" },
        { name: "window", kind: "value", value: "MIN", help: "with --ordered: minutes allowed between steps (default: the funnel's, else 60; max 10080)" },
        { name: "steps", kind: "value", value: "S,S,…", help: "with --ordered: an ad-hoc funnel, 2 to 8 steps path:/a or event:b (no config needed)" },
        ALL_HOSTS,
        ...ACQUISITION_OPTIONS,
    ],
    async run({ args, harness, now }) {
        const o = args.opts;
        if (!args.flags.ordered) {
            if (o.window !== undefined)
                throw usageError("OPTION_NOT_APPLICABLE", "--window applies to funnel --ordered only");
            if (o.steps !== undefined)
                throw usageError("OPTION_NOT_APPLICABLE", "--steps applies to funnel --ordered only");
        }
        if (args.flags.ordered)
            noCompare(args, "funnel --ordered");
        if (o.steps !== undefined && o.name !== undefined)
            throw usageError("CONFLICTING_OPTIONS", "--steps runs an ad-hoc funnel: it does not combine with --name");
        let steps;
        if (o.steps !== undefined) {
            steps = o.steps.split(",").map((s) => s.trim()).filter(Boolean);
            for (const s of steps)
                refusePersonal("a --steps step", s.replace(/^(path|event):/, ""), s.startsWith("event:") ? "name" : "value");
            const bad = steps.find((s) => !isOrderedStep(s));
            if (bad !== undefined || steps.length < 2 || steps.length > 8)
                throw usageError("BAD_VALUE", `--steps takes 2 to 8 steps, each path:/a (path:*/a, path:/a/*: * only as the whole first or last segment: */pricing, /blog/*, */pricing/*; no _ or % in a path with a *) or event:name${bad !== undefined ? ` (not one: "${bad}")` : ""}`);
        }
        const windowMinutes = o.window === undefined ? undefined : intOpt(o, "window", 60, { max: 10080 });
        const w = harness.config.config.websites[harness.website.key];
        const period = periodArg(args, harness, now, w?.defaultDays ?? 28);
        const hosts = hostsArg(args);
        const filter = filterArg(args);
        const common = { period, hosts, ...(filter ? { filter } : {}), ...(o.name !== undefined ? { name: o.name } : {}) };
        if (args.flags.ordered) {
            const data = await harness.orderedFunnel({ ...common, ...(steps ? { steps } : {}), ...(windowMinutes !== undefined ? { windowMinutes } : {}) });
            return { data, text: renderOrderedFunnel(data), warnings: standardWarnings(harness, "funnel", data, { allHosts: hosts === "all" }) };
        }
        const data = await harness.funnel(common);
        return { data, text: renderFunnel(data), warnings: standardWarnings(harness, "funnel", data, { allHosts: hosts === "all" }) };
    },
};
