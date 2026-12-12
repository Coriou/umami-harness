/** `doctor`: is umami-harness ready in this project? Runs without a config (that is its first check). */

import { baseUrlOf } from "../../client/flavor.js";
import { selectWebsite } from "../../config/load.js";
import { isCloud } from "../../config/types.js";
import { privacyFlagOf } from "../../core/harness.js";
import { usageError } from "../../errors.js";
import { renderDoctor, runDoctor } from "../../onboarding/doctor.js";
import type { BaseContext, CommandResult, FreeCommand } from "../command.js";

export async function doctorResult(ctx: BaseContext, o: { offline?: boolean; failOnWarn?: boolean } = {}): Promise<CommandResult> {
  const { args } = ctx;
  const { data, loaded, version } = await runDoctor({
    cwd: ctx.cwd, env: ctx.env, now: ctx.now, configPath: args.opts.config, dotenvPath: args.opts.dotenv, offline: o.offline ?? false,
    fetch: ctx.fetch, sleep: ctx.sleep, addSecrets: ctx.addSecrets, log: ctx.log, timeoutMs: ctx.timeoutMs,
  });
  const head: CommandResult["head"] = {};
  if (loaded) {
    let key: string | null = null;
    try {
      key = selectWebsite(loaded.config, args.opts.website);
    } catch {
      key = null;
    }
    const w = key ? loaded.config.websites[key] : undefined;
    Object.assign(head, {
      umami: { flavor: isCloud(loaded.config.instance) ? "cloud" : "self-hosted", baseUrl: baseUrlOf(loaded.config.instance), version },
      website: key && w ? { key, id: w.id } : null,
      privacy: privacyFlagOf(loaded, false),
    });
  }
  const failed = data.summary.fail > 0 || (o.failOnWarn === true && data.summary.warn > 0);
  return { data, text: renderDoctor(data), head, exitCode: failed ? 10 : 0 };
}

export const doctor: FreeCommand = {
  name: "doctor",
  needs: "none",
  summary: "check the setup: Node, config, credential, instance, version, least privilege, websites, data arriving",
  synopsis: "[--offline] [--fail-on warn]",
  options: [
    { name: "offline", kind: "boolean", help: "only the local checks (no request to Umami)" },
    { name: "fail-on", kind: "value", value: "warn", help: "exit 10 on a warning too (default: on a failure only)" },
  ],
  details: [
    "Each check passes, warns, fails or is skipped (when what it needs failed), with a fix. Exit 0 when nothing",
    "failed, 10 otherwise. Runs without a config: that is its first check.",
  ],
  async run(ctx) {
    const f = ctx.args.opts["fail-on"];
    if (f !== undefined && f !== "warn") throw usageError("BAD_VALUE", `--fail-on takes "warn" (got "${f}")`);
    return doctorResult(ctx, { offline: Boolean(ctx.args.flags.offline), failOnWarn: f === "warn" });
  },
};
