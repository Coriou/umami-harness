import { usageError } from "../../errors.js";
import { docsUrl } from "../../version.js";
import { renderAttribution } from "../../report/render.js";
import { ALL_HOSTS, PERIOD_OPTIONS, hostsArg, isEventStep, isPathStep, periodArg, refusePersonal, standardWarnings } from "./common.js";
export const attribution = {
    name: "attribution",
    summary: "conversions (a page or an event) credited to referrers, ad clicks and UTM values (attribution profile only)",
    synopsis: "[PERIOD] (--event NAME | --path PATH) [--model first-click|last-click] [--all-hosts]",
    options: [
        ...PERIOD_OPTIONS,
        { name: "event", kind: "value", value: "NAME", help: "the conversion: an event name" },
        { name: "path", kind: "value", value: "PATH", help: "the conversion: a site path (exact)" },
        { name: "model", kind: "value", value: "first-click|last-click", help: "credit the session's first event, or its last one before the conversion (default last-click)" },
        ALL_HOSTS,
    ],
    details: [
        "Needs the attribution privacy profile, which only the project owner can enable in the config (with its",
        `acknowledgement sentence; ${docsUrl("docs/privacy.md", "enabling-it")}).`,
        "Counts are sessions; a channel under privacy.minCount (default 5)",
        "is merged into one \"(fewer than N each)\" row. Nothing per visitor is ever read.",
    ],
    async run({ args, harness, now }) {
        const o = args.opts;
        if ((o.path === undefined) === (o.event === undefined))
            throw usageError("MISSING_OPTION", "attribution takes exactly one of --event NAME or --path PATH");
        const conversion = o.path !== undefined ? { type: "path", value: o.path } : { type: "event", value: o.event };
        refusePersonal(`--${conversion.type}`, conversion.value, conversion.type === "event" ? "name" : "value");
        if (conversion.type === "path" ? !isPathStep(conversion.value) : !isEventStep(conversion.value)) {
            throw usageError("BAD_VALUE", `attribution --${conversion.type} takes ${conversion.type === "path" ? "a site path such as /thank-you" : "an event name (1 to 50 characters, no comma, ? or #)"} (got "${conversion.value}")`);
        }
        if (o.model !== undefined && o.model !== "first-click" && o.model !== "last-click")
            throw usageError("BAD_VALUE", `--model is first-click or last-click (got "${o.model}")`);
        const w = harness.config.config.websites[harness.website.key];
        const period = periodArg(args, harness, now, w?.defaultDays ?? 28);
        const hosts = hostsArg(args);
        const data = await harness.attribution({ period, hosts, conversion, ...(o.model ? { model: o.model } : {}) });
        return { data, text: renderAttribution(data), affected: true, warnings: standardWarnings(harness, "attribution", data, { allHosts: hosts === "all" }) };
    },
};
