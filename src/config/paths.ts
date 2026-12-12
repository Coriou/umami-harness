/**
 * Path helpers: whether a path is inside a directory (symlinks and letter case resolved), every checkout of a git
 * repository (main checkout and worktrees, read from git's files, no git process), and where the token cache lives.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export type Env = Readonly<Record<string, string | undefined>>;

/**
 * `p` with its longest existing prefix resolved by the OS (symlinks followed, and the letter case as stored on
 * disk: on a case-insensitive volume `/USERS/X/…` is `/Users/x/…`); the rest kept as written.
 */
export function realish(p: string): string {
  let head = resolve(p);
  const tail: string[] = [];
  while (!existsSync(head) && dirname(head) !== head) {
    tail.unshift(basename(head));
    head = dirname(head);
  }
  try {
    return join(realpathSync.native(head), ...tail);
  } catch {
    return resolve(p);
  }
}

/** True when `p` is `dir` or below it (symlinks and letter case resolved). */
export function isInside(dir: string, p: string): boolean {
  const rel = relative(realish(dir), realish(p));
  // "..cache" is a name inside `dir`: only ".." itself or a "../" prefix leaves it.
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

const readText = (p: string): string | null => {
  try {
    return readFileSync(p, "utf8").trim();
  } catch {
    return null;
  }
};

/** The git directory of the checkout at `top` (`.git`, or the directory a worktree's `.git` file points to), or null. */
function gitDirOf(top: string): string | null {
  const dotGit = join(top, ".git");
  try {
    if (statSync(dotGit).isDirectory()) return dotGit;
    const m = /^gitdir:\s*(.+)$/.exec(readText(dotGit) ?? "");
    return m ? resolve(top, (m[1] as string).trim()) : null;
  } catch {
    return null;
  }
}

/** The repository's `info/exclude` text for the checkout at `top` (a worktree's is its common directory's), or "". */
export function gitInfoExclude(top: string): string {
  const dir = gitDirOf(top);
  if (!dir) return "";
  const common = readText(join(dir, "commondir"));
  return readText(join(common ? resolve(dir, common.trim()) : dir, "info", "exclude")) ?? "";
}

/**
 * Whether git tracks `file` in the checkout at `top`, read from the index without running git: an index entry is
 * its path followed by NUL, preceded by flags whose low 12 bits are the path's length.
 * Only trust a negative result for a standard, intact v2 index. Other formats require Git.
 */
export function isGitTracked(file: string, top: string): boolean | null {
  const dir = gitDirOf(top);
  if (!dir) return null;
  let index: Buffer;
  try {
    index = readFileSync(join(dir, "index"));
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? false : null;
  }
  if (index.length < 32 || index.toString("ascii", 0, 4) !== "DIRC" || index.readUInt32BE(4) !== 2) return null;
  if (!createHash("sha1").update(index.subarray(0, -20)).digest().equals(index.subarray(-20))) return null;
  if (index.includes(Buffer.from("link\0\0"))) return null; // split index, entries also live in a shared file
  const rel = Buffer.from(`${relative(top, file).split(sep).join("/")}\0`);
  const len = rel.length - 1;
  for (let i = index.indexOf(rel); i >= 2; i = index.indexOf(rel, i + 1)) {
    const flags = ((index[i - 2] as number) << 8) | (index[i - 1] as number);
    if ((flags & 0xfff) === Math.min(len, 0xfff)) return true;
  }
  return false;
}

/** The nearest directory at or above `dir` that holds `.git` (a directory or a worktree's file), or null. */
export function gitTop(dir: string): string | null {
  let d = resolve(dir);
  for (;;) {
    if (existsSync(join(d, ".git"))) return d;
    const up = dirname(d);
    if (up === d) return null;
    d = up;
  }
}

/**
 * Every checkout of the repository `root` belongs to: `root`, the main checkout and each worktree. A worktree's
 * `.git` is a FILE `gitdir: <main>/.git/worktrees/<name>`, whose `commondir` leads back to `<main>/.git`, and
 * `<main>/.git/worktrees/*\/gitdir` names each worktree's `.git`. Whatever cannot be read is left out: `root` is
 * always in.
 */
export function repositoryRoots(root: string): string[] {
  const roots = new Set([resolve(root)]);
  const dotGit = join(root, ".git");
  let common: string | null = null;
  try {
    if (statSync(dotGit).isDirectory()) {
      common = dotGit;
    } else {
      const m = /^gitdir:\s*(.+)$/.exec(readText(dotGit) ?? "");
      if (m) {
        const gitdir = resolve(root, m[1] as string);
        const commondir = readText(join(gitdir, "commondir"));
        common = commondir ? resolve(gitdir, commondir) : /[\\/]worktrees[\\/][^\\/]+$/.test(gitdir) ? dirname(dirname(gitdir)) : null;
      }
    }
  } catch {
    // no .git at all: the root alone
  }
  if (common) {
    if (basename(common) === ".git") roots.add(dirname(common));
    let names: string[] = [];
    try {
      names = readdirSync(join(common, "worktrees"));
    } catch {
      // no other worktree
    }
    for (const name of names) {
      const wt = readText(join(common, "worktrees", name, "gitdir"));
      if (wt) roots.add(dirname(resolve(common, "worktrees", name, wt)));
    }
  }
  return [...roots];
}

/** The directories a token cache may never be inside: the project root and every checkout of its repository. */
export function protectedRoots(projectRoot: string): string[] {
  const top = gitTop(projectRoot);
  return [...new Set([resolve(projectRoot), ...(top ? repositoryRoots(top) : [])])];
}

const expandHome = (p: string, home: string): string => p.replace(/^~(?=$|[\\/])/, home);

/**
 * Where the password-login token cache lives: $UMAMI_HARNESS_TOKEN_CACHE, else $XDG_CACHE_HOME/umami-harness/
 * tokens.json, else ~/.cache/umami-harness/tokens.json (Windows: %LOCALAPPDATA%\umami-harness\tokens.json).
 */
export function tokenCachePath(env: Env, o: { platform?: NodeJS.Platform; home?: string } = {}): { path: string; fromEnv: boolean } {
  const home = o.home ?? homedir();
  const platform = o.platform ?? process.platform;
  if (env.UMAMI_HARNESS_TOKEN_CACHE) return { path: resolve(expandHome(env.UMAMI_HARNESS_TOKEN_CACHE, home)), fromEnv: true };
  if (env.XDG_CACHE_HOME) return { path: join(resolve(expandHome(env.XDG_CACHE_HOME, home)), "umami-harness", "tokens.json"), fromEnv: false };
  if (platform === "win32" && env.LOCALAPPDATA) return { path: join(env.LOCALAPPDATA, "umami-harness", "tokens.json"), fromEnv: false };
  return { path: join(home, ".cache", "umami-harness", "tokens.json"), fromEnv: false };
}

/** The display form of a path: relative to `cwd` when below it, else absolute. */
export function displayPath(p: string, cwd: string): string {
  const rel = relative(cwd, p);
  return rel && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel : p;
}
