/** The Node.js floor check. Tiny and dependency-free: the CLI entry imports it before anything else. */

export const NODE_FLOOR = 24;

/** null when `version` is new enough, else the message to print. */
export function nodeTooOld(version: string = process.versions.node): string | null {
  const major = Number.parseInt(version.split(".")[0] ?? "0", 10);
  return major >= NODE_FLOOR ? null : `umami-harness needs Node.js ${NODE_FLOOR} or newer (found ${version}): install it from https://nodejs.org`;
}
