import { checkBreakdown } from "../../core/harness.js";
import { BREAKDOWNS } from "../../report/build.js";
import { renderFilter, renderSources } from "../../report/render.js";
import { intOpt } from "../args.js";
import { ALL_HOSTS, COMPARE_OPTION, FILTER_OPTIONS, PAGE_OPTION, PERIOD_OPTIONS, filterArg, hostsArg, periodArg, standardWarnings } from "./common.js";
import { withFilterHead } from "./traffic.js";
export const sources = {
    name: "sources",
    summary: "channels, referrer domains, UTM source / medium / campaign; --by one of them or an audience dimension",
    synopsis: `[PERIOD] [--compare previous|year] [--page PATH] [FILTER] [--by ${Object.keys(BREAKDOWNS).join("|")}] [--limit N] [--all-hosts]`,
    options: [
        ...PERIOD_OPTIONS, COMPARE_OPTION, PAGE_OPTION, ...FILTER_OPTIONS,
        { name: "by", kind: "value", value: Object.keys(BREAKDOWNS).join("|"), help: "one breakdown (default: the five acquisition ones)" },
        { name: "limit", kind: "value", value: "N", help: "rows per breakdown (default 10, max 500)" },
        ALL_HOSTS,
    ],
    async run({ args, harness, now }) {
        const by = args.opts.by;
        if (by !== undefined)
            checkBreakdown(by);
        const w = harness.config.config.websites[harness.website.key];
        const period = periodArg(args, harness, now, w?.defaultDays ?? 28);
        const limit = intOpt(args.opts, "limit", 10, { max: 500 });
        const filter = filterArg(args);
        const data = await harness.sources({ period, hosts: hostsArg(args), limit, ...(by !== undefined ? { by } : {}), ...(args.opts.page !== undefined ? { page: args.opts.page } : {}), ...(filter ? { filter } : {}) });
        return { data, text: withFilterHead(renderFilter(data.filter), renderSources(data)), warnings: standardWarnings(harness, "sources", data, { allHosts: hostsArg(args) === "all" }) };
    },
};
