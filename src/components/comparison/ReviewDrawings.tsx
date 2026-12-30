import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { ChevronLeft, ChevronRight, Minus, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { drawingSpots, linkedPage, locate, readDrawings, sides, type Box, type Side, type ViewerData, type ViewerRow } from "./reviewViewer";
import type { ComparisonResult } from "./types";

type Camera = { z: number; x: number; y: number };
type Move = { side: Side; dx: number; dy: number; factor: number; px: number; py: number };
type Request = { page: number; fit: boolean; warning?: string };
type Props = {
  result: ComparisonResult; levels: ComparisonResult["rows"]; current: string; zoom: number; sync: boolean; follow: boolean; home: number; fit: number;
  mobile: Side; pick: (key: string) => void; fallback: ReactNode;
};
type Opened = { data: ViewerData; docs: Record<Side, PDFDocumentProxy> };
const tone = (sev: string) => sev === "ERROR" ? "danger" : sev === "WARN" ? "warning" : "info";

export function ReviewDrawings(props: Props) {
  const [opened, setOpened] = useState<Opened>();
  const [error, setError] = useState("");
  const { result } = props;
  const fail = useCallback((error: unknown) => setError(error instanceof Error ? error.message : "圖面開啟失敗"), []);
  useEffect(() => {
    let stopped = false;
    const destroy: (() => void)[] = [];
    setError(""); setOpened(undefined);
    void (async () => {
      const { data, pdf } = await readDrawings(result);
      const open = await (await import("./pdfResources")).loadComparisonPdfReader();
      if (stopped) return;
      const [a, b] = await Promise.all(sides.map(side => {
        const task = open(pdf[side]);
        destroy.push(() => void task.destroy());
        return task.promise;
      }));
      if (!stopped) setOpened({ data, docs: { a, b } });
    })().catch(e => { if (!stopped) fail(e); });
    return () => { stopped = true; destroy.forEach(close => close()); };
  }, [result, fail]);
  if (error) return <div className="rv-fallback"><span>{error}，改用原檢視器。重新比對可使用雙圖。</span>{props.fallback}</div>;
  return opened ? <DrawingPair {...props} {...opened} fail={fail} /> : <p role="status">正在核對兩版線路圖…</p>;
}

function DrawingPair({ docs, data, levels: visible, current, home, fit, zoom, pick, mobile, sync, follow, fail }: Props & Opened & { fail: (e: unknown) => void }) {
  const rows = useMemo(() => {
    const levels = new Map(visible.map(row => [row.key, row.severity]));
    return data.rows.filter(r => levels.has(r.k)).map(r => ({ ...r, sev: levels.get(r.k)! }));
  }, [data, visible]);
  const selected = rows.find(r => r.k === current);
  const [requests, setRequests] = useState<Record<Side, Request>>({ a: { page: 1, fit: true }, b: { page: 1, fit: true } });
  const [note, setNote] = useState<{ side: Side; rows: ViewerRow[] }>();
  const movers = useRef<Partial<Record<Side, (move: Move) => void>>>({});
  const move = useCallback((m: Move) => {
    setNote(undefined);
    for (const side of sides) if (side === m.side || sync) movers.current[side]?.(m);
  }, [sync]);
  useEffect(() => {
    setNote(undefined);
    setRequests(prev => {
      const next = { ...prev };
      for (const side of sides) {
        const at = locate(selected?.[side], data.sides[side]);
        next[side] = at.p ? { page: at.p, fit: false } : prev[side];
      }
      return next;
    });
  }, [current, data, home, zoom, selected]);
  useEffect(() => {
    if (!fit) return;
    setNote(undefined);
    setRequests(prev => ({ a: { page: prev.a.page, fit: true }, b: { page: prev.b.page, fit: true } }));
  }, [fit]);
  const turn = (side: Side, page: number) => {
    const other = side === "a" ? "b" : "a";
    const linked = linkedPage(data.sides[side], data.sides[other], page);
    setNote(undefined);
    setRequests(prev => ({ ...prev, [side]: { page, fit: true },
      [other]: !follow ? prev[other] : linked && linked <= docs[other].numPages ? { page: linked, fit: true }
        : { ...prev[other], warning: "沒有唯一相同的圖頁號，這張沒有跟著翻。" } }));
  };
  return <div className="rv-pair" data-mobile-side={mobile}>{sides.map(side =>
    <Drawing key={side} side={side} data={data} pdf={docs[side]} selected={selected} rows={rows} request={requests[side]} zoom={zoom}
      fail={fail} move={move} movers={movers.current} turn={turn} openNote={setNote} note={note?.side === side ? note.rows : undefined} pick={pick} />
  )}</div>;
}

function Drawing({ side, data, pdf, rows, selected, request, zoom, move, movers, turn, note, openNote, pick, fail }: {
  side: Side; data: ViewerData; pdf: PDFDocumentProxy; rows: ViewerRow[]; selected?: ViewerRow; request: Request; zoom: number;
  move: (m: Move) => void; movers: Partial<Record<Side, (move: Move) => void>>; turn: (side: Side, n: number) => void;
  note?: ViewerRow[]; openNote: (n?: { side: Side; rows: ViewerRow[] }) => void; pick: (key: string) => void; fail: (e: unknown) => void;
}) {
  const info = data.sides[side], n = request.page;
  const spots = useMemo(() => drawingSpots(rows, side).filter(spot => spot.page === n), [rows, side, n]);
  const at = useMemo(() => locate(selected?.[side], info), [selected, side, info]);
  const [page, setPage] = useState<PDFPageProxy>();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, z: 1 });
  const port = useRef<HTMLDivElement>(null), canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number }>();
  useEffect(() => {
    let active = true;
    void pdf.getPage(n).then(p => { if (active) setPage(p); }).catch(e => { if (active) fail(e); });
    return () => { active = false; };
  }, [pdf, n, fail]);
  useEffect(() => {
    const el = port.current!;
    const observer = new ResizeObserver(([{ contentRect: r }]) => setSize({ w: r.width, h: r.height }));
    observer.observe(el);
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest(".rv-note")) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      move({ side, dx: 0, dy: 0, px: (e.clientX - r.left) / r.width, py: (e.clientY - r.top) / r.height, factor: Math.exp(-e.deltaY * .0016) });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => { observer.disconnect(); el.removeEventListener("wheel", wheel); };
  }, [move, side]);
  const { w, h } = size;
  const { width, height } = page?.getViewport({ scale: 1 }) ?? { width: 1, height: 1 };
  const target = request.fit ? undefined : at.box;
  useEffect(() => {
    if (!w || !h || page?.pageNumber !== n) return;
    const box = target && zoom ? target : null;
    const [l, b, r, t] = box ?? [0, 0, width, height];
    const z = !box ? Math.min(w / width, h / height) * .98 : Math.min(zoom / 75,
      .9 * Math.min(w / Math.max(1, r - l), Math.max(1, h - 48) / Math.max(1, t - b)));
    setCam({ z, x: (w - (l + r) * z) / 2, y: h / 2 - (height - (t + b) / 2) * z });
  }, [w, h, page, n, width, height, target, request, zoom]);
  useEffect(() => {
    movers[side] = ({ px, py, factor, dx, dy }) => setCam(c => {
      const z = factor === 1 ? c.z : Math.max(.25, Math.min(12, c.z * factor));
      return { z, x: px * w + (c.x - px * w) * z / c.z + dx * w, y: py * h + (c.y - py * h) * z / c.z + dy * h };
    });
    return () => { delete movers[side]; };
  }, [side, movers, w, h]);
  const { z, x, y } = cam;
  useEffect(() => {
    if (!page || page.pageNumber !== n) return;
    let active = true;
    let task: ReturnType<PDFPageProxy["render"]> | undefined;
    const timer = window.setTimeout(() => {
      const scale = Math.min(z * window.devicePixelRatio, 8192 / width, 8192 / height, Math.sqrt(32e6 / (width * height)));
      const viewport = page.getViewport({ scale });
      const c = document.createElement("canvas");
      c.width = Math.ceil(viewport.width); c.height = Math.ceil(viewport.height);
      try {
        task = page.render({ canvas: c, canvasContext: c.getContext("2d")!, viewport });
        void task.promise.then(() => { if (active) canvas.current?.replaceChildren(c); }).catch(e => { if (active) fail(e); });
      } catch (e) { fail(e); }
    }, 110);
    return () => { active = false; clearTimeout(timer); task?.cancel(); };
  }, [page, n, z, width, height, fail]);
  const rect = ([l, b, r, t]: Box) => ({ left: l * z, top: (height - t) * z, width: (r - l) * z, height: (t - b) * z });
  const adjust = (factor: number) => move({ side, px: .5, py: .5, factor, dx: 0, dy: 0 });
  const label = side.toUpperCase();
  const message = request.warning || (!selected ? "這一筆沒有定位資料" : at.p === n || !at.p ? at.message : "");
  return <section className="rv-drawing" data-side={side}>
    <header><strong title={info.label}>{label} {info.label}</strong>
      <span>{info.sheet[n] && "線路圖 " + info.sheet[n] + "／" + pdf.numPages} PDF 第 {n} 頁</span>
      <Button variant="ghost" aria-label={label + " 上一頁"} title={n <= 1 ? "已經是第一頁" : "這張圖翻到上一頁"} disabled={n <= 1} onClick={() => turn(side, n - 1)}><ChevronLeft /></Button>
      <Button variant="ghost" aria-label={label + " 下一頁"} title={n >= pdf.numPages ? "已經是最後一頁" : "這張圖翻到下一頁"} disabled={n >= pdf.numPages} onClick={() => turn(side, n + 1)}><ChevronRight /></Button>
      <Button variant="ghost" aria-label={label + " 縮小"} title="把圖縮小一級；也可以在圖上滾動滑鼠滾輪" onClick={() => adjust(.8)}><Minus /></Button>
      <span>{Math.round(z * 75)}%</span><Button variant="ghost" aria-label={label + " 放大"} title="把圖放大一級；也可以在圖上滾動滑鼠滾輪" onClick={() => adjust(1.25)}><Plus /></Button>
    </header>
    <div className="rv-port" ref={port} onPointerDown={e => {
      if (e.button || (e.target as Element).closest("button,.rv-note")) return;
      openNote(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY };
    }} onPointerMove={e => {
      if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      move({ side, px: 0, py: 0, dx: (e.clientX - drag.current.x) / w, dy: (e.clientY - drag.current.y) / h, factor: 1 });
      drag.current = { x: e.clientX, y: e.clientY };
    }} onLostPointerCapture={() => { drag.current = undefined; }}>
      <div className="rv-stage" style={{ transform: "translate(" + x + "px," + y + "px)", width: width * z, height: height * z }}>
        <div key={n} ref={canvas} className="rv-paper" />
        {page?.pageNumber === n && spots.map((spot, i) => {
          const here = spot.rows.some(r => r.k === selected?.k) && at.p === n;
          const first = spot.rows[0], many = spot.rows.length > 1;
          const sev = ["ERROR", "WARN", "INFO"].find(s => spot.rows.some(r => r.sev === s)) ?? "INFO";
          return <div className="rv-box" key={i} data-current={here} data-tone={tone(sev)} style={rect(spot.box)}>
            <button type="button" className="rv-tag" data-many={many} tabIndex={here ? 0 : -1} title={many ? "這個位置有好幾筆，按一下列出來選" : "切到這一筆"}
              onClick={() => many ? openNote({ side, rows: spot.rows }) : pick(first.k)}>
              {many ? (spot.rows.every(r => r.rd === first.rd) ? first.rd + " " : "") + spot.rows.length + " 筆 ▾" : "#" + first.n}
              {here && many && <b> #{selected?.n}</b>}</button>
          </div>;
        })}
        {at.p === n && at.box && !at.unsure && (at.whole || !spots.some(s => s.rows.some(r => r.k === selected?.k))) &&
          <div className="rv-box" data-current="true" data-uncertain={!at.whole} style={rect(at.box)}><b>#{selected?.n}</b></div>}
        {at.sections?.map(([pg, box, sec], i) => pg === n && <div key={i} className="rv-box" data-uncertain="true" style={rect(box)}><b>{sec} 腳位定位未確認</b></div>)}
      </div>
      {note && <section className="rv-note"><Button variant="ghost" aria-label="關閉便條" title="收起這張清單" onClick={() => openNote()}><X /></Button>
        <b>這個位置有 {note.length} 筆審查項目</b>{note.map(row => <Button variant="ghost" key={row.k} aria-pressed={selected?.k === row.k} title="切到這一筆"
          onClick={() => { openNote(); pick(row.k); }}>#{row.n} · {row.sev} {row.t}</Button>)}</section>}
    </div>
    <div className="rv-drawing-message" role="status" title={message}>{message}</div>
  </section>;
}
