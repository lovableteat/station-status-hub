import { useEffect, useRef, type ReactNode } from "react";
import {
  ArrowDown, ArrowUp, Check, ChevronLeft, CircleCheck, CircleHelp, CircleMinus, FileQuestion,
  MessageSquareText, PanelLeft, PanelRight, Power, TriangleAlert, X,
} from "lucide-react";
import { Bom69SpecPanel } from "./Bom69SpecPanel";
import type { QueueResult69 } from "./bom69Queue";
import type { BomCompareRow } from "./bomCompare";
import { bomCompareMarkKey, type BomCompareMarks } from "./bomCompareReview";
import type { Finding } from "./bomManufacturerEvidence";

type Props = {
  rows: BomCompareRow[];
  answers: Map<string, QueueResult69>;
  findings: Map<string, Finding[]>;
  marks: BomCompareMarks;
  canMark: boolean;
  onMark: (row: BomCompareRow, patch: { ok: boolean }) => void;
  opened: string;
  onSelect: (id: string) => void;
  compact: boolean;
  limit: number;
  onGrow: () => void;
  more: ReactNode;
  filterBar: ReactNode;
  renderDetail: (row: BomCompareRow) => ReactNode;
  renderReview: (row: BomCompareRow) => ReactNode;
};

function Badge({ answer }: { answer: QueueResult69 }) {
  const Icon = answer.bucket === "pass" ? CircleCheck
    : answer.label === "只有 69" ? PanelLeft : answer.label === "只有 NV" ? PanelRight
    : answer.label === "上件不同" ? Power : answer.bucket === "diff" ? TriangleAlert
    : answer.label === "料號未列" ? CircleMinus : answer.label === "缺資料" ? FileQuestion : CircleHelp;
  return <span className="b69-badge" data-status={answer.label}><Icon size={14} aria-hidden="true" />{answer.label}</span>;
}

export function Bom69Workbench({ rows, answers, findings, marks, canMark, onMark, opened, onSelect, compact,
  limit, onGrow, more, filterBar, renderDetail, renderReview }: Props) {
  const list = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const index = rows.findIndex(r => r.id === opened);
  const current = index < 0 && !compact && opened !== "closed" ? 0 : index;
  const active = rows[current];
  const answer = active && answers.get(active.id);
  const mobileOpen = compact && !!active;
  const select = (i: number, focus = false) => {
    if (!rows[i]) return;
    if (i >= limit) onGrow();
    onSelect(rows[i].id);
    if (focus) requestAnimationFrame(() => list.current?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus());
  };
  useEffect(() => {
    if (mobileOpen) back.current?.focus({ preventScroll: true });
    else if (current === 0 && list.current) list.current.scrollTop = 0;
    else list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current, mobileOpen, active?.id]);

  const close = () => {
    onSelect(compact ? "" : "closed");
    requestAnimationFrame(() => list.current?.querySelectorAll<HTMLButtonElement>(".b69-pick")[current]?.focus({ preventScroll: true }));
  };
  const confirm = () => {
    if (rows[current + 1]) select(current + 1);
    else if (compact) close();
    onMark(active, { ok: true });
  };
  return <div className="b69-work" data-panel={active ? "" : undefined} data-mobile={compact ? "" : undefined}>
    <div className="b69-left" hidden={mobileOpen}>
      {filterBar}
      <div ref={list} className="b69-scroll" tabIndex={-1} onKeyDown={event => {
        if (event.target instanceof HTMLInputElement || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          select(current + (event.key === "ArrowDown" ? 1 : -1), true);
        }
      }}>
        <table className="b69-list" aria-label="用料比對結果">
          <thead><tr><th>結果</th><th>位號</th><th>PEGA 料號</th><th>比對說明</th><th>核對</th></tr></thead>
          <tbody>{rows.slice(0, limit).map((row, i) => {
            const info = answers.get(row.id)!;
            const saved = marks[bomCompareMarkKey(row)];
            const winner = row.group69?.winner;
            const pn = winner?.line.partNumber || row.own?.partNumber;
            const ref = row.refs[0];
            return <tr key={row.id} data-status={info.label} data-selected={current === i ? "" : undefined}
              onClick={() => select(i)}>
              <td><button type="button" className="b69-pick" aria-current={i === current}
                aria-label={ref + " " + info.label + "，查看明細"}><Badge answer={info} /></button></td>
              <td title={row.refs.join("、")}><b>{ref}</b>{row.refs.length > 1 && <small>等 {row.refs.length} 個</small>}</td>
              <td title={row.own?.name}>{pn || "—"}{winner && !winner.main && <small className="b69-substitute">替代料</small>}</td>
              <td title={[info.text, info.detail].filter(Boolean).join("。")}><span>{info.text}</span></td>
              <td onClick={event => event.stopPropagation()}>
                {saved?.note && <button type="button" title={saved.note} aria-label={"查看 " + ref + " 的留言"} onClick={() => select(i)}><MessageSquareText /></button>}
                <input type="checkbox" aria-label={ref + " 已核對"} checked={!!saved?.ok} disabled={!canMark}
                  onChange={event => onMark(row, { ok: event.currentTarget.checked })} />
              </td>
            </tr>;
          })}</tbody>
        </table>
        {!rows.length && <p className="b69-empty" role="status">沒有符合條件的用料。請調整或清除上方篩選。</p>}
        {more}
      </div>
    </div>
    {active && answer && <aside className="b69-inspect" aria-label="比對明細">
      <header className="b69-nav">
        {compact && <button type="button" ref={back} aria-label="返回結果" onClick={close}><ChevronLeft /></button>}
        <strong title={active.refs.join("、")}>{active.refs[0]}</strong><Badge answer={answer} />
        <span>{current + 1} / {rows.length}</span>
        <button type="button" aria-label="上一組" disabled={!current} onClick={() => select(current - 1)}><ArrowUp /></button>
        <button type="button" aria-label="下一組" disabled={!rows[current + 1]} onClick={() => select(current + 1)}><ArrowDown /></button>
        {!compact && <button type="button" aria-label="收起明細" onClick={close}><X /></button>}
      </header>
      <div className="b69-inside" key={active.id}>
        <div className="b69-explain" data-status={answer.label} aria-live="polite">
          <strong>{answer.text}</strong>{answer.detail && <p>{answer.detail}</p>}
        </div>
        {active.refs.length > 1 && <details className="b69-allrefs"><summary>本組共 {active.refs.length} 個位號</summary><p>{active.refs.join("、")}</p></details>}
        <Bom69SpecPanel row={active} findings={findings.get(active.id) ?? []} focusLine={answer.focusLine} />
        <details className="b69-original"><summary>原始資料、原廠查證與比對紀錄</summary>
          {renderDetail(active)}
        </details>
      </div>
      <footer className="b69-review">
        {renderReview(active)}
        {canMark && <button type="button" onClick={confirm} disabled={!rows[current + 1] && !!marks[bomCompareMarkKey(active)]?.ok}>
          <Check aria-hidden="true" />{rows[current + 1] ? "確認並下一筆" : marks[bomCompareMarkKey(active)]?.ok ? "已核對" : "確認這筆"}
        </button>}
      </footer>
    </aside>}
  </div>;
}
