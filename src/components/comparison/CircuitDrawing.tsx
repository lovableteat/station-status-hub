import { useEffect, useRef, useState } from "react";
import type { PDFPageProxy } from "pdfjs-dist";
import type { DrawingEvidence } from "./circuitAudit";
import type { ComparisonResult } from "./types";

type Side = "a" | "b";

// Render only the requested window, even when the underlying drawing is a large-format sheet.
function crop(sheet: PDFPageProxy, evidence: DrawingEvidence, side: Side) {
  const unit = sheet.getViewport({ scale: 1 });
  const boxes = [evidence.box, ...Object.values(evidence.labelBoxes)].filter(b => b.length === 4);
  const bounds = (axis: number) => [
    Math.min(...boxes.map(b => b[axis])), Math.max(...boxes.map(b => b[axis + 2])),
  ];
  const [x1, x2] = bounds(0), [y1, y2] = bounds(1);
  const aspect = unit.width / unit.height;
  const w = boxes.length ? Math.min(1, Math.max(.205, x2 - x1 + .058, (y2 - y1 + .054) * 2.2 / aspect)) : 1;
  const h = boxes.length ? Math.min(1, Math.max(w * aspect / 2.2, y2 - y1 + .05)) : 1;
  const left = w === 1 ? 0 : Math.max(0, Math.min(1 - w, (x1 + x2 - w) / 2));
  const top = h === 1 ? 0 : Math.max(0, Math.min(1 - h, (y1 + y2 - h) / 2 + Math.min(.015, (h - y2 + y1) / 4)));
  const viewport = sheet.getViewport({ scale: Math.min(1600 / (w * unit.width), 1300 / (h * unit.height)) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(w * viewport.width);
  canvas.height = Math.ceil(h * viewport.height);
  const ctx = canvas.getContext("2d")!;
  const render = sheet.render({ canvas, canvasContext: ctx, viewport,
    transform: [1, 0, 0, 1, -left * viewport.width, -top * viewport.height] });
  const finish = () => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    boxes.forEach(([x, y, right, bottom], i) => {
      ctx.strokeStyle = i ? (side === "a" ? "#1461af" : "#ce4305") : "#007d6e";
      ctx.lineWidth = 4;
      ctx.strokeRect((x - left) * viewport.width - 7, (y - top) * viewport.height - 5,
        (right - x) * viewport.width + 14, (bottom - y) * viewport.height + 10);
    });
    return canvas;
  };
  return { render, finish };
}

function source(result: ComparisonResult, side: Side, page: number, preview?: number) {
  const file = (key: string) => result.artifacts.find(f => f.key === key)?.bytes;
  if (preview) {
    const bytes = file("circuit_preview_" + side);
    if (bytes?.byteLength) return { bytes, page: preview };
  }
  const clean = file("schematic_clean_" + side);
  if (clean?.byteLength) return { bytes: clean, page };
  const suffix = side === "a" ? "_a" : "";
  const bytes = file("schematic" + suffix), annotations = file("annotations" + suffix);
  if (!bytes?.byteLength || !annotations?.byteLength) return;
  const offset = JSON.parse(new TextDecoder().decode(annotations)).index_pages;
  if (Number.isSafeInteger(offset) && offset >= 0) return { bytes, page: page + offset };
}

export function CircuitDrawing({ result, evidence, side, caption }: {
  result: ComparisonResult; evidence?: DrawingEvidence; side: Side; caption: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const node = frame.current;
    if (!node || !evidence?.page || evidence.status === "ambiguous") return;
    let active = true;
    let destroy: (() => void) | undefined;
    let job: ReturnType<typeof crop> | undefined;
    node.replaceChildren();
    setMessage("正在定位線路圖…");
    void (async () => {
      const pdf = source(result, side, evidence.page!, evidence.preview);
      if (!pdf) { setMessage("這份紀錄沒有可顯示的圖檔，請依頁碼核對原圖。"); return; }
      const open = await (await import("./pdfResources")).loadComparisonPdfReader();
      if (!active) return;
      const task = open(pdf.bytes);
      destroy = () => void task.destroy();
      const doc = await task.promise;
      if (!active) return;
      const sheet = await doc.getPage(pdf.page);
      if (!active) return;
      job = crop(sheet, evidence, side);
      await job.render.promise;
      if (active) { node.replaceChildren(job.finish()); setMessage(""); }
    })().catch(() => { if (active) setMessage("圖面無法顯示，請依頁碼核對原圖。"); });
    return () => { active = false; job?.render.cancel(); destroy?.(); };
  }, [result.artifacts, evidence, side]);
  const warning = !evidence ? "未取得圖面定位" : {
    ambiguous: "有多個可能位置，未選定圖框", missing: "PDF 找不到對應位置",
    page: "只定位到頁面，未找到位號", ref: "只找到位號，附近未找到對應線名",
    nearby: "圖上附近的線名　" + evidence.matched.join("、"),
  }[evidence.status];
  return <figure className="ca-drawing">
    <figcaption><b>{result.meta[side].label}</b>{evidence?.page && <span>PDF 第 {evidence.page} 頁</span>}</figcaption>
    {caption && <div className="ca-net">{caption}</div>}
    <div ref={frame} role="img" aria-label={result.meta[side].label + " 線路圖 " + caption} />
    {message && <p role="status">{message}</p>}
    <small>{warning}</small>
  </figure>;
}
