import type { CircuitPdfSheetIdentity } from "./circuitPdfSheetIdentity";
import type { CircuitPdfSheetImageEvidence } from "./circuitPdfSheetImages";

/**
 * What matching reads from every sheet of one PDF (its words, and the pictures of its sparse sheets), kept on this computer
 * so a drawing that was read once is not read again each time it is opened. Reading is most of the wait before the
 * reference drawing appears beside the checked one: 3.9 s of 6.6 s for a 56-page pair on the live site (2026-12-04), and
 * in proportion for a 166-page pair, on every opening.
 *
 * One entry per PDF, under the SHA-256 of its bytes, so the same file listed twice (as 官方版本 and as an own version) is
 * read once. An entry is used only by the build that wrote it (`stamp`, circuitPdfSheetCacheStamp.ts) and only when it is
 * whole: a sheet whose words or pictures could not be read is never kept. The PDF itself is not kept here.
 */
export interface CircuitSheetEvidence { sheets: CircuitPdfSheetIdentity[]; images: CircuitPdfSheetImageEvidence[] }
interface Entry extends CircuitSheetEvidence { id: string; stamp: string; pages: number; usedAt: number }

const DATABASE = "work-platform:circuit-sheet-evidence:v1", STORE = "documents", BY_USE = "usedAt";
/** The drawings whose sheets are remembered; the ones written longest ago make room. */
export const CIRCUIT_SHEET_CACHE_KEEP = 16;

/** Whether a kept entry is what this build reads from this very PDF, sheet for sheet. */
export function usableCircuitSheetEvidence(entry: unknown, digest: string, stamp: string, pages: number): entry is Entry {
  const row = entry as Partial<Entry> | null | undefined;
  if (!digest || !stamp || !row || row.id !== digest || row.stamp !== stamp || row.pages !== pages) return false;
  if (!Array.isArray(row.sheets) || !Array.isArray(row.images) || row.sheets.length !== pages || row.images.length !== pages) return false;
  return row.sheets.every(sheet => sheet && Array.isArray(sheet.tokens) && typeof sheet.title === "string" && sheet.textReadFailedPage === undefined) &&
    row.images.every((page, index) => page && page.page === index + 1 && page.state !== "unavailable" && Array.isArray(page.images));
}

/** What may be kept: every sheet's words were read and no picture is still to decode. */
export function completeCircuitSheetEvidence({ sheets, images }: CircuitSheetEvidence) {
  return sheets.length > 0 && images.length === sheets.length && sheets.every(sheet => sheet.textReadFailedPage === undefined) &&
    images.every(page => page.state !== "unavailable" && page.images.every(image => image.kind === "mask" || image.sha256 !== null));
}

let opening: Promise<IDBDatabase | null> | null = null;
function database() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return opening ??= new Promise<IDBDatabase | null>(resolve => {
    let request: IDBOpenDBRequest;
    try { request = indexedDB.open(DATABASE, 1); } catch { resolve(null); return; }
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" }).createIndex(BY_USE, BY_USE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}
const settled = <T,>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

/** The sheets of this PDF as this build read them before on this computer, or null: then the PDF is read. */
export async function readCircuitSheetEvidence(digest: string, stamp: string, pages: number): Promise<CircuitSheetEvidence | null> {
  if (!digest || !stamp) return null;
  try {
    const store = (await database())?.transaction(STORE, "readonly").objectStore(STORE);
    const entry: unknown = store ? await settled(store.get(digest)) : null;
    return usableCircuitSheetEvidence(entry, digest, stamp, pages) ? { sheets: entry.sheets, images: entry.images } : null;
  } catch { return null; }
}

/** Keeps what was read from a PDF. A failure here (private window, full disk) only means the PDF is read again next time. */
export async function writeCircuitSheetEvidence(digest: string, stamp: string, evidence: CircuitSheetEvidence, at = Date.now()): Promise<void> {
  if (!digest || !stamp || !completeCircuitSheetEvidence(evidence)) return;
  try {
    const store = (await database())?.transaction(STORE, "readwrite").objectStore(STORE);
    if (!store) return;
    const entry: Entry = { id: digest, stamp, pages: evidence.sheets.length, usedAt: at, sheets: evidence.sheets, images: evidence.images };
    await settled(store.put(entry));
    // Oldest first: an older build's entries and drawings no longer opened leave as newer ones are written.
    const keys: IDBValidKey[] = await settled(store.index(BY_USE).getAllKeys());
    for (const key of keys.slice(0, Math.max(0, keys.length - CIRCUIT_SHEET_CACHE_KEEP))) store.delete(key);
  } catch { /* nothing is kept; the next opening reads the PDF */ }
}
