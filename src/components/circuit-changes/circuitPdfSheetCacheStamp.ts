/**
 * Names the code that reads a drawing's sheets: the address of the built file this module sits in. A built file's name
 * carries a hash of its content, and its content names every file it imports (scripts/stableChunks.ts), so the stamp
 * changes whenever the code that reads a PDF could have changed, and what an older build kept on this computer is read
 * again instead of trusted. Empty while developing and for a file without a hash in its name (the address would not
 * change with the code): nothing is kept then.
 */
const address = import.meta.env.DEV ? "" : new URL(import.meta.url).pathname;
export const CIRCUIT_SHEET_CACHE_STAMP = /-[\w-]{8,}\.js$/.test(address) ? address : "";
