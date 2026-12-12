import { usageError } from "../../errors.js";
import { renderFilter, renderTraffic } from "../../report/render.js";
import type { CommandDef } from "../command.js";
import { ALL_HOSTS, COMPARE_OPTION, FILTER_OPTIONS, PAGE_OPTION, PERIOD_OPTIONS, filterArg, hostsArg, periodArg, standardWarnings } from "./common.js";

export const withFilterHead = (head: string | null, text: string): string => (head ? `${head}\n\n${text}` : text);

export const traffic: CommandDef = {
  name: "traffic",
  summary: "visitors, visits, views, bounce rate, visit duration, views per visit, against the previous period",
  synopsis: "[PERIOD] [--compare previous|year] [--page PATH] [FILTER] [--by day|week|month] [--all-hosts]",
  options: [
    ...PERIOD_OPTIONS, COMPARE_OPTION, PAGE_OPTION, ...FILTER_OPTIONS,
    { name: "by", kind: "value", value: "day|week|month", help: "add a series: per day, per ISO week (Monday) or per calendar month" },
    ALL_HOSTS,
  ],
  async run({ args, harness, now }) {
    const by = args.opts.by;
    if (by !== undefined && by !== "day" && by !== "week" && by !== "month") throw usageError("BAD_VALUE", `traffic --by takes day, week or month (got "${by}"; sources --by for the rest)`);
    const w = harness.config.config.websites[harness.website.key];
    const period = periodArg(args, harness, now, w?.defaultDays ?? 28);
    const filter = filterArg(args);
    const data = await harness.traffic({ period, hosts: hostsArg(args), ...(by !== undefined ? { by } : {}), ...(args.opts.page !== undefined ? { page: args.opts.page } : {}), ...(filter ? { filter } : {}) });
    return { data, text: withFilterHead(renderFilter(data.filter), renderTraffic(data, { tz: harness.website.timezone })), warnings: standardWarnings(harness, "traffic", data, { allHosts: hostsArg(args) === "all" }) };
  },
};
