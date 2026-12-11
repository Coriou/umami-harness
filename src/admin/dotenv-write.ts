/**
 * Files provision touches: the dotenv file that receives the agent's key (written atomically, always 0600, a
 * symlink followed to its real file) and the admin password file (read only, refused when open to group or others).
 */

import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { configError } from "../errors.js";

type Fs = Pick<typeof nodeFs, "lstatSync" | "readlinkSync" | "readFileSync" | "statSync" | "writeFileSync" | "chmodSync" | "renameSync" | "unlinkSync">;

/** The real file behind `file` (following symlinks, a dangling one too), or `file` itself. */
export function realTarget(file: string, fs: Fs = nodeFs): string {
  let p = resolve(file);
  for (let hops = 0; hops < 20; hops++) {
    let st: nodeFs.Stats;
    try {
      st = fs.lstatSync(p);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return p;
      throw e;
    }
    if (!st.isSymbolicLink()) return p;
    p = resolve(dirname(p), String(fs.readlinkSync(p)));
  }
  throw configError("CONFIG_INVALID", `${file}: too many symbolic links`);
}

const lineRe = (name: string): RegExp => new RegExp(`^(?:export\\s+)?${name}\\s*=`);

/** Whether the file has a `name=` line: true / false, or null when the file does not exist. */
export function hasEnvLine(file: string, name: string, fs: Fs = nodeFs): boolean | null {
  try {
    return String(fs.readFileSync(realTarget(file, fs), "utf8")).split(/\r?\n/).some((l) => lineRe(name).test(l.trim()));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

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
export function writeEnvValue(file: string, name: string, value: string, fs: Fs = nodeFs): EnvWrite {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || /[\r\n]/.test(value)) throw new Error("writeEnvValue: bad name or value (a bug)");
  const target = realTarget(file, fs);
  let text: string | null = null;
  let previousMode: number | null = null;
  const mode = 0o600;
  try {
    text = String(fs.readFileSync(target, "utf8"));
    previousMode = fs.statSync(target).mode & 0o777;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  let action: EnvWrite["action"];
  let next: string;
  if (text === null) {
    action = "created";
    next = `${name}=${value}\n`;
  } else {
    let hit = false;
    const out = text.split("\n").map((line) => {
      if (!lineRe(name).test(line.trim())) return line;
      hit = true;
      return `${name}=${value}${line.endsWith("\r") ? "\r" : ""}`;
    });
    if (hit) {
      action = "replaced";
      next = out.join("\n");
    } else {
      action = "appended";
      next = `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${name}=${value}\n`;
    }
  }
  const tmp = resolve(dirname(target), `.${basename(target)}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`);
  try {
    fs.writeFileSync(tmp, next, { mode, flag: "wx" });
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, target);
  } catch (e) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // already gone
    }
    throw e;
  }
  return { path: target, action, mode, previousMode };
}

/**
 * The admin password, from the file the variable `varName` names. Refused: unset, missing, not a regular file,
 * any permission for group or others (it must be 0600 or 0400), empty, several lines. One trailing newline is
 * trimmed. A password is never taken on the command line or from a variable's value.
 */
export function readAdminPassword(varName: string, file: string | undefined, fs: Fs = nodeFs, home: string = homedir()): string {
  const fixFile = `put the Umami admin password alone in a file outside the project (chmod 600) and set ${varName} to its path, in the environment or .env`;
  if (!file) throw configError("ADMIN_PASSWORD_FILE", `${varName} is not set: provision reads the admin password from a file, never from the command line`, fixFile);
  const path = resolve(file.replace(/^~(?=$|[\\/])/, home));
  let st: nodeFs.Stats;
  try {
    st = fs.statSync(path);
  } catch (e) {
    throw configError("ADMIN_PASSWORD_FILE", `${varName}: ${path} cannot be read (${(e as NodeJS.ErrnoException).code ?? "error"})`, fixFile);
  }
  if (!st.isFile()) throw configError("ADMIN_PASSWORD_FILE", `${varName}: ${path} is not a regular file`, fixFile);
  const mode = st.mode & 0o777;
  if (mode & 0o077) throw configError("ADMIN_PASSWORD_FILE", `${varName}: ${path} is open to group or others (mode ${mode.toString(8).padStart(4, "0")})`, `chmod 600 ${path}`);
  const password = String(fs.readFileSync(path, "utf8")).replace(/\r?\n$/, "");
  if (!password) throw configError("ADMIN_PASSWORD_FILE", `${varName}: ${path} is empty`, fixFile);
  if (/[\r\n]/.test(password)) throw configError("ADMIN_PASSWORD_FILE", `${varName}: ${path} must hold the password on one line`, fixFile);
  return password;
}

/** A random password for the agent user (held in memory only, never printed). */
export const randomPassword = (): string => randomBytes(24).toString("base64url");

/** Today's key name (local day). */
export function keyNameFor(prefix: string, now: number): string {
  const d = new Date(now);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${prefix}${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Umami's own display prefix of a key (src/lib/api-key.ts: "umami_" + 8). */
export const keyPrefix = (key: string): string => key.slice(0, 14);
