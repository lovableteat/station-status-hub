import { statusLabels } from "./filters";
import { ruleName } from "./ruleNames";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ComparisonPdfViewer } from "./ComparisonPdfViewer";
import { ExternalLink } from "lucide-react";
import { DISPOSITIONS, EMPTY_REPLY, pdfTarget, savedCellsMessage, type PdfLocation, type ReplyPatch, type ReplyPatches } from "./reviewTools";
import { reviewVersions, ReviewConflict, type SaveReview } from "./reviewBoard";
import { ConflictDialog } from "./ReviewDecisions";
import type { Artifact, ComparisonSession, ReviewReply, TrackRow } from "./types";

export function ReviewReplyFields({ value, onChange, disabled, prefix }: { value: ReviewReply; onChange: (field: keyof ReplyPatch, value: string) => void; disabled: boolean; prefix: string }) {
  return <div className="comparison-review-fields-inline">
    <label>處置<select aria-label="處置" value={value.disp} disabled={disabled} onChange={event => onChange("disp", event.target.value)}><option value="">{prefix === "checked-reply" ? "不改" : "未填"}</option>{[...new Set([...DISPOSITIONS, value.disp].filter(Boolean))].map(item => <option key={item}>{item}</option>)}</select></label>
    <label>負責人<Input id={`${prefix}-owner`} value={value.owner} disabled={disabled} onChange={event => onChange("owner", event.target.value)} /></label>
    <label>預計版次<Input id={`${prefix}-target`} value={value.target_rev} disabled={disabled} onChange={event => onChange("target_rev", event.target.value)} /></label>
    <label className="comparison-review-note">備註<Textarea placeholder={prefix === "checked-reply" ? "備註（空白不改）" : "備註"} id={`${prefix}-note`} value={value.note} disabled={disabled} onChange={event => onChange("note", event.target.value)} /></label>
  </div>;
}

export function ToolOriginal({ row, findingId }: { row: Pick<TrackRow, "rule" | "title" | "detail">; findingId?: string }) {
  return <details className="comparison-tool-original"><summary>工具原文</summary>
    {findingId && <p>ID {findingId} · 規則 {row.rule}</p>}
    <dl><dt>說明原文</dt><dd>{row.title || "—"}</dd><dt>細節原文</dt><dd>{row.detail || "—"}</dd></dl>
  </details>;
}

export function PdfFrame({ row, url, label, location, zoom, height, side, artifact, missing }: { row: TrackRow; url?: string; label: string; location?: PdfLocation; zoom: number; height: number; side: "a" | "b"; artifact?: Artifact; missing?: string }) {
  const container = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(container.current); return () => observer.disconnect();
  }, []);
  const src = url ? (location?.page === null ? url : pdfTarget(url, row, location, zoom, width, height || 360)) : "";
  return <section className="comparison-pdf-pane" data-side={side} ref={container}>
    <header><b data-side={side}>{side.toUpperCase()}</b><strong title={label}>{label}</strong>{src && <a href={src} target="_blank" rel="noopener noreferrer" aria-label={`另開 ${side.toUpperCase()} 線路圖`} title="另開線路圖"><ExternalLink aria-hidden="true" /><span>另開</span></a>}</header>
    {!artifact || !url ? <p className="comparison-pdf-message">{missing || "此版本沒有標註線路圖 PDF。"}</p>
      : <ComparisonPdfViewer artifact={artifact} row={row} location={location} zoom={zoom} height={height} width={width} label={`${side.toUpperCase()} · ${label}`} externalUrl={src} />}
  </section>;
}

type DraftCell = { value: string; error?: string };
type BatchDrafts = Record<string, Partial<Record<keyof ReplyPatch, DraftCell>>>;

export function ComparisonBatchReview({ session, rows, folded, matchKeys, canEdit, busy, onSave, onOpen }: { session: ComparisonSession; rows: TrackRow[]; folded?: boolean; matchKeys?: Set<string>; canEdit: boolean; busy: boolean; onSave: SaveReview; onOpen: (row: TrackRow) => void }) {
  const [patches, setPatches] = useState<BatchDrafts>({});
  const [page, setPage] = useState(0);
  const [height, setHeight] = useState(460);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef(0);
  const [conflict, setConflict] = useState<{ error: ReviewConflict; changes: BatchDrafts }>();
  const versions = useRef(new Map<string, string>());
  const numbers = useMemo(() => new Map(session.result.rows.map((item, index) => [item.key, index + 1])), [session.result.rows]);
  const visibleKeys = useMemo(() => new Set(rows.map(row => row.key)), [rows]);
  const pages = Math.max(1, Math.ceil(rows.length / 50));
  const currentPage = Math.min(page, pages - 1);
  const draftError = Object.values(patches).flatMap(row => Object.values(row)).find(cell => cell.error)?.error;
  const save = async (changes: BatchDrafts, retry?: ComparisonSession) => {
    if (!canEdit || busy || !Object.keys(changes).length) return;
    const values: ReplyPatches = {};
    for (const [key, cells] of Object.entries(changes)) {
      values[key] = Object.fromEntries(Object.entries(cells).map(([field, cell]) => [field, cell.value]));
    }
    setSaving(true);
    pending.current++;
    let errorMessage = "";
    const base = reviewVersions(retry ?? session, Object.keys(values));
    if (!retry) for (const key of Object.keys(values)) base[key] = versions.current.get(key) ?? base[key];
    try {
      setMessage(savedCellsMessage(await onSave(values, base)));
      for (const key of Object.keys(values)) versions.current.delete(key);
      setConflict(undefined);
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
      if (error instanceof ReviewConflict) setConflict({ error, changes });
    }
    finally { if (--pending.current === 0) setSaving(false); }
    setPatches(current => {
      const next = { ...current };
      for (const [key, cells] of Object.entries(changes)) {
        const remaining = { ...next[key] };
        for (const field of Object.keys(cells) as (keyof ReplyPatch)[]) {
          // A later edit can return to the same text while this write is pending.
          const cell = cells[field]!;
          if (remaining[field] !== cell) continue;
          if (errorMessage) remaining[field] = { ...cell, error: errorMessage };
          else delete remaining[field];
        }
        if (Object.keys(remaining).length) next[key] = remaining; else delete next[key];
      }
      return next;
    });
  };
  return <section className="comparison-batch-review">
    {conflict && Object.keys(conflict.changes).length === 1 && <ConflictDialog conflict={conflict.error} dismiss={() => setConflict(undefined)} disabled={saving || busy || !canEdit}
      draft={Object.fromEntries(Object.entries(conflict.changes[conflict.error.keys[0]]).map(([k, cell]) => [k, cell.value]))}
      override={() => void save(conflict.changes, conflict.error.latest)}
      keep={() => {
        const key = conflict.error.keys[0];
        versions.current.delete(key);
        setPatches(current => {
          const next = { ...current };
          const remaining = { ...next[key] };
          for (const field of Object.keys(conflict.changes[key]) as (keyof ReplyPatch)[]) delete remaining[field];
          if (Object.keys(remaining).length) next[key] = remaining; else delete next[key];
          return next;
        });
        setConflict(undefined); setMessage("已保留目前存著的回覆");
      }} />}
    {conflict && Object.keys(conflict.changes).length > 1 && <div role="alert">{conflict.error.message}
      <Button onClick={() => { versions.current.clear(); setConflict(undefined); }}>已確認最新資料，保留草稿</Button></div>}
    <div className="comparison-review-view-options"><label>表格高度<select value={height} onChange={event => setHeight(Number(event.target.value))}><option value={460}>筆電 · 460 px</option><option value={740}>桌機 · 740 px</option><option value={1090}>大螢幕 · 1090 px</option></select></label><span role="status">{draftError ? `${draftError}。草稿已保留，可重新儲存。` : message || "選擇處置後立即儲存。文字欄位在離開時儲存。"}</span><Button disabled={!canEdit || busy || saving || !Object.keys(patches).length} onClick={() => save(patches)}>儲存全部草稿（{Object.keys(patches).length}）</Button></div>
    <div className="comparison-batch-scroll" style={{ maxHeight: height }}><table className="comparison-batch-table"><thead><tr>{["項次", "嚴重度", "規則", "父項", "頁", "RefDes", "說明（工具）", "看圖", "處置", "負責人", "預計版次", "備註", "填寫日期", "Net", "狀態", "細節（工具）", "追蹤 Key"].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{rows.slice(currentPage * 50, (currentPage + 1) * 50).map(row => {
      const hiddenChildren = folded ? row.children?.filter(key => (!matchKeys || matchKeys.has(key)) && !visibleKeys.has(key)) ?? [] : [];
      const reply = session.replies[row.key] ?? EMPTY_REPLY;
      const draft = patches[row.key] ?? {};
      const edit = (field: keyof ReplyPatch, value: string) => {
        if (!versions.current.has(row.key)) versions.current.set(row.key, reviewVersions(session, [row.key])[row.key]);
        const cell = { value };
        setMessage("");
        setPatches(current => ({ ...current, [row.key]: { ...current[row.key], [field]: cell } }));
        return cell;
      };
      const commit = (field: keyof ReplyPatch, cell = draft[field]) => {
        if (cell) void save({ [row.key]: { [field]: cell } });
      };
      return <tr key={row.key}><td>#{numbers.get(row.key)}</td><td>{row.severity}</td><td><small title={row.rule}>{ruleName(row.rule, session.result.ruleNames)}</small></td>
        <td>{row.parent ? `#${numbers.get(row.parent) ?? "?"}` : "—"}</td><td>{row.page ?? "—"}</td><td>{row.refdes.join(", ") || "—"}</td><td>{(row.wording ?? row).title}{hiddenChildren.length > 0 && `（含 ${hiddenChildren.length} 筆摺起的子項 ${hiddenChildren.map(key => "#" + numbers.get(key)).join(" ")}）`}{row.wording && <ToolOriginal row={row} />}</td>
        <td><Button variant="outline" title="切換到並排瀏覽，查看這筆項目的線路圖與回覆。" onClick={() => onOpen(row)}>看圖</Button></td>
        <td><select aria-label={`#${numbers.get(row.key)} 處置`} disabled={!canEdit || busy} value={draft.disp?.value ?? reply.disp} onChange={event => commit("disp", edit("disp", event.target.value))}><option value="">未填</option>{[...new Set([...DISPOSITIONS, reply.disp].filter(Boolean))].map(value => <option key={value}>{value}</option>)}</select></td>{(["owner", "target_rev", "note"] as const).map(field => <td key={field}><Input aria-label={`#${numbers.get(row.key)} ${{ owner: "負責人", target_rev: "預計版次", note: "備註" }[field]}`} value={draft[field]?.value ?? reply[field]} disabled={!canEdit || busy} onChange={event => edit(field, event.target.value)} onBlur={() => commit(field)} /></td>)}<td>{reply.filled || "—"}</td><td>{row.nets.join(", ") || "—"}</td><td>{statusLabels[row.status] ?? row.status}</td><td>{(row.wording ?? row).detail || "—"}</td><td>{row.key}</td></tr>;
    })}{!rows.length && <tr><td colSpan={17} className="comparison-empty-result">目前篩選條件沒有符合的比對結果</td></tr>}</tbody></table></div>
    <footer className="comparison-results-footer"><span>每頁 50 筆 · 第 {currentPage + 1}／{pages} 頁 · 草稿不因篩選或翻頁遺失</span><div><Button variant="outline" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>上一頁</Button><Button variant="outline" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>下一頁</Button></div></footer>
  </section>;
}
