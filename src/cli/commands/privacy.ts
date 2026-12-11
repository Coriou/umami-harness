import { usageError } from "../../errors.js";
import { renderPrivacy } from "../../report/render.js";
import type { CommandDef } from "../command.js";
import { PERIOD_OPTIONS, explicitPeriod, periodArg } from "./common.js";

export const privacy: CommandDef = {
  name: "privacy",
  summary: "what the website stores that it should not: identified users, session properties, identifier or acquisition event properties, the recorder, other hostnames",
  synopsis: "[PERIOD] [--fail-on attention]",
  details: ["Without a PERIOD it reads the website's whole data range."],
  options: [...PERIOD_OPTIONS, { name: "fail-on", kind: "value", value: "attention", help: "exit 10 when a finding needs attention" }],
  async run({ args, harness, now }) {
    const failOn = args.opts["fail-on"];
    if (failOn !== undefined && failOn !== "attention") throw usageError("BAD_VALUE", `--fail-on takes attention (got "${failOn}")`);
    const w = harness.config.config.websites[harness.website.key];
    const data = await harness.privacy(explicitPeriod(args) ? { period: periodArg(args, harness, now, w?.defaultDays ?? 28) } : {});
    const hit = failOn === "attention" && data.findings.some((f) => f.severity === "attention");
    return { data, text: renderPrivacy(data), ...(hit ? { exitCode: 10 } : {}) };
  },
};
