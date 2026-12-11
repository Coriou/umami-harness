import { usageError } from "../../errors.js";
import { renderStatus } from "../../report/render.js";
import type { CommandDef } from "../command.js";

export const status: CommandDef = {
  name: "status",
  summary: "the instance, the credential (role, how many websites it sees), the website's freshness, the Umami version",
  synopsis: "[--fail-on attention]",
  options: [{ name: "fail-on", kind: "value", value: "attention", help: "exit 10 when a finding needs attention" }],
  async run({ args, harness }) {
    const failOn = args.opts["fail-on"];
    if (failOn !== undefined && failOn !== "attention") throw usageError("BAD_VALUE", `--fail-on takes attention (got "${failOn}")`);
    const data = await harness.status();
    const hit = failOn === "attention" && data.findings.some((f) => f.severity === "attention");
    return { data, text: renderStatus(data), version: data.instance.version, ...(hit ? { exitCode: 10 } : {}) };
  },
};
