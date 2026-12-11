/** Every command, in help order: the read commands, then setup (onboarding and provisioning). */
import type { CommandDef } from "../command.js";
import { attribution } from "./attribution.js";
import { events } from "./events.js";
import { funnel } from "./funnel.js";
import { goal } from "./goal.js";
import { journeys } from "./journeys.js";
import { pages } from "./pages.js";
import { privacy } from "./privacy.js";
import { provision } from "./provision.js";
import { doctor } from "./doctor.js";
import { init } from "./init.js";
import { installSkillCommand } from "./install-skill.js";
import { realtime } from "./realtime.js";
import { segments } from "./segments.js";
import { sources } from "./sources.js";
import { status } from "./status.js";
import { traffic } from "./traffic.js";

export const COMMANDS: readonly CommandDef[] = Object.freeze([status, segments, traffic, pages, sources, events, funnel, goal, journeys, realtime, privacy, attribution, init, doctor, installSkillCommand, provision]);

/** Commands whose answers are about events: an acquisition filter there joins events to how visitors arrived. */
export const EVENT_COMMANDS: readonly string[] = Object.freeze(["events", "funnel", "goal", "journeys", "realtime"]);
