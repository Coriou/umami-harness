import { HarnessError, usageError } from "../../errors.js";
import { isEventName, PATH_STEP } from "../../privacy/rules.js";
import { renderEventProperties, renderEventSeries, renderEvents, renderEventsByPage, renderEventValues } from "../../report/render.js";
import { intOpt } from "../args.js";
import { ALL_HOSTS, ACQUISITION_OPTIONS, PERIOD_OPTIONS, filterArg, hostsArg, periodArg, refusePersonal, standardWarnings } from "./common.js";
export const events = {
    name: "events",
    summary: "occurrences per event vs the previous period; catalogue events that never fired; uncatalogued ones",
    synopsis: "[PERIOD] [--event NAME [--values]] [--by day|page] [--page PATH] [--limit N] [--all-hosts]",
    options: [
        ...PERIOD_OPTIONS,
        { name: "event", kind: "value", value: "NAME", help: "one event's property names and counts (never values)" },
        { name: "values", kind: "boolean", help: "with --event: the aggregated values of the properties in events.valueProperties" },
        { name: "by", kind: "value", value: "day|page", help: "day: occurrences per event per day; page: the top pages with their events" },
        { name: "page", kind: "value", value: "PATH", help: "the events list (or --by day) restricted to one page" },
        { name: "limit", kind: "value", value: "N", help: "with --by page: pages (default 10, max 50)" },
        ALL_HOSTS,
        ...ACQUISITION_OPTIONS,
    ],
    async run({ args, harness, now }) {
        const o = args.opts;
        refusePersonal("--event", o.event, "name");
        refusePersonal("--page", o.page);
        if (o.event !== undefined && !isEventName(o.event))
            throw usageError("BAD_VALUE", `not an event name: "${o.event}" (1 to 50 characters, no comma, ? or #, not starting with /)`);
        if (args.flags.values && o.event === undefined)
            throw usageError("MISSING_OPTION", "--values needs --event NAME");
        if (o.by !== undefined && o.by !== "day" && o.by !== "page")
            throw usageError("BAD_VALUE", "events --by takes day or page");
        if (o.event !== undefined && (o.by !== undefined || o.page !== undefined))
            throw usageError("CONFLICTING_OPTIONS", "--event does not combine with --by or --page");
        if (o.by === "page" && o.page !== undefined)
            throw usageError("CONFLICTING_OPTIONS", "--by page and --page are exclusive");
        if (o.page !== undefined && !PATH_STEP.test(o.page))
            throw usageError("BAD_VALUE", `--page takes a site path such as /pricing, without a query string or a comma (got "${o.page}")`);
        if (o.limit !== undefined && o.by !== "page")
            throw usageError("OPTION_NOT_APPLICABLE", "--limit applies to events --by page only");
        const filter = filterArg(args);
        if (filter && (o.event !== undefined || o.by === "page")) {
            const form = o.event !== undefined ? (args.flags.values ? "--event --values" : "--event") : "--by page";
            throw new HarnessError({ kind: "privacy_guard", code: "EVENTS_WITH_ACQUISITION", message: `events ${form} restricted by how visitors arrived is not offered, even by the "${harness.profile}" profile (property names and values per channel come close to per-visitor data)`, fix: "use the events list or --by day with the filter" });
        }
        const w = harness.config.config.websites[harness.website.key];
        const period = periodArg(args, harness, now, w?.defaultDays ?? 28);
        const hosts = hostsArg(args);
        const common = { period, hosts, ...(filter ? { filter } : {}) };
        const warn = (data) => standardWarnings(harness, "events", data, { allHosts: hosts === "all" });
        if (o.event !== undefined && args.flags.values) {
            const data = await harness.eventValues({ period, hosts, event: o.event });
            return { data, text: renderEventValues(data), warnings: warn(data) };
        }
        if (o.event !== undefined) {
            const data = await harness.eventProperties({ period, hosts, event: o.event });
            return { data, text: renderEventProperties(data), warnings: warn(data) };
        }
        if (o.by === "day") {
            const data = await harness.eventSeries({ ...common, ...(o.page !== undefined ? { page: o.page } : {}) });
            return { data, text: renderEventSeries(data), warnings: warn(data) };
        }
        if (o.by === "page") {
            const data = await harness.eventsByPage({ period, hosts, limit: intOpt(o, "limit", 10, { max: 50 }) });
            return { data, text: renderEventsByPage(data), warnings: warn(data) };
        }
        const data = await harness.events({ ...common, ...(o.page !== undefined ? { page: o.page } : {}) });
        return { data, text: renderEvents(data, { ...(w?.fixHints.events ? { fixHint: w.fixHints.events } : {}) }), warnings: warn(data) };
    },
};
