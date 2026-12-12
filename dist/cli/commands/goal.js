import { usageError } from "../../errors.js";
import { renderGoal } from "../../report/render.js";
import { ALL_HOSTS, ACQUISITION_OPTIONS, COMPARE_OPTION, PERIOD_OPTIONS, filterArg, hostsArg, isEventStep, isPathStep, periodArg, refusePersonal, standardWarnings } from "./common.js";
export const goal = {
    name: "goal",
    summary: "Umami's goal engine: sessions that reached a page or an event, of all sessions, vs the previous period",
    synopsis: "[PERIOD] [--compare previous|year] (--path PATH | --event NAME) [--all-hosts]",
    options: [
        ...PERIOD_OPTIONS,
        COMPARE_OPTION,
        { name: "path", kind: "value", value: "PATH", help: "a site path; * only as the whole first or last segment (*/pricing, /blog/*)" },
        { name: "event", kind: "value", value: "NAME", help: "an event name" },
        ALL_HOSTS,
        ...ACQUISITION_OPTIONS,
    ],
    async run({ args, harness, now }) {
        const o = args.opts;
        if ((o.path === undefined) === (o.event === undefined))
            throw usageError("MISSING_OPTION", "goal takes exactly one of --path PATH or --event NAME");
        const g = o.path !== undefined ? { type: "path", value: o.path } : { type: "event", value: o.event };
        refusePersonal(`--${g.type}`, g.value, g.type === "event" ? "name" : "value");
        if (g.type === "path" ? !isPathStep(g.value) : !isEventStep(g.value)) {
            throw usageError("BAD_VALUE", `goal --${g.type} takes ${g.type === "path" ? "a site path such as /pricing (* only as the whole first or last segment: */pricing, /blog/*, */pricing/*; no _ or % in a path with a *)" : "an event name (1 to 50 characters, no comma, ? or #, not starting with /)"} (got "${g.value}")`);
        }
        const w = harness.config.config.websites[harness.website.key];
        const period = periodArg(args, harness, now, w?.defaultDays ?? 28);
        const hosts = hostsArg(args);
        const filter = filterArg(args);
        const data = await harness.goal({ period, hosts, goal: g, ...(filter ? { filter } : {}) });
        return { data, text: renderGoal(data), warnings: standardWarnings(harness, "goal", data, { allHosts: hosts === "all" }) };
    },
};
