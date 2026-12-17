import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  CIRCUIT_PDF_LABEL_LIMIT, CIRCUIT_PDF_MAX_BYTES, CIRCUIT_PDF_MAX_PAGES, CIRCUIT_PDF_NAME_LIMIT, circuitPdfDateFromFile, circuitPdfResumePage,
  emptyCircuitPdfRegistry, mergeCircuitPdfRegistry, visibleCircuitPdfDocuments, type CircuitPdfDocument, type CircuitPdfKind, type CircuitPdfRegistry,
} from "./circuitPdf";
import { isPdfFile, openCircuitPdf } from "./pdfRender";
import { nameCircuitFailure, sayCircuitFailure } from "./circuitPdfFailureWords";
import { downloadCircuitPdf, loadCircuitPdfRegistry, saveCircuitPdfRegistry, uploadCircuitPdf } from "./pdfStorage";
import { loadCircuitPdfOfficial, saveCircuitPdfOfficial, type CircuitPdfOfficial } from "./officialPdfStorage";
import {
  circuitAlignOffsets, invertCircuitAlignPins, matchCircuitPdfSheets, normalizeCircuitAlignPins, pairIdenticalCircuitPdfSheets,
  resolveCircuitPagePairs, setCircuitAlignPin, type CircuitAlignPin, type CircuitAlignSource, type CircuitPdfSheetMatch,
} from "./circuitPdfAlign";
import { readCircuitSheetEvidence, writeCircuitSheetEvidence } from "./circuitPdfSheetCache";
import { CIRCUIT_SHEET_CACHE_STAMP } from "./circuitPdfSheetCacheStamp";
import { readCircuitPdfRawSheetIdentities } from "./circuitPdfSheetReader";
import { applyCircuitPdfContentsTitles, type CircuitPdfSheetIdentity } from "./circuitPdfSheetIdentity";
import { circuitSheetClueRows, type CircuitPdfSheetClue } from "./circuitPdfSheetClues";
import { readCircuitPdfSheetImageEvidence, settledCircuitSheetImages, type CircuitPdfSheetImageEvidence } from "./circuitPdfSheetImages";

export interface CircuitPdfModel {
  registry: CircuitPdfRegistry; documents: CircuitPdfDocument[];
  loading: boolean; saving: boolean; error: string; uploading: string;
  active: CircuitPdfDocument | null; compare: CircuitPdfDocument | null;
  official: CircuitPdfDocument | null; officialPdf: PDFDocumentProxy | null; officialPage: number;
  activePdf: PDFDocumentProxy | null; comparePdf: PDFDocumentProxy | null;
  opening: boolean; openError: string; needsLocalFile: boolean;
  localIdentityWarning?: string;
  page: number; comparePage: number; compareOffset: number;
  /** The baseline page shown beside a working page (0: none). Pages are matched by content, then by the user's pins. */
  comparePageFor: (page: number) => number;
  /** How the baseline page on screen was found, and whether the two PDFs are still being read to match their pages. */
  alignment: { progress?: { done: number; total: number }; error?: string; retry?: () => void; source: CircuitAlignSource; offset: number | null; aligning: boolean; conflict?: boolean; match?: CircuitPdfSheetMatch };
  matchFor: (workingPage: number) => CircuitPdfSheetMatch | undefined;
  /** Preview a reordered subset against the whole baseline using only evidence available within that subset. */
  matchSubset: (workingPhysicalPages: readonly number[]) => CircuitPdfSheetMatch[];
  loadSheetClues: (signal: AbortSignal) => Promise<CircuitPdfSheetClue[]>;
  /** Changes whenever any page's match changes; for work that keeps results per matched page pair. */
  alignmentKey: string;
  /** Manually match this working page only. Other sheets can occur in any order. */
  setComparePage: (page: number) => void;
  /** Drops the user's pin deciding the page on screen, so the automatic match applies again. */
  clearComparePin: () => void;
  /** `kind` lists the PDF under 官方版本 or 自己畫的版本 on the 官方版本 page (uploads elsewhere leave it unset). */
  upload: (file: File, options?: { kind?: CircuitPdfKind }) => Promise<void>; openLocal: (file: File) => Promise<void>;
  /** Opens a version at a page, e.g. the page a picture was framed on. Returns false when that version is no longer offered. */
  show: (documentId: string, page: number) => boolean;
  select: (id: string) => void; setCompare: (id: string) => void; setCompareOffset: (offset: number) => void; swapComparison: () => void;
  setOfficial: (id: string) => Promise<void>; compareOfficial: () => void;
  goTo: (page: number) => void; setChecked: (page: number, checked: boolean) => void;
  updateDocument: (id: string, patch: { date?: string; label?: string; kind?: CircuitPdfKind }) => void;
  removeDocument: (id: string) => Promise<void>; restoreDocument: (id: string) => Promise<void>; reload: () => Promise<void>; clearError: () => void;
}

const empty = emptyCircuitPdfRegistry;
const now = () => new Date().toISOString();
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Downloaded PDFs stay in memory for this browser session, so reopening the dialog or switching versions does not fetch them again.
const downloaded = new Map<string, ArrayBuffer>();
const DOWNLOAD_CACHE_BYTES = 300 * 1024 * 1024;
function remember(path: string, bytes: ArrayBuffer) {
  downloaded.delete(path); downloaded.set(path, bytes);
  let total = [...downloaded.values()].reduce((sum, value) => sum + value.byteLength, 0);
  for (const [key, value] of downloaded) { if (total <= DOWNLOAD_CACHE_BYTES || key === path) break; downloaded.delete(key); total -= value.byteLength; }
}
// A PDF over the server's limit is opened from the uploader's own file; it is kept here until the page is reloaded.
const localFiles = new Map<string, File>();
const positionKey = (userId: string, seriesId: string) => `circuit-pdf-position:v1:${userId}:${seriesId}`;
// Cloud originals and fingerprinted local versions are immutable. An older local version is only tied to its open PDF.
const identityCache = new Map<string, CircuitPdfSheetIdentity[]>();
const localIdentities = new WeakMap<PDFDocumentProxy, CircuitPdfSheetIdentity[]>();
const matchCache = new WeakMap<CircuitPdfSheetIdentity[], WeakMap<CircuitPdfSheetIdentity[], CircuitPdfSheetMatch[]>>();
interface SheetArtwork { raw: CircuitPdfSheetIdentity[]; images: CircuitPdfSheetImageEvidence[] }
const artworkCache = new WeakMap<CircuitPdfSheetIdentity[], SheetArtwork>();
interface SheetAlignment {
  baseline: CircuitPdfSheetIdentity[]; baseRaw: CircuitPdfSheetIdentity[]; workRaw: CircuitPdfSheetIdentity[]; matches: CircuitPdfSheetMatch[];
  baseImages: CircuitPdfSheetImageEvidence[]; workImages: CircuitPdfSheetImageEvidence[];
}
const NO_PINS: CircuitAlignPin[] = [];
// SHA-256 of the bytes each open PDF was read from. Two versions with the same digest are the same file: its sheets are
// read once, and every sheet is its own counterpart (pairIdenticalCircuitPdfSheets).
const contentDigests = new WeakMap<PDFDocumentProxy, string>();
async function openWithDigest(bytes: ArrayBuffer) {
  const [pdf, digest] = await Promise.all([openCircuitPdf(bytes), localPdfDigest(bytes).catch(() => "")]);
  if (digest) contentDigests.set(pdf, digest);
  return pdf;
}
const withArtwork = (raw: CircuitPdfSheetIdentity[], images: CircuitPdfSheetImageEvidence[]): SheetArtwork => ({ images, raw: raw.map((sheet, index) => {
  const page = images[index];
  const artwork = page?.page === index + 1 && page.state === "read" && page.images.length === 1 ? page.images[0].signature : undefined;
  return artwork ? {...sheet, artwork} : sheet;
}) });
async function identitiesOf(row: CircuitPdfDocument, pdf: PDFDocumentProxy, signal: AbortSignal, onPage?: (done: number) => void) {
  const digest = contentDigests.get(pdf);
  const key = digest || (row.localOnly ? row.sha256 : row.path);
  const stored = key ? identityCache.get(key) : localIdentities.get(pdf);
  if (stored) return stored;
  const keep = (sheets: CircuitPdfSheetIdentity[]) => {
    if (key) {
      identityCache.set(key, sheets);
      while (identityCache.size > 12) identityCache.delete(identityCache.keys().next().value as string);
    } else localIdentities.set(pdf, sheets);
  };
  // What this build read from the same file before, on this computer: then the PDF is not read again (circuitPdfSheetCache).
  const kept = digest ? await readCircuitSheetEvidence(digest, CIRCUIT_SHEET_CACHE_STAMP, pdf.numPages) : null;
  signal.throwIfAborted();
  if (kept) {
    artworkCache.set(kept.sheets, withArtwork(kept.sheets, kept.images));
    keep(kept.sheets);
    return kept.sheets;
  }
  let complete = true;
  const sheets = await readCircuitPdfRawSheetIdentities(pdf, signal, () => { complete = false; }, onPage);
  if (complete && !signal.aborted) keep(sheets);
  return sheets;
}
async function sheetArtwork(pdf: PDFDocumentProxy, raw: CircuitPdfSheetIdentity[], signal: AbortSignal): Promise<SheetArtwork> {
  signal.throwIfAborted();
  const cached = artworkCache.get(raw);
  if (cached) return cached;
  // Inspect each sheet using only clues printed on that sheet, even when the complete PDF includes a contents table.
  let images: CircuitPdfSheetImageEvidence[];
  try { images = await readCircuitPdfSheetImageEvidence(pdf, raw, signal); }
  catch {
    signal.throwIfAborted();
    images = raw.map((_, index) => ({page: index + 1, state: "unavailable", images: []}));
  }
  signal.throwIfAborted();
  const result = withArtwork(raw, images);
  // The raw-array key is shared only by immutable versions (path/fingerprint) or by the same open local PDF.
  // A temporary PDF.js decode failure must not permanently remove evidence for an otherwise readable sheet.
  if (images.every(settledCircuitSheetImages)) {
    artworkCache.set(raw, result);
    // Kept only when whole (the write checks the words as well); a failure to keep it changes nothing here.
    const digest = contentDigests.get(pdf);
    if (digest) void writeCircuitSheetEvidence(digest, CIRCUIT_SHEET_CACHE_STAMP, { sheets: raw, images });
  }
  return result;
}
const pinsKey = (seriesId: string, pair: string) => `circuit-pdf-align:v1:${seriesId}:${pair}`;
function readPins(seriesId: string, pair: string): CircuitAlignPin[] {
  if (!pair) return NO_PINS;
  try { return normalizeCircuitAlignPins(JSON.parse(window.localStorage.getItem(pinsKey(seriesId, pair)) || "[]")); } catch { return NO_PINS; }
}
function writePins(seriesId: string, pair: string, pins: CircuitAlignPin[]) {
  try { if (pins.length) window.localStorage.setItem(pinsKey(seriesId, pair), JSON.stringify(pins)); else window.localStorage.removeItem(pinsKey(seriesId, pair)); } catch { /* the pins still hold until the window closes */ }
}

function reversedPagePins(pins: readonly CircuitAlignPin[]) {
  const inverted = invertCircuitAlignPins(pins);
  const seen = new Set<number>(), conflicts = new Set<number>();
  for (const pin of inverted) {
    if (seen.has(pin.from)) conflicts.add(pin.from);
    seen.add(pin.from);
  }
  return { pins: inverted.filter(pin => !conflicts.has(pin.from)), conflicts };
}

/**
 * `autoCompareOfficial` picks a default baseline when entering AI 比對. A selected baseline takes precedence.
 */
export function useCircuitPdfs({ open, seriesId, canEdit, userId, userName, autoCompareOfficial = true }: { open: boolean; seriesId: string; canEdit: boolean; userId: string; userName: string; autoCompareOfficial?: boolean }): CircuitPdfModel {
  const [registry, setRegistry] = useState<CircuitPdfRegistry>(empty);
  const [officialSelection, setOfficialSelection] = useState<CircuitPdfOfficial | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState("");
  const [activeId, setActiveId] = useState("");
  const [compareId, setCompareId] = useState("");
  // Pins per version pair ("baseline>working"), and the automatic page match per pair.
  /** How far the matching of the two drawings' sheets has come, and why it failed. */
  const [alignment, setAlignment] = useState({ done: 0, total: 0, error: "" }), [alignRetry, setAlignRetry] = useState(0);
  const retryAlignment = useCallback(() => { setComputed(null); setAlignRetry(value => value + 1); }, []);
  const [pinBook, setPinBook] = useState<Record<string, CircuitAlignPin[]>>({});
  const [computed, setComputed] = useState<{ key: string; base: PDFDocumentProxy; work: PDFDocumentProxy; data: SheetAlignment | null } | null>(null);
  const [page, setPage] = useState(1);
  const pageRef = useRef(page); pageRef.current = page;
  const [pdfs, setPdfs] = useState<Record<string, PDFDocumentProxy>>({});
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState("");
  const [localFileId, setLocalFileId] = useState("");
  const [openRetry, setOpenRetry] = useState(0);
  const scope = `${userId}:${seriesId}:${open}`;
  const scopeRef = useRef(scope); scopeRef.current = scope;
  const registryRef = useRef(registry); registryRef.current = registry;
  const pending = useRef<CircuitPdfRegistry>(empty());
  const flushing = useRef<Promise<void> | null>(null);
  const flushTimer = useRef<ReturnType<typeof setTimeout>>();
  const opened = useRef(new Map<string, Promise<PDFDocumentProxy>>());
  const placed = useRef("");
  const official = officialSelection?.document || null;
  // The official original comes from its protected snapshot, independent of later edits to the legacy version list.
  const documents = useMemo(() => visibleCircuitPdfDocuments(official ? { ...registry, documents: [...registry.documents.filter(row => row.id !== official.id), official] } : registry), [registry, official]);
  const active = documents.find(row => row.id === activeId) || null;
  const officialRef = useRef(official); officialRef.current = official;
  const defaultCompare = autoCompareOfficial && active
    ? official && official.id !== activeId ? official : documents.find(row => row.id !== activeId)
    : null;
  const compare = documents.find(row => row.id === compareId && row.id !== activeId) || defaultCompare || null;
  const pairKey = active && compare ? `${compare.id}>${active.id}` : "";
  const reverseKey = active && compare ? `${active.id}>${compare.id}` : "";
  // Pairs set by hand are shared with the PDF list (2026-12-17: kept in one browser only, a colleague saw those pages as not
  // compared); what this computer kept before counts until the pair has been saved there.
  const sharedPins = registry.pins;
  const explicitPins = useMemo(() => pinBook[pairKey] ?? (sharedPins?.[pairKey] ? normalizeCircuitAlignPins(sharedPins[pairKey].pins) : readPins(seriesId, pairKey)), [pinBook, pairKey, seriesId, sharedPins]);
  const oppositePins = useMemo(() => pinBook[reverseKey] ?? (sharedPins?.[reverseKey] ? normalizeCircuitAlignPins(sharedPins[reverseKey].pins) : readPins(seriesId, reverseKey)), [pinBook, reverseKey, seriesId, sharedPins]);
  const inverse = useMemo(() => reversedPagePins(oppositePins), [oppositePins]);
  const pins = explicitPins.length ? explicitPins : inverse.pins;
  const activeProxy = active ? pdfs[active.id] || null : null, compareProxy = compare ? pdfs[compare.id] || null : null;
  const ready = computed?.key === pairKey && computed.base === compareProxy && computed.work === activeProxy;
  const aligned = ready ? computed.data : null;
  // Until the sheets are matched, two drawings of as many sheets are shown page by page (said as 對齊中): the first reading of
  // two drawings of 374 sheets took half a minute with nothing beside the sheet being read.
  const provisional = !ready && Boolean(active && compare && activeProxy && compareProxy && active.pages === compare.pages) ? active!.pages : 0;
  const autoOffsets = useMemo(() => aligned ? circuitAlignOffsets(aligned.matches.map(item => item.page)) : provisional ? Array<number | null>(provisional).fill(0) : null, [aligned, provisional]);
  const pairs = useMemo(() => {
    const mapped = resolveCircuitPagePairs(active?.pages ?? 0, compare?.pages ?? 0, autoOffsets, pins, "page");
    for (const from of inverse.conflicts) if (mapped[from - 1]) mapped[from - 1] = { page: 0, offset: null, source: "pin", conflict: true };
    return mapped;
  }, [active?.pages, compare?.pages, autoOffsets, pins, inverse]);
  const resolveFor = useCallback((target: number) => pairs[target - 1] ?? null, [pairs]);
  const matchFor = useCallback((target: number): CircuitPdfSheetMatch | undefined => {
    const pairing = pairs[target - 1], match = aligned?.matches[target - 1];
    if (!pairing) return undefined;
    if (pairing.conflict || pairing.source === "pin") {
      const base = aligned?.baseline[pairing.page - 1];
      return { title: match?.title ?? "", printedPage: match?.printedPage ?? null, baselineTitle: base?.title ?? "",
        titleSource: match?.titleSource, baselineTitleSource: base?.titleSource, baselinePrintedPage: base?.printedPage ?? null,
        page: pairing.page || null, reason: pairing.conflict ? "conflict" : "manual" };
    }
    return match;
  }, [pairs, aligned]);
  const loadSheetClues = useCallback(async (signal: AbortSignal) => {
    signal.throwIfAborted();
    if (!aligned || !activeProxy || !compareProxy) throw new Error("兩份 PDF 的內容還沒讀完，所以配對清單還做不出來。等圖面上方的「開啟中」或「對齊中」消失，再按一次。");
    const working = applyCircuitPdfContentsTitles(aligned.workRaw);
    return [...circuitSheetClueRows("基準版", aligned.baseRaw, aligned.baseline, aligned.baseImages),
      ...circuitSheetClueRows("比對版", aligned.workRaw, working, aligned.workImages, matchFor)];
  }, [aligned, activeProxy, compareProxy, matchFor]);
  const matchSubset = useCallback((workingPhysicalPages: readonly number[]) => {
    if (!aligned) throw new Error("兩份 PDF 的內容還沒讀完，所以還不能查。等圖面上方的「開啟中」或「對齊中」消失，再按一次。");
    if (!workingPhysicalPages.length) throw new Error("還沒有填頁碼。請至少填一頁比對版的頁碼。");
    const unique = new Set<number>();
    const subset = workingPhysicalPages.map(number => {
      if (!Number.isInteger(number) || number < 1 || number > aligned.workRaw.length) throw new Error(`比對版只有 ${aligned.workRaw.length} 頁，請填 1 到 ${aligned.workRaw.length} 之間的頁碼。`);
      if (unique.has(number)) throw new Error(`第 ${number} 頁填了兩次，留一個就好。`);
      unique.add(number);
      return aligned.workRaw[number - 1];
    });
    // A failed read can hide the real owner even if that sheet was omitted from the preview.
    const completeBookRows = workingPhysicalPages.map(number => aligned.matches[number - 1]);
    if (completeBookRows.some(row => row.readFailure)) return completeBookRows;
    return matchCircuitPdfSheets(aligned.baseRaw, subset).map((match, index) => {
      if (match.page === null) return match;
      const full = completeBookRows[index];
      if (full.page === match.page) return match;
      // Omitting the actual owner of a baseline sheet can make a copied title, circuit or
      // illustration appear unique. Known competition may veto the preview, never confirm it.
      const extracted = {baselinePage: match.page, score: 0, reason: "只抽這幾頁時出現此候選，整份文件未確認這個對應"};
      const primary = full.page === null ? full.candidateDiagnostic ?? extracted :
        {baselinePage: full.page, score: 0, reason: "整份文件指向這張基準圖，抽頁時的線索指向另一張"};
      const others = [extracted, ...(full.candidateAlternatives ?? [])].filter((candidate, index, all) =>
        candidate.baselinePage !== primary.baselinePage && all.findIndex(row => row.baselinePage === candidate.baselinePage) === index);
      return { ...match, page: null, reason: "ambiguous", captionWarning: undefined, baselineTitle: "", baselinePrintedPage: null, baselineTitleSource: undefined,
        candidateDiagnostic: primary, candidateAlternatives: others.slice(0, 2) } satisfies CircuitPdfSheetMatch;
    });
  }, [aligned]);
  const resolved = resolveFor(page);
  const comparePage = resolved?.page || 0;
  const compareOffset = resolved?.offset ?? 0;
  const officialPage = compare && official && compare.id === official.id ? comparePage : active && official && active.id === official.id ? page : 0;
  const alignmentKey = `${pairKey}|${autoOffsets ? autoOffsets.join(",") : "-"}|${pins.map(pin => `${pin.from}:${pin.offset}`).join(",")}|${[...inverse.conflicts].join(",")}`;
  const sharePins = useRef<(delta: Partial<CircuitPdfRegistry>) => void>(() => {});
  const savePins = useCallback((pair: string, next: CircuitAlignPin[]) => {
    if (!pair) return;
    setPinBook(book => ({ ...book, [pair]: next }));
    writePins(seriesId, pair, next);
    if (canEdit) sharePins.current({ pins: { [pair]: { at: now(), pins: next } } });
  }, [seriesId, canEdit]);
  // What is on screen right now, for actions that continue from it (a new upload keeps the page being read).
  const onScreen = useRef<{ documentId: string; page: number }>({ documentId: "", page: 1 });
  onScreen.current = { documentId: active?.id || "", page };

  const flush = useCallback(async () => {
    clearTimeout(flushTimer.current);
    if (flushing.current) { await flushing.current; }
    const delta = pending.current;
    if (!canEdit || (!delta.documents.length && !Object.keys(delta.pages).length && !Object.keys(delta.positions).length && !Object.keys(delta.pins ?? {}).length)) return;
    const captured = scopeRef.current;
    pending.current = empty();
    const run = (async () => {
      setSaving(true);
      try {
        const saved = await saveCircuitPdfRegistry(seriesId, latest => mergeCircuitPdfRegistry(latest, delta));
        if (scopeRef.current === captured) { setRegistry(mergeCircuitPdfRegistry(saved, pending.current)); setError(""); }
      } catch (failure) {
        // Nothing is dropped: the unsaved entries go back in front of anything newer and are sent with the next save.
        pending.current = mergeCircuitPdfRegistry(delta, pending.current);
        if (scopeRef.current === captured) setError(sayCircuitFailure("PDF 清單和進度還沒存進系統", failure, { kept: "你的變更還留在畫面上，下一次儲存時會一起送出。", again: "" }));
        throw failure;
      } finally { if (scopeRef.current === captured) setSaving(false); }
    })();
    flushing.current = run;
    try { await run; } finally { if (flushing.current === run) flushing.current = null; }
  }, [canEdit, seriesId]);

  const queue = useCallback((delta: Partial<CircuitPdfRegistry>, immediately = false) => {
    const patch = { ...empty(), ...delta };
    setRegistry(current => mergeCircuitPdfRegistry(current, patch));
    if (!canEdit) return Promise.resolve();
    pending.current = mergeCircuitPdfRegistry(pending.current, patch);
    clearTimeout(flushTimer.current);
    if (immediately) return flush();
    flushTimer.current = setTimeout(() => { void flush().catch(() => {}); }, 900);
    return Promise.resolve();
  }, [canEdit, flush]);
  sharePins.current = delta => void queue(delta);

  // Switching to another tab or closing the browser sends progress that is still waiting for its short delay.
  useEffect(() => {
    if (!open) return;
    const leave = () => { if (document.visibilityState === "hidden") void flush().catch(() => {}); };
    document.addEventListener("visibilitychange", leave); window.addEventListener("pagehide", leave);
    return () => { document.removeEventListener("visibilitychange", leave); window.removeEventListener("pagehide", leave); };
  }, [open, flush]);

  const reload = useCallback(async () => {
    const captured = scopeRef.current;
    setLoading(true); setError("");
    try {
      const [latest, selection] = await Promise.all([loadCircuitPdfRegistry(seriesId), loadCircuitPdfOfficial(seriesId)]);
      if (scopeRef.current === captured) { setRegistry(mergeCircuitPdfRegistry(latest, pending.current)); setOfficialSelection(selection); }
    } catch (failure) {
      if (scopeRef.current === captured) setError(sayCircuitFailure("PDF 清單沒有讀到", failure, { kept: "已經上傳的 PDF 都還在系統裡，只是這次沒有讀到。", again: "把這個視窗關掉再打開一次" }));
    } finally { if (scopeRef.current === captured) setLoading(false); }
  }, [seriesId]);

  useEffect(() => {
    if (!open || !seriesId) return;
    placed.current = ""; setActiveId(""); setCompareId(""); setPinBook({}); setComputed(null); setOpenError(""); setLocalFileId("");
    setRegistry(empty()); setOfficialSelection(null); pending.current = empty();
    void reload();
    const cache = opened.current;
    return () => {
      // Leaving saves what is still waiting, then frees the PDFs held in memory.
      void flush().catch(() => {});
      for (const promise of cache.values()) void promise.then(pdf => pdf.destroy()).catch(() => {});
      cache.clear(); setPdfs({});
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, seriesId, userId]);

  // Open on the version this person was last reading, otherwise the newest drawing date.
  useEffect(() => {
    if (!open || loading || activeId || !documents.length) return;
    const position = latestPosition(registry, userId, seriesId);
    const start = documents.find(row => row.id === position?.documentId) || documents[0];
    setActiveId(start.id);
  }, [open, loading, activeId, documents, registry, userId, seriesId]);

  const load = useCallback((row: CircuitPdfDocument) => {
    let promise = opened.current.get(row.id);
    if (!promise) {
      promise = (async () => {
        if (row.localOnly) {
          const file = localFiles.get(row.id);
          if (!file) throw Object.assign(new Error("這份 PDF 超過 50 MB，系統沒有存檔，只留在上傳的那台電腦上。請按下面的「選擇檔案開啟」，選同一個檔。"), { localFile: true });
          return openWithDigest(await file.arrayBuffer());
        }
        let bytes = downloaded.get(row.path);
        if (!bytes) { bytes = await downloadCircuitPdf(row.path); remember(row.path, bytes); }
        return openWithDigest(bytes);
      })();
      opened.current.set(row.id, promise);
      promise.catch(() => { if (opened.current.get(row.id) === promise) opened.current.delete(row.id); });
    }
    return promise;
  }, []);

  useEffect(() => {
    if (!open) return;
    const wanted = [active, compare].filter((row): row is CircuitPdfDocument => Boolean(row));
    if (!wanted.length) { setOpening(false); setOpenError(""); setLocalFileId(""); return; }
    let current = true;
    setOpening(true); setOpenError(""); setLocalFileId("");
    // Each drawing is shown as soon as it is open: the checked drawing does not wait for the reference to download
    // (2026-12-04: both were held until the slower of the two had arrived).
    const loads = wanted.map(row => {
      const promise = load(row);
      promise.then(pdf => { if (current) setPdfs(previous => previous[row.id] === pdf ? previous : { ...previous, [row.id]: pdf }); }, () => {});
      return promise;
    });
    Promise.allSettled(loads).then(results => {
      if (!current) return;
      const failedIndex = results.findIndex(result => result.status === "rejected");
      if (failedIndex === -1) return;
      const failure = (results[failedIndex] as PromiseRejectedResult).reason;
      const row = wanted[failedIndex];
      const what = `「${row.name}」沒有打開`;
      setOpenError(nameCircuitFailure(row.name, what, sayCircuitFailure(what, failure, { again: "按下面的「重試」" })));
      if ((failure as { localFile?: boolean })?.localFile) setLocalFileId(row.id);
    }).finally(() => { if (current) setOpening(false); });
    return () => { current = false; };
  }, [open, active, compare, load, openRetry]);

  // The comparison can start only after the content of these two immutable versions has been matched. While one of the
  // two is still opening the pair is not matched yet either (the other may already be on screen), which is not "unmatched".
  const aligning = Boolean(pairKey && !ready && ((activeProxy && compareProxy) || opening));
  useEffect(() => {
    if (!open || !pairKey || !active || !compare || !activeProxy || !compareProxy) return;
    const controller = new AbortController(), { signal } = controller;
    // The same file on both sides (the official version and an own version uploaded from one PDF): read once, and every
    // sheet is its own counterpart. Words alone leave its sparse sheets unmatched (pairIdenticalCircuitPdfSheets).
    const digest = contentDigests.get(activeProxy), sheets = { base: 0, work: 0 };
    setAlignment({ done: 0, total: 0, error: "" });
    const onPage = (side: "base" | "work") => (done: number) => { if (signal.aborted) return; sheets[side] = done; setAlignment({ done: sheets.base + sheets.work, total: activeProxy.numPages + (sameFile ? 0 : compareProxy.numPages), error: "" }); };
    const sameFile = Boolean(digest) && digest === contentDigests.get(compareProxy) && activeProxy.numPages === compareProxy.numPages;
    const read = sameFile ? identitiesOf(active, activeProxy, signal, onPage("work")).then(sheets => [sheets, sheets] as const)
      : Promise.all([identitiesOf(compare, compareProxy, signal, onPage("base")), identitiesOf(active, activeProxy, signal, onPage("work"))]);
    void read.then(async ([baseText, workText]) => {
        // Decode one document at a time so the native pixel buffers of both books do not compete for memory.
        const {raw: base, images: baseImages} = await sheetArtwork(compareProxy, baseText, signal);
        const {raw: work, images: workImages} = await sheetArtwork(activeProxy, workText, signal);
        signal.throwIfAborted();
        const byWork = matchCache.get(base) ?? new WeakMap<CircuitPdfSheetIdentity[], CircuitPdfSheetMatch[]>();
        const matches = byWork.get(work) ?? (sameFile ? pairIdenticalCircuitPdfSheets(work) : matchCircuitPdfSheets(base, work));
        if (!matches.some(match => match.readFailure)) {
          byWork.set(work, matches);
          matchCache.set(base, byWork);
        }
        setComputed({ key: pairKey, base: compareProxy, work: activeProxy, data: { baseline: applyCircuitPdfContentsTitles(base), baseRaw: base, workRaw: work, baseImages, workImages, matches } });
      }).catch(failure => {
        if (signal.aborted) return;
        setComputed({ key: pairKey, base: compareProxy, work: activeProxy, data: null });
        setAlignment({ done: 0, total: 0, error: sayCircuitFailure("兩份圖的頁面沒有配對成功", failure, { kept: "圖面和已存的結果都還在。", again: "按「重新配對」" }) });
      });
    return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- ids and PDF proxies identify immutable documents
  }, [open, pairKey, activeProxy, compareProxy, alignRetry]);

  // The first time a version is shown, it opens where this person stopped (yesterday's page on today's PDF).
  useEffect(() => {
    if (!active || placed.current) return;
    placed.current = active.id;
    const position = latestPosition(registry, userId, seriesId);
    const source = position ? { ...registry, positions: { ...registry.positions, [userId]: position } } : registry;
    setPage(circuitPdfResumePage(source, userId, active.id, active.pages));
  }, [active, registry, userId, seriesId]);

  // Where this person is reading is remembered shortly after they stop turning pages. Only a page or version change restarts
  // the wait; saves of the list itself do not, or a busy list would keep the position from ever being recorded.
  const activeKey = active?.id || "";
  useEffect(() => {
    if (!open || !activeKey || placed.current !== activeKey) return;
    const timer = setTimeout(() => {
      const position = { documentId: activeKey, page, at: now() };
      writeLocalPosition(userId, seriesId, position);
      if (registryRef.current.positions[userId]?.page === page && registryRef.current.positions[userId]?.documentId === activeKey) return;
      void queue({ positions: { [userId]: position } }).catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
  }, [open, activeKey, page, userId, seriesId, queue]);

  const goTo = useCallback((next: number) => {
    if (!active) return;
    const target = Math.min(active.pages, Math.max(1, Math.round(next) || 1));
    pageRef.current = target; setPage(target);
  }, [active]);

  const select = useCallback((id: string) => {
    const row = documents.find(item => item.id === id);
    if (!row || row.id === activeId) return;
    placed.current = row.id;
    // Switching versions keeps the page on screen, so the same sheet of another date can be compared directly.
    setPage(current => Math.min(row.pages, current));
    setActiveId(row.id);
    if (compareId === row.id) setCompareId("");
  }, [documents, activeId, compareId]);

  const swapComparison = useCallback(() => {
    if (!active || !compare) return;
    placed.current = compare.id;
    setActiveId(compare.id);
    setCompareId(active.id);
    const next = comparePage || Math.min(compare.pages, Math.max(1, page + compareOffset));
    pageRef.current = next; setPage(next);
  }, [active, compare, page, comparePage, compareOffset]);

  const changePagePin = useCallback((offset: number | null) => {
    const from = pageRef.current;
    if (!pairKey || (offset !== null && (!Number.isInteger(offset) || from + offset < 1 || from + offset > (compare?.pages ?? 0)))) return;
    const old = pins.find(pin => pin.from === from);
    const next = offset === null ? pins.filter(pin => pin.from !== from) : setCircuitAlignPin(pins, from, offset);
    savePins(pairKey, next);
    // Reconcile just the affected reciprocal entries when earlier edits exist in both directions.
    // Swapping versions itself never rewrites a pin or chooses between two contradictory claims.
    if (!oppositePins.length) return;
    const affected = new Set([...(old ? [from + old.offset] : []), ...(offset !== null ? [from + offset] : [])]);
    const retained = oppositePins.filter(pin => !affected.has(pin.from) && pin.from + pin.offset !== from);
    const mirrored = reversedPagePins(next).pins.filter(pin => affected.has(pin.from));
    savePins(reverseKey, [...retained, ...mirrored].sort((a, b) => a.from - b.from));
  }, [pairKey, reverseKey, compare?.pages, pins, oppositePins, savePins]);
  const setCompareOffset = useCallback((offset: number) => changePagePin(offset), [changePagePin]);
  const comparePageFor = useCallback((target: number) => resolveFor(target)?.page || 0, [resolveFor]);

  const show = useCallback((documentId: string, target: number) => {
    const row = documents.find(item => item.id === documentId);
    if (!row) return false;
    placed.current = row.id; setActiveId(row.id);
    const next = Math.min(row.pages, Math.max(1, Math.round(target) || 1));
    pageRef.current = next; setPage(next);
    if (compareId === row.id) setCompareId("");
    return true;
  }, [documents, compareId]);

  const register = useCallback(async (file: File, kind?: CircuitPdfKind) => {
    if (!canEdit) throw new Error("這個帳號在這裡只能看，不能上傳 PDF。需要上傳的話，請管理者幫你開編輯權限。");
    if (!/\.pdf$/i.test(file.name) && !/pdf/i.test(file.type)) throw new Error(`「${file.name}」不是 PDF 檔，所以沒有上傳。這裡只收 .pdf，請重新選一次。`);
    if (!(await isPdfFile(file))) throw new Error(`「${file.name}」沒有上傳：副檔名是 .pdf，但裡面不是 PDF 的內容，可能是別種檔案改了檔名，或檔案壞了。請重新輸出一次 PDF 再上傳。`);
    const bytes = await file.arrayBuffer();
    const localOnly = file.size > CIRCUIT_PDF_MAX_BYTES;
    const sha256 = localOnly ? await localPdfDigest(bytes) : undefined;
    const pdf = await openWithDigest(bytes);
    const pages = pdf.numPages;
    if (pages > CIRCUIT_PDF_MAX_PAGES) { void pdf.destroy(); throw new Error(`「${file.name}」有 ${pages} 頁，這裡一份最多收 ${CIRCUIT_PDF_MAX_PAGES} 頁，所以沒有上傳。請拆成幾份再傳。`); }
    const id = crypto.randomUUID(), at = now();
    const path = localOnly ? "" : await uploadCircuitPdf(seriesId, id, file);
    if (localOnly) localFiles.set(id, file); else remember(path, bytes);
    opened.current.set(id, Promise.resolve(pdf)); setPdfs(previous => ({ ...previous, [id]: pdf }));
    const row: CircuitPdfDocument = { id, name: file.name.slice(0, CIRCUIT_PDF_NAME_LIMIT) || "schematic.pdf", date: circuitPdfDateFromFile(file), label: "", path, localOnly,
      size: file.size, pages, uploadedAt: at, uploadedBy: userId, uploadedByName: userName, updatedAt: at, ...(sha256 ? { sha256 } : {}), ...(kind ? { kind } : {}) };
    await queue({ documents: [row] }, true);
    return { row, localOnly };
  }, [canEdit, seriesId, userId, userName, queue]);

  const upload = useCallback(async (file: File, options: { kind?: CircuitPdfKind } = {}) => {
    const captured = scopeRef.current;
    // The new day's PDF continues at the page being read now, or where this person last stopped when nothing is open.
    const reading = onScreen.current.documentId ? onScreen.current.page : latestPosition(registryRef.current, userId, seriesId)?.page || 1;
    setUploading(file.name); setError("");
    try {
      const { row, localOnly } = await register(file, options.kind);
      if (scopeRef.current !== captured) return;
      placed.current = row.id; setActiveId(row.id); setOpenError(""); setLocalFileId("");
      const next = Math.min(row.pages, Math.max(1, reading));
      pageRef.current = next; setPage(next);
      if (localOnly) setError(`「${file.name}」超過 50 MB，系統存不下這個檔，所以只在這台電腦開啟。截圖和進度照常會存；同事要看得自己有這個檔，你下次打開時也要再選一次這個檔。`);
    } catch (failure) {
      const what = `「${file.name}」沒有傳上去`;
      if (scopeRef.current === captured) setError(nameCircuitFailure(file.name, what, sayCircuitFailure(what, failure, { again: "再上傳一次" })));
      throw failure;
    } finally { if (scopeRef.current === captured) setUploading(""); }
  }, [register, userId, seriesId]);

  const openLocal = useCallback(async (file: File) => {
    const target = [active, compare].find(row => row?.id === localFileId && row.localOnly);
    if (!target) return;
    const captured = scopeRef.current;
    if (!(await isPdfFile(file))) throw new Error(`「${file.name}」裡面不是 PDF 的內容。請選當初上傳的那個 PDF 檔。`);
    if (file.size !== target.size) throw new Error(`你選的檔案大小和「${target.name}」不一樣，不是同一個檔。請選當初上傳的那一個。`);
    if (scopeRef.current !== captured) return;
    const bytes = await file.arrayBuffer();
    if (target.sha256 && await localPdfDigest(bytes) !== target.sha256) throw new Error(`你選的 PDF 內容和「${target.name}」不一樣，不是當初上傳的那個檔。請選原來的檔；圖如果已經改過，請把它當成新的版本另外上傳。`);
    if (scopeRef.current !== captured) return;
    const pdf = await openWithDigest(bytes);
    if (pdf.numPages !== target.pages || scopeRef.current !== captured) {
      void pdf.destroy();
      if (scopeRef.current === captured) throw new Error(`你選的檔案頁數和「${target.name}」不一樣，不是同一個檔。請選當初上傳的那一個。`);
      return;
    }
    localFiles.set(target.id, file); opened.current.set(target.id, Promise.resolve(pdf));
    setPdfs(previous => ({ ...previous, [target.id]: pdf }));
    // Recheck both selected sources so a second local PDF can request its own file.
    setOpenRetry(value => value + 1);
  }, [active, compare, localFileId]);

  const setChecked = useCallback((target: number, checked: boolean) => {
    if (!active || !canEdit) return;
    void queue({ pages: { [String(target)]: { checked, at: now(), by: userId, byName: userName, documentId: active.id } } }).catch(() => {});
  }, [active, canEdit, queue, userId, userName]);

  const updateDocument = useCallback((id: string, patch: { date?: string; label?: string; kind?: CircuitPdfKind }) => {
    const row = registryRef.current.documents.find(item => item.id === id);
    if (!row || !canEdit) return;
    const date = patch.date !== undefined && DATE.test(patch.date) ? patch.date : row.date;
    const label = patch.label !== undefined ? patch.label.slice(0, CIRCUIT_PDF_LABEL_LIMIT) : row.label;
    const kind = patch.kind === "official" || patch.kind === "own" ? patch.kind : row.kind;
    if (date === row.date && label === row.label && kind === row.kind) return;
    void queue({ documents: [{ ...row, date, label, ...(kind ? { kind } : {}), updatedAt: now() }] }).catch(() => {});
  }, [canEdit, queue]);

  const setOfficial = useCallback(async (id: string) => {
    if (!canEdit) throw new Error("這個帳號在這裡只能看，不能換官方版本。需要的話，請管理者幫你開編輯權限。");
    const row = registryRef.current.documents.find(item => item.id === id && !item.removedAt);
    if (!row) throw new Error("這份 PDF 已經不在清單裡了，可能剛被別人刪掉。請把這個清單關掉再打開，看最新的內容。");
    if (row.localOnly || !row.path) throw new Error("這份 PDF 超過 50 MB，系統裡沒有存檔，所以不能當官方版本。它還是可以拿來比對。");
    const captured = scopeRef.current;
    const selection = await saveCircuitPdfOfficial(seriesId, id);
    if (scopeRef.current === captured) { setOfficialSelection(selection); setError(""); }
  }, [canEdit, seriesId]);

  const removeDocument = useCallback(async (id: string) => {
    const row = registryRef.current.documents.find(item => item.id === id);
    if (!row || !canEdit) return;
    if (officialRef.current?.id === id) throw new Error("這份是官方版本，不能直接刪。先把另一份 PDF 設為官方版本，再回來刪這一份。");
    const at = now();
    await queue({ documents: [{ ...row, removedAt: at, updatedAt: at }] }, true);
    if (activeId === id) { placed.current = ""; setActiveId(""); }
    if (compareId === id) setCompareId("");
    void opened.current.get(id)?.then(pdf => pdf.destroy()).catch(() => {});
    opened.current.delete(id); localFiles.delete(id);
  }, [canEdit, queue, activeId, compareId]);

  const restoreDocument = useCallback(async (id: string) => {
    const row = registryRef.current.documents.find(item => item.id === id && item.removedAt);
    if (!row || !canEdit) return;
    const restored = { ...row, updatedAt: now() }; delete restored.removedAt;
    await queue({ documents: [restored] }, true);
  }, [canEdit, queue]);

  return {
    registry, documents, loading, saving, error, uploading, active, compare,
    official, officialPdf: official ? pdfs[official.id] || null : null, officialPage,
    activePdf: active ? pdfs[active.id] || null : null, comparePdf: compare ? pdfs[compare.id] || null : null,
    opening, openError, needsLocalFile: Boolean(localFileId), page, comparePage, compareOffset,
    localIdentityWarning: [active, compare].some(row => row?.localOnly && !row.sha256)
      ? "這份 PDF 是早期只留在電腦上的版本，系統認不出你選的是不是同一個檔，所以只能看圖和以前的紀錄，不能重新比對。要比對的話，請把原檔當成新的版本再上傳一次。" : undefined,
    comparePageFor, matchFor, matchSubset, loadSheetClues, alignment: { source: resolved?.source === "same" ? "auto" : resolved?.source ?? "unmatched", offset: resolved?.offset ?? null, ...(aligning && alignment.total ? { progress: { done: alignment.done, total: alignment.total } } : {}), ...(ready && !aligned && alignment.error ? { error: alignment.error, retry: retryAlignment } : {}), aligning, conflict: resolved?.conflict, match: matchFor(page) }, alignmentKey,
    setComparePage: target => { if (Number.isInteger(target)) setCompareOffset(target - pageRef.current); },
    clearComparePin: () => changePagePin(null),
    upload, openLocal, show, select, setCompare: id => { if (id === activeId) return; setCompareId(id); }, setCompareOffset, swapComparison,
    setOfficial, compareOfficial: () => { setCompareId(official?.id || ""); },
    goTo, setChecked, updateDocument, removeDocument, restoreDocument, reload, clearError: () => setError(""),
  };
}

async function localPdfDigest(bytes: ArrayBuffer) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

/** This person's reading position: the newer of what is shared and what this browser remembers (a save may not have gone out). */
function latestPosition(registry: CircuitPdfRegistry, userId: string, seriesId: string) {
  const shared = registry.positions[userId], local = readLocalPosition(userId, seriesId);
  if (!shared || !local) return shared || local;
  return Date.parse(local.at) > Date.parse(shared.at) ? local : shared;
}
function readLocalPosition(userId: string, seriesId: string) {
  try {
    const value = JSON.parse(window.localStorage.getItem(positionKey(userId, seriesId)) || "null");
    return value && typeof value.page === "number" && typeof value.documentId === "string" && typeof value.at === "string" ? value as { documentId: string; page: number; at: string } : null;
  } catch { return null; }
}
function writeLocalPosition(userId: string, seriesId: string, position: { documentId: string; page: number; at: string }) {
  try { window.localStorage.setItem(positionKey(userId, seriesId), JSON.stringify(position)); } catch { /* the shared position still records it */ }
}
