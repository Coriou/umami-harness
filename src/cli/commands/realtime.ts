import { renderRealtime } from "../../report/render.js";
import type { CommandDef } from "../command.js";
import { ALL_HOSTS, REFUSED_FILTER_OPTIONS, hostsArg, standardWarnings } from "./common.js";

export const realtime: CommandDef = {
  name: "realtime",
  summary: "active visitors (5 minutes) and the last 30 minutes' totals",
  synopsis: "[--all-hosts]",
  options: [ALL_HOSTS, ...REFUSED_FILTER_OPTIONS],
  async run({ args, harness }) {
    const hosts = hostsArg(args);
    const data = await harness.realtime({ hosts });
    return { data, text: renderRealtime(data), warnings: standardWarnings(harness, "realtime", data, { allHosts: hosts === "all" }) };
  },
};
