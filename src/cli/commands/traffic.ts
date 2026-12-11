import { usageError } from "../../errors.js";
import { renderFilter, renderTraffic } from "../../report/render.js";
import type { CommandDef } from "../command.js";
import { ALL_HOSTS, FILTER_OPTIONS, PERIOD_OPTIONS, filterArg, hostsArg, periodArg, standardWarnings } from "./common.js";

export const withFilterHead = (head: string | null, text: string): string => (head ? `${head}\n\n${text}` : text);

export const traffic: CommandDef = {
  name: "traffic",
  summary: "visitors, visits, views, bounce rate, visit duration, views per visit, against the previous period",
  synopsis: "[PERIOD] [FILTER] [--by day] [--all-hosts]",
  options: [...PERIOD_OPTIONS, ...FILTER_OPTIONS, { name: "by", kind: "value", value: "day", help: "add the daily series" }, ALL_HOSTS],
  async run({ args, harness, now }) {
    if (args.opts.by !== undefined && args.opts.by !== "day") throw usageError("BAD_VALUE", "traffic --by takes only day (sources --by for the rest)");
    const w = harness.config.config.websites[harness.website.key];
    const period = periodArg(args, harness, now, w?.defaultDays ?? 28);
    const filter = filterArg(args);
    const data = await harness.traffic({ period, hosts: hostsArg(args), byDay: args.opts.by === "day", ...(filter ? { filter } : {}) });
    return { data, text: withFilterHead(renderFilter(data.filter), renderTraffic(data, { tz: harness.website.timezone })), warnings: standardWarnings(harness, "traffic", data, { allHosts: hostsArg(args) === "all" }) };
  },
};
