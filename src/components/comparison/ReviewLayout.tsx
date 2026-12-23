import { useState, type PointerEvent } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";

const initial = { width: 28, lower: 205, collapsed: false, zoom: 300, show: true };
const key = "comparison.review.layout.v1";
type Layout = typeof initial;
function load(): Layout {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (saved && saved.width >= 16 && saved.width <= 55 && saved.lower >= 140 && saved.lower <= 500
      && [0, 150, 200, 300, 400].includes(saved.zoom) && typeof saved.show === "boolean" && typeof saved.collapsed === "boolean") return saved;
  } catch { /* Layout preferences are optional. */ }
  return initial;
}
export function useReviewLayout() {
  const [layout, setLayout] = useState(load);
  const change = (patch: Partial<Layout>) => {
    const next = { ...layout, ...patch };
    setLayout(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Session only. */ }
  };
  const divider = (vertical: boolean) => {
    const set = (value: number) => change(vertical ? { width: Math.min(55, Math.max(16, value)) } : { lower: Math.min(500, Math.max(140, value)) });
    const value = vertical ? layout.width : layout.lower;
    const reset = () => set(vertical ? initial.width : initial.lower);
    return <div className="rv-divider" role="separator" tabIndex={0} aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-label={vertical ? "清單寬度" : "線路圖高度"} aria-valuenow={Math.round(value)} aria-valuemin={vertical ? 16 : 140}
      aria-valuemax={vertical ? 55 : 500} title="拖曳調整，按兩下回到預設" onDoubleClick={reset}
      onKeyDown={e => {
        if (e.key === "Home") reset();
        if (e.key === (vertical ? "ArrowLeft" : "ArrowDown")) set(value - (vertical ? 2 : 12));
        if (e.key === (vertical ? "ArrowRight" : "ArrowUp")) set(value + (vertical ? 2 : 12));
      }}
      onPointerDown={e => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e: PointerEvent) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const r = e.currentTarget.parentElement!.getBoundingClientRect();
        set(vertical ? 100 * (e.clientX - r.left) / r.width : r.bottom - e.clientY);
      }} />;
  };
  const settings = <details className="comparison-review-settings">
    <summary title="調整清單寬度、線路圖縮放與高度，選擇會記在這台電腦"><SlidersHorizontal />版面</summary>
    <div className="comparison-review-view-options">
      <div className="ac-row rv-wide">清單寬度{[20, 28, 40].map(width => <Button variant="outline" key={width} aria-pressed={layout.width === width && !layout.collapsed} title={`左邊清單佔畫面寬度的 ${width}%`}
        onClick={() => change({ width, collapsed: false })}>{width}%</Button>)}</div>
      <Button className="rv-wide" variant="outline" title={layout.collapsed ? "把左邊清單放回來" : "藏起左邊清單，讓線路圖更寬"} onClick={() => change({ collapsed: !layout.collapsed })}>{layout.collapsed ? "展開清單" : "收合清單"}</Button>
      <label>定位縮放<select title="跳到一筆問題時，線路圖放大多少；符合視窗＝整頁" value={layout.zoom} onChange={e => change({ zoom: Number(e.target.value) })}><option value={0}>符合視窗</option>
        {[150, 200, 300, 400].map(value => <option key={value} value={value}>{value}%</option>)}</select></label>
      <label>線路圖高度<select title="線路圖和下方回覆欄怎麼分高度" value={layout.lower} onChange={e => change({ lower: Number(e.target.value) })}>
        <option value={205}>配合螢幕</option><option value={140}>加高</option><option value={285}>降低</option>
        {![205, 140, 285].includes(layout.lower) && <option value={layout.lower}>自訂</option>}</select></label>
      <label><input type="checkbox" title="勾選：顯示線路圖。不勾：只看清單與回覆" checked={layout.show} onChange={e => change({ show: e.target.checked })} />顯示線路圖</label>
      <Button variant="outline" title="把版面設定都改回預設值" onClick={() => change(initial)}>回到預設</Button>
    </div>
  </details>;
  return { layout, divider, settings };
}
