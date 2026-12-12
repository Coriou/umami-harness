/**
 * Path helpers: whether a path is inside a directory (symlinks and letter case resolved), every checkout of a git
 * repository (main checkout and worktrees, read from git's files, no git process), and where the token cache lives.
 */
export type Env = Readonly<Record<string, string | undefined>>;
/**
 * `p` with its longest existing prefix resolved by the OS (symlinks followed, and the letter case as stored on
 * disk: on a case-insensitive volume `/USERS/X/…` is `/Users/x/…`); the rest kept as written.
 */
export declare function realish(p: string): string;
/** True when `p` is `dir` or below it (symlinks and letter case resolved). */
export declare function isInside(dir: string, p: string): boolean;
/** The repository's `info/exclude` text for the checkout at `top` (a worktree's is its common directory's), or "". */
export declare function gitInfoExclude(top: string): string;
/**
 * Whether git tracks `file` in the checkout at `top`, read from the index without running git: an index entry is
 * its path followed by NUL, preceded by flags whose low 12 bits are the path's length.
 * Only trust a negative result for a standard, intact v2 index. Other formats require Git.
 */
export declare function isGitTracked(file: string, top: string): boolean | null;
/** The nearest directory at or above `dir` that holds `.git` (a directory or a worktree's file), or null. */
export declare function gitTop(dir: string): string | null;
/**
 * Every checkout of the repository `root` belongs to: `root`, the main checkout and each worktree. A worktree's
 * `.git` is a FILE `gitdir: <main>/.git/worktrees/<name>`, whose `commondir` leads back to `<main>/.git`, and
 * `<main>/.git/worktrees/*\/gitdir` names each worktree's `.git`. Whatever cannot be read is left out: `root` is
 * always in.
 */
export declare function repositoryRoots(root: string): string[];
/** The directories a token cache may never be inside: the project root and every checkout of its repository. */
export declare function protectedRoots(projectRoot: string): string[];
/**
 * Where the password-login token cache lives: $UMAMI_HARNESS_TOKEN_CACHE, else $XDG_CACHE_HOME/umami-harness/
 * tokens.json, else ~/.cache/umami-harness/tokens.json (Windows: %LOCALAPPDATA%\umami-harness\tokens.json).
 */
export declare function tokenCachePath(env: Env, o?: {
    platform?: NodeJS.Platform;
    home?: string;
}): {
    path: string;
    fromEnv: boolean;
};
/** The display form of a path: relative to `cwd` when below it, else absolute. */
export declare function displayPath(p: string, cwd: string): string;
