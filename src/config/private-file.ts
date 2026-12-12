/** File handling shared by the login token cache and credential writers. */
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { configError } from "../errors.js";

/** The real file behind `file` (following symlinks, a dangling one too), or `file` itself. */
export function realTarget(file: string, fs: Pick<typeof nodeFs, "lstatSync" | "readlinkSync"> = nodeFs): string {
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

/** Replace the directory entry atomically, without writing through hard links or
 * making a credential visible under the old file's mode. Resolve symlinks first. */
export function writePrivateFile(target: string, next: string, fs: Pick<typeof nodeFs, "writeFileSync" | "chmodSync" | "renameSync" | "unlinkSync">): void {
  const mode = 0o600;
  const tmp = resolve(dirname(target), `.${basename(target)}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`);
  try {
    fs.writeFileSync(tmp, next, { mode, flag: "wx" });
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, target);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw e;
    try {
      fs.unlinkSync(tmp);
    } catch {
      // already gone
    }
    throw e;
  }
}
