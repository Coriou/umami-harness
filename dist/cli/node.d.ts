/** The Node.js floor check. Tiny and dependency-free: the CLI entry imports it before anything else. */
export declare const NODE_FLOOR = 22;
/** null when `version` is new enough, else the message to print. */
export declare function nodeTooOld(version?: string): string | null;
