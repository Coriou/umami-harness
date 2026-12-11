/**
 * The project's package.json, for `init`: how agents should run the harness here, and an npm script for it.
 * Edits keep the file's indentation, key order and final newline.
 */
export declare const RELEASE_URL: (v?: string) => string;
/** The pinned one-off form: works anywhere, no install, but resolves the package on every call (seconds each). */
export declare const NPX_COMMAND: (v?: string) => string;
type Json = Record<string, unknown>;
export interface PackageJson {
    file: string;
    text: string;
    json: Json;
}
export declare function readPackageJson(root: string): PackageJson | null;
export declare const hasHarnessDependency: (p: PackageJson) => boolean;
/** The script value init writes: the installed bin when the package is a dependency, else the pinned npx form. */
export declare const scriptValue: (p: PackageJson) => string;
/** The name of a script that already runs the harness, or null. */
export declare function harnessScript(p: PackageJson | null): string | null;
/** The package manager of a project, from its lock file. */
export declare function packageManager(root: string): "pnpm" | "yarn" | "bun" | "npm";
/** How an agent runs the harness in this project: through the npm script when there is one, else the pinned npx form. */
export declare function runCommand(root: string, script?: string | null): string;
/** The indentation a JSON text uses (2 spaces when it cannot tell). */
export declare function indentOf(text: string): string | number;
/** Set `scripts[name]` in package.json. An existing different value is kept unless `force`. Returns what happened. */
export declare const setScript: (p: PackageJson, name: string, value: string, force: boolean) => "added" | "replaced" | "unchanged" | "kept";
/** Add umami-harness as a devDependency on this version's release tarball (a no-op when it is already a dependency). */
export declare const addHarnessDependency: (p: PackageJson) => "added" | "unchanged";
/** The command that installs a project's dependencies. */
export declare const installCommand: (root: string) => string;
export {};
