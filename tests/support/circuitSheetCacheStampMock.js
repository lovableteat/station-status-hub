// Stand-in for src/components/circuit-changes/circuitPdfSheetCacheStamp.ts in the Vite fixture: a development address
// carries no content hash, so the real module keeps nothing there. The browser test names the build in the address.
export const CIRCUIT_SHEET_CACHE_STAMP = new URLSearchParams(location.search).get('qaBuild') || '';
