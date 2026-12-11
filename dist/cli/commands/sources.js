import { usageError } from "../../errors.js";
import { BREAKDOWNS, isBreakdown } from "../../report/build.js";
import { renderFilter, renderSources } from "../../report/render.js";
import { intOpt } from "../args.js";
import { ALL_HOSTS, FILTER_OPTIONS, PERIOD_OPTIONS, filterArg, hostsArg, periodArg, standardWarnings } from "./common.js";
import { withFilterHead } from "./traffic.js";
export const sources = {
    name: "sources",
    summary: "channels, referrer domains, UTM source / medium / campaign; --by one of them or an audience dimension",
    synopsis: `[PERIOD] [FILTER] [--by ${Object.keys(BREAKDOWNS).join("|")}] [--limit N] [--all-hosts]`,
    options: [
        ...PERIOD_OPTIONS, ...FILTER_OPTIONS,
        { name: "by", kind: "value", value: Object.keys(BREAKDOWNS).join("|"), help: "one breakdown (default: the five acquisition ones)" },
        { name: "limit", kind: "value", value: "N", help: "rows per breakdown (default 10, max 500)" },
        ALL_HOSTS,
    ],
    async run({ args, harness, now }) {
        const by = args.opts.by;
        if (by !== undefined && !isBreakdown(by)) {
            const hint = ["city", "region", "distinctId"].includes(by) ? " (never offered: too fine or identifying)" : "";
            throw usageError("BAD_VALUE", `sources --by ${by} is not offered${hint}; choose one of ${Object.keys(BREAKDOWNS).join(", ")}`);
        }
        const w = harness.config.config.websites[harness.website.key];
        const period = periodArg(args, harness, now, w?.defaultDays ?? 28);
        const limit = intOpt(args.opts, "limit", 10, { max: 500 });
        const filter = filterArg(args);
        const data = await harness.sources({ period, hosts: hostsArg(args), limit, ...(by !== undefined ? { by } : {}), ...(filter ? { filter } : {}) });
        return { data, text: withFilterHead(renderFilter(data.filter), renderSources(data)), warnings: standardWarnings(harness, "sources", data, { allHosts: hostsArg(args) === "all" }) };
    },
};
