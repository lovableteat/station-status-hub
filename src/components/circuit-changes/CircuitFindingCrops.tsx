import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import type { CircuitPdfAiFinding, CircuitPdfReviewPage } from "./circuitPdfAiReview";
import type { CircuitCropRect } from "./circuitPdf";
import { cropCircuitPdfPage } from "./pdfRender";

/**
 * The spot a finding is about, cut from both drawings and set side by side on the finding's own row (owner 2026-12-02,
 * at a finding that only described the two drawings in words: 「直接擷取錯誤的圖，左右兩邊直接看更快，點下去還能跳過去」).
 * The reference on the left, the drawing being checked on the right, the finding's box outlined on each; a drawing with no
 * box of its own shows the same place, so the two can still be compared. Pressing either opens both drawings large on it.
 */
const CONTEXT = 0.03, MIN_WIDTH = 0.2, MIN_HEIGHT = 0.11;

/** The box with room around it to see what it sits among, kept inside the page. */
function areaAround(box: CircuitCropRect): CircuitCropRect {
  const width = Math.min(1, Math.max(MIN_WIDTH, box.width + CONTEXT * 2)), height = Math.min(1, Math.max(MIN_HEIGHT, box.height + CONTEXT * 2));
  const x = Math.min(1 - width, Math.max(0, box.x + box.width / 2 - width / 2)), y = Math.min(1 - height, Math.max(0, box.y + box.height / 2 - height / 2));
  return { x, y, width, height };
}

// One piece at a time over the whole window: a page of forty findings must not draw eighty pieces at once.
let line: Promise<void> = Promise.resolve();

function Crop({ source, box, fallback, label, title, onOpen }: {
  source: CircuitPdfReviewPage; box: CircuitCropRect | null | undefined; fallback: CircuitCropRect | null | undefined; label: string; title: string; onOpen: () => void;
}) {
  const holder = useRef<HTMLButtonElement>(null);
  const [seen, setSeen] = useState(false);
  const [picture, setPicture] = useState<{ url: string; width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const shown = box ?? fallback, area = shown ? areaAround(shown) : null;
  const areaKey = area ? [area.x, area.y, area.width, area.height].map(value => value.toFixed(4)).join(",") : "";
  // Drawn only once it has come into view.
  useEffect(() => {
    const node = holder.current;
    if (!node || seen) return;
    if (typeof IntersectionObserver === "undefined") { setSeen(true); return; }
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setSeen(true); observer.disconnect(); } }, { rootMargin: "200px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [seen]);
  useEffect(() => {
    if (!seen || !area) return;
    let alive = true, made = "";
    setFailed(false);
    line = line.then(async () => {
      if (!alive) return;
      try {
        const piece = await cropCircuitPdfPage(source.pdf, source.page, area, 640);
        if (!alive) return;
        made = URL.createObjectURL(piece.blob);
        setPicture({ url: made, width: piece.width, height: piece.height });
      } catch { if (alive) setFailed(true); }
    });
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
    // The area is told by its numbers; the object is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seen, source.pdf, source.page, areaKey]);
  const frame = box && area ? { left: `${(box.x - area.x) / area.width * 100}%`, top: `${(box.y - area.y) / area.height * 100}%`, width: `${box.width / area.width * 100}%`, height: `${box.height / area.height * 100}%` } : null;
  return <button ref={holder} type="button" className="circuit-finding-crop" data-side={label === "基準版" ? "official" : "working"} data-own={box ? true : undefined} title={title}
    onClick={event => { event.preventDefault(); event.stopPropagation(); onOpen(); }}>
    <span className="circuit-finding-crop-label">{label}{!box && shown ? "（同一位置，這一版沒有框）" : ""}</span>
    <span className="circuit-finding-crop-picture">
      {picture ? <span className="circuit-finding-crop-image" style={{ aspectRatio: `${picture.width} / ${picture.height}` }}><img src={picture.url} alt={`${label}這一項的位置`} />{frame && <i aria-hidden="true" className="circuit-finding-crop-frame" style={frame} />}</span>
        : failed ? <span className="circuit-finding-crop-note">這一塊畫不出來，請按一下放大看</span>
        : !shown ? <span className="circuit-finding-crop-note">這一項沒有可以框的位置</span>
        : <span className="circuit-finding-crop-note"><Loader2 className="motion-safe:animate-spin" aria-hidden="true" />截圖中</span>}
    </span>
  </button>;
}

export function CircuitFindingCrops({ finding, official, working, onOpen }: { finding: CircuitPdfAiFinding; official: CircuitPdfReviewPage; working: CircuitPdfReviewPage; onOpen: () => void }) {
  if (!finding.officialBox && !finding.workingBox) return null;
  const title = `放大看兩版的這個位置（${finding.id}）`;
  return <span className="circuit-finding-crops">
    <Crop source={official} box={finding.officialBox} fallback={finding.workingBox} label="基準版" title={title} onOpen={onOpen} />
    <Crop source={working} box={finding.workingBox} fallback={finding.officialBox} label="比對版" title={title} onOpen={onOpen} />
  </span>;
}
