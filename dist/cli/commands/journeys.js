import { usageError } from "../../errors.js";
import { renderJourneys } from "../../report/render.js";
import { intOpt } from "../args.js";
import { ALL_HOSTS, ACQUISITION_OPTIONS, PERIOD_OPTIONS, isAnyStep, refusePersonal, filterArg, hostsArg, periodArg, standardWarnings } from "./common.js";
export const journeys = {
    name: "journeys",
    summary: "Umami's journey engine: the most common sequences of a visit's first hits; rare ones withheld",
    synopsis: "[PERIOD] [--steps 2..7] [--start STEP] [--end STEP] [--all-hosts]",
    options: [
        ...PERIOD_OPTIONS,
        { name: "steps", kind: "value", value: "N", help: "hits per sequence, 2 to 7 (default 4)" },
        { name: "start", kind: "value", value: "STEP", help: "sequences starting at this path or event" },
        { name: "end", kind: "value", value: "STEP", help: "sequences ending at this path or event" },
        ALL_HOSTS,
        ...ACQUISITION_OPTIONS,
    ],
    async run({ args, harness, now }) {
        const o = args.opts;
        for (const k of ["start", "end"]) {
            const v = o[k];
            refusePersonal(`--${k}`, v, v && (v.startsWith("/") || v.startsWith("*/")) ? "value" : "name");
            if (v !== undefined && !isAnyStep(v))
                throw usageError("BAD_VALUE", `--${k} takes a site path or an event name (got "${v}")`);
        }
        const steps = intOpt(o, "steps", 4, { min: 2, max: 7 });
        const w = harness.config.config.websites[harness.website.key];
        const period = periodArg(args, harness, now, w?.defaultDays ?? 28);
        const hosts = hostsArg(args);
        const filter = filterArg(args);
        const data = await harness.journeys({ period, hosts, steps, ...(o.start !== undefined ? { startStep: o.start } : {}), ...(o.end !== undefined ? { endStep: o.end } : {}), ...(filter ? { filter } : {}) });
        return { data, text: renderJourneys(data), warnings: standardWarnings(harness, "journeys", data, { allHosts: hosts === "all" }) };
    },
};
