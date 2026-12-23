import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight, Crosshair, List } from "lucide-react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { Artifact, TrackRow } from "./types";
import { describePdfAnnotation, pdfProblem, type PdfLocation } from "./reviewTools";

type Destination = { page: number; centre: [number, number] | null; rect?: [number, number]; xyz?: { left: number; top: number; scale: number } };

/** Render locally, including the original engine's annotation appearances, without a PDF browser plug-in. */
export function ComparisonPdfViewer({ artifact, row, location, zoom, height, width, label, externalUrl }: {
  artifact: Artifact; row: TrackRow; location?: PdfLocation; zoom: number; height: number; width: number; label: string; externalUrl: string;
}) {
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState(0);
  const [pageInput, setPageInput] = useState("");
  const hasLocated = useRef(false);
  const [message, setMessage] = useState("載入線路圖…");
  const [error, setError] = useState("");
  const [locationNote, setLocationNote] = useState("");
  const [rendered, setRendered] = useState(false);
  const [links, setLinks] = useState<Array<{ dest: string | unknown[]; rect: number[] }>>([]);
  const scroll = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderTask = useRef<RenderTask | null>(null);
  const targetCentre = useRef<[number, number] | null>(null);
  const destination = useRef<Destination | null>(null);
  const targetView = useRef<Destination | null>(null);
  const navigation = useRef(0);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [targetRevision, setTargetRevision] = useState(0);

  useEffect(() => {
    let active = true;
    let destroy: (() => Promise<void>) | undefined;
    hasLocated.current = false;
    destination.current = null; targetCentre.current = null;
    setDocument(null); setPageNumber(0); setPageInput(""); setLocationNote(""); setError(""); setMessage("載入線路圖…"); setRendered(false);
    void (async () => {
      const { loadComparisonPdfReader } = await import("./pdfResources");
      const openPdf = await loadComparisonPdfReader();
      if (!active) return;
      const task = openPdf(artifact.bytes);
      destroy = () => task.destroy();
      const pdf = await task.promise;
      if (active) setDocument(pdf);
    })().catch(reason => { if (active) { setError(pdfProblem(reason, "open")); setMessage(""); } });
    return () => { active = false; navigation.current += 1; renderTask.current?.cancel(); void destroy?.().catch(() => {}); };
  }, [artifact]);

  const annotation = describePdfAnnotation(location, row.nets);
  useEffect(() => {
    if (!document) return;
    const request = ++navigation.current;
    const missing = () => setLocationNote(annotation + (hasLocated.current ? " 保留上次顯示的圖面。" : " 這一側尚未定位到任何頁面。"));
    destination.current = null;
    setLocationNote("");
    void (async () => {
      // The archive stores physical pages per side, including the inserted index pages.
      // An explicit null means the part was not found on this side; keep the user's current page.
      const physical = location?.page && location.page <= document.numPages ? { page: location.page, centre: location.centre } : null;
      let known: Destination | null = physical;
      if (location?.page !== null && row.dest && !(zoom && physical?.centre)) {
        known = await resolveDestination(document, row.dest).catch(() => null) ?? physical;
      }
      if (request !== navigation.current) return;
      if (!known) {
        missing();
        return;
      }
      hasLocated.current = true;
      destination.current = known;
      targetView.current = known;
      targetCentre.current = known.centre;
      setPageNumber(known.page); setPageInput(String(known.page)); setTargetRevision(value => value + 1);
      setLocationNote(annotation);
    })().catch(() => { if (request === navigation.current) missing(); });
    return () => { navigation.current += 1; };
  }, [document, row.key, row.dest, location, zoom, annotation]);

  useEffect(() => {
    if (!document || !pageNumber || pageNumber > document.numPages || !canvas.current || !scroll.current || width <= 0) return;
    let active = true;
    const previous = renderTask.current;
    previous?.cancel();
    setError(""); setRendered(false); setLinks([]); setMessage("繪製線路圖…");
    void (async () => {
      // A cancelled render still owns the canvas until its promise settles.
      await previous?.promise.catch(() => {});
      if (!active) return;
      const page = await document.getPage(pageNumber);
      const base = page.getViewport({ scale: 1 });
      const target = targetView.current;
      const fitWidth = Math.max(.1, (width - 16) / base.width);
      const scale = target?.rect ? Math.min((width - 16) / target.rect[0], (scroll.current?.clientHeight || height || 360) / target.rect[1])
        : target?.xyz ? target.xyz.scale || fitWidth : zoom && targetCentre.current ? zoom / 100 * 4 / 3 : fitWidth;
      const viewport = page.getViewport({ scale });
      const density = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(16000000 / (viewport.width * viewport.height)));
      if (!active || !canvas.current || !scroll.current) return;
      const surface = canvas.current;
      surface.width = Math.max(1, Math.floor(viewport.width * density));
      surface.height = Math.max(1, Math.floor(viewport.height * density));
      surface.style.width = `${viewport.width}px`; surface.style.height = `${viewport.height}px`;
      const task = page.render({ canvas: surface, viewport, transform: density === 1 ? undefined : [density, 0, 0, density, 0, 0] });
      renderTask.current = task;
      await task.promise;
      if (!active) return;
      const annotations = await page.getAnnotations({ intent: "display" });
      if (!active) return;
      setLinks(annotations.filter(item => item.subtype === "Link" && (typeof item.dest === "string" || Array.isArray(item.dest))).map(item => ({ dest: item.dest, rect: viewport.convertToViewportRectangle(item.rect) })));
      const centre = targetCentre.current;
      scroll.current.scrollLeft = target?.xyz ? target.xyz.left * scale : centre ? Math.max(0, centre[0] * scale - scroll.current.clientWidth / 2) : 0;
      scroll.current.scrollTop = target?.xyz ? target.xyz.top * scale : centre ? Math.max(0, centre[1] * scale - scroll.current.clientHeight / 2) : 0;
      setRendered(true); setMessage("");
    })().catch(reason => { if (active && !(reason instanceof Error && reason.name === "RenderingCancelledException")) { setMessage(""); setError(pdfProblem(reason, "page")); } });
    return () => { active = false; renderTask.current?.cancel(); };
  }, [document, pageNumber, targetRevision, zoom, width, height]);

  const manualPage = (page: number) => {
    if (!document || !Number.isInteger(page)) { setPageInput(String(pageNumber)); return; }
    const next = Math.min(document.numPages, Math.max(1, page));
    navigation.current += 1;
    targetCentre.current = null;
    targetView.current = null;
    setPageNumber(next); setPageInput(String(next)); setTargetRevision(value => value + 1);
  };
  const recenter = () => {
    if (!destination.current) return;
    navigation.current += 1;
    targetView.current = destination.current;
    const { page, centre } = destination.current;
    targetCentre.current = centre;
    setPageNumber(page); setPageInput(String(page)); setTargetRevision(value => value + 1);
  };
  const follow = async (destination: string | unknown[]) => {
    if (!document) return;
    const request = ++navigation.current;
    try {
      const target = await resolveDestination(document, destination);
      if (request !== navigation.current || !target) return;
      targetView.current = target;
      targetCentre.current = target.centre;
      setPageNumber(target.page); setPageInput(String(target.page)); setTargetRevision(value => value + 1);
    } catch { if (request === navigation.current) setLocationNote("此連結無法定位，可用頁碼查看"); }
  };
  if (!pageNumber) return <p className="comparison-pdf-message" role="status">{error || locationNote || "正在定位這個版本的線路圖…"}</p>;
  return <div className="comparison-pdf-viewer">
    <div className="comparison-pdf-controls">
      <button title="這份線路圖翻到上一頁" disabled={!document || pageNumber <= 1} onClick={() => manualPage(pageNumber - 1)} aria-label={`${label} 上一頁`}><ChevronLeft /></button>
      <label><input aria-label={`${label} PDF 頁碼`} title="輸入頁碼後按 Enter 跳到那一頁" inputMode="numeric" disabled={!document} value={pageInput} onChange={event => setPageInput(event.target.value)} onBlur={() => { if (pageInput !== String(pageNumber)) manualPage(pageInput.trim() ? Number(pageInput) : NaN); }} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} /><span>／{document?.numPages ?? "—"}</span></label>
      <button title="這份線路圖翻到下一頁" disabled={!document || pageNumber >= document.numPages} onClick={() => manualPage(pageNumber + 1)} aria-label={`${label} 下一頁`}><ChevronRight /></button>
      <button title="回到第 1 頁的標註索引" disabled={!document} onClick={() => manualPage(1)}><List />索引</button>
      <button title="回到本筆差異的位置" aria-label={`${label} 回到定位`} disabled={!destination.current} onClick={recenter}><Crosshair />定位</button>
    </div>
    <div className="comparison-pdf-stage" style={{ "--comparison-pdf-height": height ? `${height}px` : undefined } as CSSProperties}>
    <div ref={scroll} className="comparison-pdf-scroll" tabIndex={0} role="region" aria-label={`${label} 線路圖，可捲動`} aria-busy={Boolean(message)}
      onPointerDown={event => {
        if (event.pointerType !== "mouse" || event.button !== 0 || event.target !== canvas.current) return;
        const surface = event.currentTarget;
        pan.current = { x: event.clientX, y: event.clientY, left: surface.scrollLeft, top: surface.scrollTop };
        surface.setPointerCapture(event.pointerId);
        surface.classList.add("is-panning");
      }}
      onPointerMove={event => {
        if (!pan.current) return;
        event.currentTarget.scrollLeft = pan.current.left + pan.current.x - event.clientX;
        event.currentTarget.scrollTop = pan.current.top + pan.current.y - event.clientY;
      }}
      onLostPointerCapture={event => { pan.current = null; event.currentTarget.classList.remove("is-panning"); }}>
      <div className="comparison-pdf-page"><canvas ref={canvas} role="img" aria-label={`${label} PDF 第 ${pageNumber} 頁${rendered ? "（已顯示）" : "（載入中）"}`} />
        {links.map((link, index) => <button key={index} className="comparison-pdf-link" title="跳到這個連結指向的頁面" aria-label={`${label} PDF 內部連結 ${index + 1}`} style={{ left: Math.min(link.rect[0], link.rect[2]), top: Math.min(link.rect[1], link.rect[3]), width: Math.abs(link.rect[2] - link.rect[0]), height: Math.abs(link.rect[3] - link.rect[1]) }} onClick={() => void follow(link.dest)} />)}
      </div>
    </div>
    {error ? <p role="alert" className="comparison-pdf-overlay">{error} <a href={externalUrl} target="_blank" rel="noopener noreferrer" title="這裡畫不出來時，改在瀏覽器新分頁直接開這份 PDF">另開 PDF</a></p> : message && <p role="status" className="comparison-pdf-overlay">{message}</p>}
    </div>
    <p className="comparison-pdf-caption" role="status">{locationNote || "拖曳圖面可移動位置"}</p>
  </div>;
}

async function resolveDestination(document: PDFDocumentProxy, destination: string | unknown[]): Promise<Destination | null> {
  const dest = typeof destination === "string" ? await document.getDestination(destination) : destination;
  if (!dest?.length || dest[0] == null) return null;
  const page = typeof dest[0] === "number" ? dest[0] + 1 : await document.getPageIndex(dest[0] as { num: number; gen: number }) + 1;
  if (!Number.isInteger(page) || page < 1 || page > document.numPages) return null;
  const mode = (dest[1] as { name?: string })?.name;
  if (mode === "FitR" && dest.slice(2, 6).length === 4 && dest.slice(2, 6).every(Number.isFinite)) {
    const physical = await document.getPage(page);
    const [left, top, right, bottom] = physical.getViewport({ scale: 1 }).convertToViewportRectangle(dest.slice(2, 6) as number[]);
    const rect: [number, number] = [Math.abs(right - left), Math.abs(bottom - top)];
    if (rect.every(size => size > 0)) return { page, centre: [(left + right) / 2, (top + bottom) / 2], rect };
  }
  if (mode === "XYZ") {
    const physical = await document.getPage(page);
    const [left, top] = physical.getViewport({ scale: 1 }).convertToViewportPoint(Number(dest[2] ?? physical.view[0]), Number(dest[3] ?? physical.view[3]));
    return { page, centre: null, xyz: { left, top, scale: Number(dest[4]) > 0 ? Number(dest[4]) * 4 / 3 : 0 } };
  }
  return { page, centre: null };
}
