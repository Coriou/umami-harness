/**
 * The project's event catalogue (every event it means to send), from the source the config names. Read lazily,
 * only by `events` and `doctor`. Reading runs no project code: a JSON file is parsed, a TS/JS file is read
 * statically (never imported), so a config cannot widen anything programmatically. Any failure is a config error CATALOGUE_UNREADABLE with a fix for its kind.
 */
import type { CatalogueSource } from "../../config/types.js";
export { parseTsObjectCatalogue } from "./ts-object.js";
export interface Catalogue {
    /** Every catalogued event name, in source order (null for kind "none"). */
    names: string[] | null;
    kind: CatalogueSource["kind"];
}
/** A string array, or the string leaves of an object (source order, depth ≤ 3); anything else throws. */
export declare function flattenCatalogue(value: unknown, where: string, depth?: number): string[];
/** Read the catalogue the config names (paths relative to the project root). */
export declare function readCatalogue(source: CatalogueSource, root: string): Promise<Catalogue>;
