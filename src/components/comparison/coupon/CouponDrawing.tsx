import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Crosshair, Maximize2, Minus, Plus } from "lucide-react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { Circuit } from "./couponModel";

type Point = { x: number; y: number };
const middle = { x: .5, y: .5 };
const limit = (n: number, max: number) => Math.max(0, Math.min(max, n));
export default function CouponDrawing({ pdf, row }: { pdf: PDFDocumentProxy; row: Circuit }) {
  const { spot } = row;
  const focus = spot ? { x: spot.x + spot.width/2, y: spot.y + spot.height/2 } : middle;
  const [page, setPage] = useState(spot?.page ?? 1);
  // 0 follows the available width so both endpoints stay legible on shorter screens.
  const [zoom, setZoom] = useState(spot ? 0 : 1);
  const effective = useRef(1);
  const [center, setCenter] = useState(focus);
  const [error, setError] = useState("");
  const [size, setSize] = useState({ w: 0, h: 0 });
  const host = useRef<HTMLDivElement>(null);
  const drag = useRef<Point>();
  const sheet = useRef({ w: 1, h: 1, center: middle });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setSize({w: Math.floor(entry.contentRect.width), h: Math.floor(entry.contentRect.height)});
    });
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const el = host.current;
    const {w, h} = size;
    if (!el || !w || !h) return;
    let task: RenderTask | undefined;
    let active = true;
    setError("");
    async function paint(view: HTMLDivElement) {
      const p = await pdf.getPage(page);
      if (!active) return;
      const base = p.getViewport({scale: 1});
      const fit = Math.min(w/base.width, h/base.height);
      const scale = zoom ? fit*zoom : Math.min(w/base.width*6, fit*20);
      effective.current = scale/fit;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const width = base.width*scale, height = base.height*scale;
      const origin = (n: number, full: number, tile: number) => full < tile ? (full-tile)/2 : limit(n*full - tile/2, full-tile);
      const x = origin(center.x, width, w), y = origin(center.y, height, h);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
      const ctx = canvas.getContext("2d")!;
      // Rasterize only the visible tile, even when reading tiny net labels at high zoom.
      task = p.render({canvasContext: ctx, canvas, viewport: p.getViewport({scale: scale*ratio}),
        transform: [1,0,0,1,-x*ratio,-y*ratio]});
      await task.promise;
      if (!active) return;
      sheet.current = {w: width, h: height, center: {x: (x+w/2)/width, y: (y+h/2)/height}};
      const tile = document.createElement("div");
      tile.append(canvas);
      if (spot && page === spot.page) {
        const mark = document.createElement("span");
        Object.assign(mark.style, { left: spot.x*width-x-5+"px", top: spot.y*height-y-5+"px",
          width: spot.width*width+10+"px", height: spot.height*height+10+"px" });
        tile.append(mark);
      }
      view.replaceChildren(tile);
    }
    paint(el).catch(() => { if (active) { el.replaceChildren(); setError("無法顯示這一頁，請切換頁碼。"); } });
    return () => { active = false; task?.cancel(); };
  }, [pdf, page, spot, zoom, size, center]);

  function navigate(n: number) {
    setPage(n); setCenter(middle); setZoom(1);
  }
  function recenter() {
    if (spot) { setPage(spot.page); setCenter(focus); setZoom(0); }
  }
  return <div className="cp-pdf">
    <div className="cp-tools">
      <button aria-label="上一頁" title="翻到上一頁" disabled={page <= 1} onClick={() => navigate(page-1)}><ChevronLeft /></button>
      <strong>第 {page} / {pdf.numPages} 頁</strong>
      <button aria-label="下一頁" title="翻到下一頁" disabled={page >= pdf.numPages} onClick={() => navigate(page+1)}><ChevronRight /></button>
      <button aria-label="縮小" title="把圖縮小一級" disabled={zoom === 1} onClick={() => setZoom(Math.max(1,(zoom || effective.current)/1.5))}><Minus /></button>
      <button aria-label="放大" title="把圖放大一級" disabled={zoom >= 48} onClick={() => setZoom(Math.min(48,(zoom || effective.current)*1.5))}><Plus /></button>
      <button title="縮到看得到這一頁全部" aria-label="顯示整頁" onClick={() => navigate(page)}><Maximize2 /></button>
      <button disabled={!spot} title={!spot ? "這組訊號在 PDF 上找不到位置" : "回到這組訊號在 PDF 上的位置"} onClick={recenter}><Crosshair />定位</button>
    </div>
    <div ref={host} className="cp-tile" data-alert={!!row.issues.length} role="img" aria-label={"PDF 第 " + page + " 頁，" + row.refs.join("、") + "，可拖動畫面"}
      onPointerDown={e => {
        if (e.button !== 0 || !e.isPrimary || zoom === 1) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerMove={e => {
        if (!drag.current || !e.isPrimary) return;
        const tile = e.currentTarget.firstElementChild as HTMLElement;
        if (tile) tile.style.transform = "translate(" + (e.clientX-drag.current.x) + "px," + (e.clientY-drag.current.y) + "px)";
      }}
      onLostPointerCapture={e => {
        if (!drag.current) return;
        const { w, h, center: c } = sheet.current;
        setCenter({x:c.x+(drag.current.x-e.clientX)/w, y:c.y+(drag.current.y-e.clientY)/h});
        drag.current = undefined;
      }} />
    {error && <p role="alert" className="cp-danger">{error}</p>}
  </div>;
}
