import { renderFilter, renderPages } from "../../report/render.js";
import { intOpt } from "../args.js";
import type { CommandDef } from "../command.js";
import { ALL_HOSTS, FILTER_OPTIONS, PERIOD_OPTIONS, exclusive, filterArg, hostsArg, periodArg, standardWarnings } from "./common.js";
import { withFilterHead } from "./traffic.js";

export const pages: CommandDef = {
  name: "pages",
  summary: "top pages (visitors, visits, views); --entry / --exit for where visits start / end",
  synopsis: "[PERIOD] [FILTER] [--entry | --exit] [--limit N] [--all-hosts]",
  options: [
    ...PERIOD_OPTIONS, ...FILTER_OPTIONS,
    { name: "entry", kind: "boolean", help: "entry pages (where visits started)" },
    { name: "exit", kind: "boolean", help: "exit pages (where visits ended)" },
    { name: "limit", kind: "value", value: "N", help: "rows (default 20, max 500)" },
    ALL_HOSTS,
  ],
  async run({ args, harness, now }) {
    exclusive(args, "entry", "exit");
    const w = harness.config.config.websites[harness.website.key];
    const period = periodArg(args, harness, now, w?.defaultDays ?? 28);
    const limit = intOpt(args.opts, "limit", 20, { max: 500 });
    const filter = filterArg(args);
    const data = await harness.pages({ period, hosts: hostsArg(args), kind: args.flags.entry ? "entry" : args.flags.exit ? "exit" : "path", limit, ...(filter ? { filter } : {}) });
    return { data, text: withFilterHead(renderFilter(data.filter), renderPages(data)), warnings: standardWarnings(harness, "pages", data, { allHosts: hostsArg(args) === "all" }) };
  },
};
