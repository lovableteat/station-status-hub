import { useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, MousePointerClick } from "lucide-react";
import type { NvBomSheet } from "./nvBomCompare";
import "./bom69Grid.css";

interface GridProps {
  title: string;
  sheet: NvBomSheet;
  header: number;
  example?: number;
  letters: string[];
  label: string;
  selected: number | null;
  onPick: (column: number) => void;
}

// Keep Excel's original row and column numbers even when the first part follows a project / document row.
export function Bom69Grid({ title, sheet, header, example, letters, label, selected, onPick }: GridProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const width = letters.length;
  const names = sheet.rows[header - 1] ?? [];
  const first = Math.max(header, Math.min((example || header + 1) - 1, sheet.rows.length - 4));
  const rows = sheet.rows.slice(first, first + 4);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const update = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges(prev => prev.left === left && prev.right === right ? prev : { left, right });
    };
    const center = () => {
      const cell = el.querySelector<HTMLTableCellElement>("th[data-active]");
      const gutter = el.querySelector("th")?.clientWidth ?? 0;
      const neighbors = cell ? Math.round((el.clientWidth - gutter) / cell.offsetWidth) : 0;
      el.scrollLeft = cell ? cell.offsetLeft - gutter - 1 - (neighbors >= 3 ? cell.offsetWidth : 0) : 0;
      update();
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(el);
    el.addEventListener("scroll", update);
    return () => { observer.disconnect(); el.removeEventListener("scroll", update); };
  }, [selected, width, sheet, label, header]);
  const move = (sign: number) => {
    const el = viewport.current;
    const step = el?.querySelector<HTMLTableCellElement>("thead th:nth-child(2)")?.offsetWidth;
    if (el && step) el.scrollBy({ left: sign * step });
  };
  if (!width) return null;
  const columns = Array.from({length: width}, (_, i) => i + 1);
  return <div className="b69-grid">
    <div className="b69-grid-bar">
      <MousePointerClick size={16} aria-hidden="true" />
      <strong>{label}</strong>
      {selected ? <span>{letters[selected - 1]} 欄 · {names[selected - 1] || "無欄名"}</span> : <span>點下方任一欄</span>}
      <button type="button" aria-label={title + " 往左看"} disabled={!edges.left} onClick={() => move(-1)}><ChevronLeft /></button>
      <button type="button" aria-label={title + " 往右看"} disabled={!edges.right} onClick={() => move(1)}><ChevronRight /></button>
    </div>
    <div className="b69-grid-view" ref={viewport}>
      <table style={{width: "max(100%, calc(var(--gutter) + " + width + " * var(--cell)))"}} aria-label={title + " 原始欄位預覽"}>
        <thead><tr><th scope="col" title="表頭列">{header}</th>
          {columns.map(col => {
            const name = names[col - 1] || "無欄名";
            const letter = letters[col - 1];
            const active = col === selected;
            return <th key={col} scope="col" data-active={active || undefined}>
              <button type="button" data-col={col} aria-pressed={active}
                aria-label={title + " 的" + label + "選 " + letter + " 欄 " + name}
                title={letter + " 欄 · " + name} onClick={() => onPick(col)}>
                <b>{letter}</b><span>{name}</span>{active && <Check size={15} aria-hidden="true" />}
              </button>
            </th>;
          })}
        </tr></thead>
        <tbody>{rows.map((row, i) => <tr key={i}>
          <th scope="row">{first + i + 1}</th>
          {columns.map(col => <td key={col} data-active={col === selected || undefined} title={row[col - 1]}
            onClick={() => onPick(col)}><span>{row[col - 1] || "—"}</span></td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </div>;
}
