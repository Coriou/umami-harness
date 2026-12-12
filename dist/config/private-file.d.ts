import * as nodeFs from "node:fs";
/** The real file behind `file` (following symlinks, a dangling one too), or `file` itself. */
export declare function realTarget(file: string, fs?: Pick<typeof nodeFs, "lstatSync" | "readlinkSync">): string;
/** Replace the directory entry atomically, without writing through hard links or
 * making a credential visible under the old file's mode. Resolve symlinks first. */
export declare function writePrivateFile(target: string, next: string, fs: Pick<typeof nodeFs, "writeFileSync" | "chmodSync" | "renameSync" | "unlinkSync">): void;
