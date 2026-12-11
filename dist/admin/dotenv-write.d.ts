/**
 * Files provision touches: the dotenv file that receives the agent's key (written atomically, always 0600, a
 * symlink followed to its real file) and the admin password file (read only, refused when open to group or others).
 */
import * as nodeFs from "node:fs";
type Fs = Pick<typeof nodeFs, "lstatSync" | "readlinkSync" | "readFileSync" | "statSync" | "writeFileSync" | "chmodSync" | "renameSync" | "unlinkSync">;
/** The real file behind `file` (following symlinks, a dangling one too), or `file` itself. */
export declare function realTarget(file: string, fs?: Fs): string;
/** Whether the file has a `name=` line: true / false, or null when the file does not exist. */
export declare function hasEnvLine(file: string, name: string, fs?: Fs): boolean | null;
export interface EnvWrite {
    path: string;
    action: "replaced" | "appended" | "created";
    mode: number;
    previousMode: number | null;
}
/**
 * Set `name=value` in a dotenv file: replace every `name=` line (an `export ` prefix too), else append one. Follows
 * a symlink to the real file and writes that atomically (a temp file in the same directory, renamed over it),
 * ALWAYS mode 0600: the value is a secret, so a group- or world-readable file is tightened (`previousMode` says from
 * what; null when the file is created). No other line is touched.
 */
export declare function writeEnvValue(file: string, name: string, value: string, fs?: Fs): EnvWrite;
/**
 * The admin password, from the file the variable `varName` names. Refused: unset, missing, not a regular file,
 * any permission for group or others (it must be 0600 or 0400), empty, several lines. One trailing newline is
 * trimmed. A password is never taken on the command line or from a variable's value.
 */
export declare function readAdminPassword(varName: string, file: string | undefined, fs?: Fs, home?: string): string;
/** A random password for the agent user (held in memory only, never printed). */
export declare const randomPassword: () => string;
/** Today's key name (local day). */
export declare function keyNameFor(prefix: string, now: number): string;
/** Umami's own display prefix of a key (src/lib/api-key.ts: "umami_" + 8). */
export declare const keyPrefix: (key: string) => string;
export {};
