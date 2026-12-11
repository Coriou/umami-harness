/** The read commands, in help order. Onboarding and provisioning commands join this list. */
import type { CommandDef } from "../command.js";
export declare const COMMANDS: readonly CommandDef[];
/** Commands whose answers are about events: an acquisition filter there joins events to how visitors arrived. */
export declare const EVENT_COMMANDS: readonly string[];
