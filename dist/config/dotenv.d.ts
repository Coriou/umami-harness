/**
 * A minimal dotenv reader: `KEY=VALUE` lines, an `export ` prefix allowed, single or double quotes, `#`
 * comments (whole lines, or after an unquoted value following whitespace), no interpolation. The first
 * occurrence of a key wins. A missing file is fine. The harness never injects what it reads into process.env,
 * and reads only the variables the config names.
 */
export declare function parseDotenv(text: string): Record<string, string>;
/** The parsed file, or null when it does not exist (any other read error is thrown). */
export declare function readDotenv(file: string): Record<string, string> | null;
