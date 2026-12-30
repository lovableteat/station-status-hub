import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { CircuitAuditPanel } from "./CircuitAuditPanel";
import { ArrowRight, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Save, List, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { LoweredMark, PdfFrame, ReviewReplyFields, ToolOriginal } from "./ComparisonReviewTools";
import { useReviewLayout } from "./ReviewLayout";
import { ReviewJump, ReviewList } from "./ReviewList";
import { ReviewDrawings } from "./ReviewDrawings";
import { ConflictDialog, PreviousReply, ReplyText } from "./ReviewDecisions";
import { undetermined } from "./reviewRuleFile";
import { statusLabels } from "./filters";
import { ruleName } from "./ruleNames";
import { annotationFailure } from "./runPresentation";
import { EMPTY_REPLY, describePdfAnnotation, savedCellsMessage, type PdfLocation, type ReplyPatch } from "./reviewTools";
import { plan, prune, summary, toggleGroup } from "./refdesGroups";
import { ReviewConflict, reviewVersions, type SaveReview, type ReviewBase } from "./reviewBoard";
import type { ComparisonSession, TrackRow } from "./types";
const ReviewOptions = memo(function ReviewOptions({ rows, numbers, names }: { rows: TrackRow[]; numbers: Map<string, number>; names: ComparisonSession["result"]["ruleNames"] }) {
  return <>{rows.map(item => <option key={item.key} value={item.key}>#{numbers.get(item.key)} · {item.severity} · {item.refdes.join(", ") || "—"} · {ruleName(item.rule, names)}</option>)}</>;
});
export function ReviewBench({ notices, original, session, rows, onReviewKey, resumeKey, selectedKey, onSelect, locationsA, locationsB, urls, canEdit, busy, onSave, onRemember, all, numbers, chips, pick, compact, onBom, controls, overview }: {
  notices: ReactNode; original: ComparisonSession["result"]; all: TrackRow[]; numbers: Map<string, number>; compact: boolean; chips: ReactNode; pick: (key: string) => void; onBom: (ref: string) => void;
  /** Phone only: the filter bar that belongs to the list in the sheet, and one line saying what is filtered. */
  controls?: ReactNode; overview?: ReactNode;
  session: ComparisonSession; rows: TrackRow[]; onReviewKey: (key: string) => void; resumeKey: string; selectedKey: string; onSelect: (key: string) => void;
  locationsA: Map<string, PdfLocation>; locationsB: Map<string, PdfLocation>; urls: { a?: string; b?: string };
  canEdit: boolean; busy: boolean; onSave: SaveReview; onRemember: (key: string) => Promise<void>;
}) {
  const height = 0;
  const { layout, divider, settings } = useReviewLayout();
  const { zoom, show: showPdf } = layout;

  const [mobileSide, setMobileSide] = useState<"a" | "b">("b");
  const [open, setOpen] = useState(false);
  const [tools, setTools] = useState(false);
  const [sync, setSync] = useState(true);
  const [follow, setFollow] = useState(true);
  const [home, setHome] = useState(0);
  const [fit, setFit] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, ReplyPatch>>({});
  const bases = useRef<ReviewBase>({});
  const [conflict, setConflict] = useState<ReviewConflict>();
  // A concurrent disposition can remove the edited item from the active filter.
  // Pin the conflict to its original key until the user decides.
  const row = conflict ? all.find(item => item.key === conflict.keys[0]) : rows.find(item => item.key === selectedKey) ?? rows[0];
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const [message, setMessage] = useState("");
  const [checked, setChecked] = useState(new Set<string>());
  const [batch, setBatch] = useState<ReplyPatch>({});
  const [overwrite, setOverwrite] = useState(false);
  const [stale, setStale] = useState<ReviewConflict>();
  const [base, setBase] = useState<ReviewBase>({});
  const visible = useMemo(() => new Set(rows.map(r => r.key)), [rows]);
  useEffect(() => {
    setChecked(old => old.size ? prune(old, visible) : old);
    setOverwrite(false);
  }, [visible]);
  const chosen = rows.filter(r => checked.has(r.key)).map(r => ({ ...r, n: numbers.get(r.key)!, reply: session.replies[r.key] }));
  const multi = chosen.length >= 2;
  const counts = summary(chosen);
  const optional = chosen.filter(undetermined);
  const answered = counts.has - optional.filter(r => r.reply?.disp).length;
  const changes = plan(chosen, batch, overwrite);
  const count = Object.keys(changes).length;
  const clear = () => { setChecked(new Set()); setBase({}); setOverwrite(false); setBatch({}); setStale(undefined); };
  const toggle = (keys: string[]) => {
    const next = toggleGroup(keys, checked);
    if (!next.size) { clear(); return; }
    const versions = reviewVersions(session, [...next]);
    for (const key of next) if (checked.has(key)) versions[key] = base[key];
    setChecked(next); setBase(versions); setOverwrite(false); setStale(undefined);
  };
  const index = rows.findIndex(item => item.key === row?.key);
  const draft = row ? { ...EMPTY_REPLY, ...session.replies[row.key], ...drafts[row.key] } : EMPTY_REPLY;
  const jump = (key: string, status = "") => {
    onSelect(key); setMessage(status); setOpen(false);
    if (canEdit) void onRemember(key).catch(error => setMessage(String(error)));
  };
  const go = (offset: number) => { const next = rows[offset]; if (next) jump(next.key); };
  const disabled = !canEdit || saving || busy;
  const save = async (advance = false, retry?: ComparisonSession) => {
    if (!row || disabled || lock.current) return;
    lock.current = true; setSaving(true); setMessage("");
    const key = row.key;
    try {
      const versions = reviewVersions(retry ?? session, multi ? chosen.map(r => r.key) : [key]);
      if (!retry) for (const k of Object.keys(versions)) versions[k] = (multi ? base : bases.current)[k] ?? versions[k];
      const via = multi ? "勾選多筆" : "並排瀏覽";
      const cells = await onSave(multi ? changes : { [key]: drafts[key] ?? {} }, versions, retry ? via + "（覆寫）" : via);
      const saved = savedCellsMessage(cells);
      if (multi) clear();
      else {
        delete bases.current[key]; setConflict(undefined);
        setDrafts(current => { const next = { ...current }; delete next[key]; return next; });
      }
      const next = multi ? rows.slice(index + 1).concat(rows.slice(0, index + 1)).find(r => !undetermined(r) && !session.replies[r.key]?.disp && !changes[r.key]) : rows[index + 1];
      if (advance && next) jump(next.key, saved);
      else setMessage(saved);
    } catch (error) {
      if (error instanceof ReviewConflict) {
        if (multi) setStale(error); else setConflict(error);
      }
      setMessage(error instanceof Error ? error.message : String(error));
    } finally { lock.current = false; setSaving(false); }
  };
  const children = useMemo(() => all.filter(item => row?.children?.includes(item.key)), [all, row]);
  const dual = !!session.result.engine051 && ["viewer", "schematic_clean_a", "schematic_clean_b"].every(k => session.result.artifacts.some(a => a.key === k));
  const list = <ReviewList session={session} rows={rows} numbers={numbers} current={row?.key} checked={checked} toggle={toggle} pick={jump} busy={saving} />;
  const title = <div className="rv-list-title">{chips}
    {compact && !!checked.size && <Button disabled={saving} variant="outline" title="取消所有勾選，回到一次回覆一筆" onClick={clear}>清除勾選 {chosen.length}</Button>}</div>;
  const sheet = compact && <Sheet open={open} onOpenChange={setOpen}><SheetTrigger asChild><Button variant="outline" aria-label={`審查清單 · ${rows.length} 筆`} title="打開清單：跳到別筆、篩選，或勾選多筆一起回覆"><List />清單 {rows.length}</Button></SheetTrigger>
    <SheetContent side="bottom" className="rv-sheet"><SheetTitle>審查清單</SheetTitle><SheetDescription>勾選兩筆以上可批次回覆</SheetDescription>
      <div className="rv-sheet-options">
        <ReviewJump all={all} pick={pick} done={() => setOpen(false)} />
        <div className="rv-sheet-controls">{controls}</div>
        {notices}{title}
      </div>
      {list}<Button title="關閉清單，回到線路圖與回覆欄" onClick={() => setOpen(false)}>返回看圖與回覆</Button></SheetContent></Sheet>;
  const shortcuts = (row: TrackRow) => <div className="comparison-review-shortcuts">
        <Button size="sm" variant="ghost" disabled={!row.refdes.length || saving} title={!row.refdes.length ? "這一筆沒有 RefDes，無法找相同零件" : "跳到目前篩選結果裡，下一筆 RefDes 相同的項目"} onClick={() => { for (let offset = 1; offset < rows.length; offset++) { const next = rows[(index + offset) % rows.length]; if (next.refdes.join(",") === row.refdes.join(",")) { jump(next.key); return; } } setMessage("目前篩選結果沒有下一個相同 RefDes。"); }}>同 RefDes</Button>
        <Button size="sm" variant="ghost" title={!resumeKey ? "還沒有上次審到的紀錄，或那一筆不在目前的篩選範圍裡" : "跳回上次審到的那一筆（只找目前篩選範圍內）"} disabled={!resumeKey || saving} onClick={() => jump(resumeKey)}>回上次審到</Button>

        {dual && showPdf && <>
          <Button variant="outline" aria-pressed={sync} title={sync ? "開著：拖曳或縮放一邊的圖，另一邊跟著動。按一下改成各自移動" : "關著：兩張圖各自移動。按一下改成一起移動"} onClick={() => setSync(!sync)}><Link2 />同步移動</Button>
          <Button variant="outline" aria-pressed={follow} title={follow ? "開著：一邊翻頁，另一邊翻到相同的圖頁。按一下改成各自翻頁" : "關著：兩邊各自翻頁。按一下改成一起翻頁"} onClick={() => setFollow(!follow)}>翻頁連動</Button>
          <Button variant="outline" title="兩張圖都縮到看得到整頁" onClick={() => setFit(f => f + 1)}>整頁</Button>
          <Button variant="outline" title="兩張圖都回到這一筆問題的位置" onClick={() => setHome(f => f + 1)}>回到這一筆</Button>
        </>}
        {settings}
      </div>;
  const missing = (side: "a" | "b") => {
    const warning = annotationFailure(original.warnings, side === "a" ? "A" : "B");
    const files = original.engine051?.manifest?.[side]?.files;
    if (warning || !files) return warning;
    return files.pdf || (side === "b" && original.hasSchematicPdfB)
      ? "這次有提供 PDF，但紀錄裡找不到標註圖。請用原檔重新比對。"
      : "這次沒有提供這一版的線路圖。加入 PDF 後重新比對，就能看圖。";
  };
  const fallback = row && <div className="comparison-pdf-grid" data-mobile-side={mobileSide}>
        <PdfFrame key={`${session.id}:a`} row={row} side="a" artifact={session.result.artifacts.find(item => item.key === "schematic_a")} label={session.result.meta.a.label} url={urls.a} location={locationsA.get(row.key)} zoom={zoom} height={height} missing={missing("a")} />
        <PdfFrame key={`${session.id}:b`} row={row} side="b" artifact={session.result.artifacts.find(item => item.key === "schematic")} label={session.result.meta.b.label} url={urls.b} location={locationsB.get(row.key)} zoom={zoom} height={height} missing={missing("b")} />

</div>;
  return <div className="rv-board" data-collapsed={layout.collapsed} style={{ "--rv-width": layout.width + "%", "--rv-lower": layout.lower + "px" } as CSSProperties}>
    {!compact && !layout.collapsed && <><aside>{notices}{title}{list}</aside>{divider(true)}</>}
    <div className="comparison-review-side" data-has-pdf={showPdf}>
      {(compact || layout.collapsed) && notices}
      {compact ? <p className="rv-overview">{overview}</p> : layout.collapsed && title}
      {!row && sheet}
      {!row ? <p className="comparison-empty-result">目前篩選條件沒有符合的比對結果</p> : <>
      <div className="comparison-review-navigation">
      <div className="comparison-review-stepper">
        <Button variant="ghost" size="icon" aria-label="第一筆審查" title={index <= 0 ? "已經在第一筆" : "跳到目前清單的第一筆"} disabled={index <= 0 || saving} onClick={() => go(0)}><ChevronsLeft /></Button>
        <Button variant="ghost" size="icon" aria-label="上一筆審查" title={index <= 0 ? "已經在第一筆" : "回到清單上一筆，沒存的修改會留著"} disabled={index <= 0 || saving} onClick={() => go(index - 1)}><ChevronLeft /></Button>
        <select aria-label="審查項目" title={"直接選要看的那一筆。目前：" + (row.wording ?? row).title} value={row.key} disabled={saving} onChange={event => jump(event.target.value)}><ReviewOptions rows={rows} numbers={numbers} names={session.result.ruleNames} /></select>
        <Button variant="ghost" size="icon" aria-label="下一筆審查" title={index + 1 >= rows.length ? "已經是最後一筆" : "前往清單下一筆，沒存的修改會留著"} disabled={index + 1 >= rows.length || saving} onClick={() => go(index + 1)}><ChevronRight /></Button>
        <Button variant="ghost" size="icon" aria-label="最後一筆審查" title={index + 1 >= rows.length ? "已經是最後一筆" : "跳到目前清單的最後一筆"} disabled={index + 1 >= rows.length || saving} onClick={() => go(rows.length - 1)}><ChevronsRight /></Button>
      </div>
      <span className="comparison-review-progress">第 {index + 1} / {rows.length} 筆</span>
      {compact ? sheet : shortcuts(row)}</div>
      {compact && <div className="rv-phone-bar">
        {showPdf && <div className="comparison-pdf-mobile-sides" role="group" aria-label="切換線路圖">
          {(["a", "b"] as const).map(side => <Button key={side} variant="outline" aria-pressed={side === mobileSide} title={`顯示${side === "a" ? "舊版 A" : "新版 B"}的線路圖`} onClick={() => setMobileSide(side)}>{side.toUpperCase()} · {session.result.meta[side].label}</Button>)}
        </div>}
        <Button variant="outline" aria-expanded={tools} title={tools ? "收起圖面工具" : "展開同 RefDes、回上次審到、圖面同步與版面設定"} onClick={() => setTools(!tools)}>工具</Button>
        {tools && shortcuts(row)}
      </div>}
      {showPdf && <>
        <div className="rv-images">
          {dual ? <ReviewDrawings result={original} levels={session.result.rows} current={row.key} zoom={zoom} sync={sync} follow={follow} fit={fit} home={home} mobile={mobileSide}
            pick={key => { if (!saving) pick(key); }} fallback={fallback} /> : <div className="rv-fallback">
              <span>這份紀錄缺少雙圖定位資料。用兩版線路圖 PDF 重新比對後，即可同步看圖。</span>{fallback}</div>}
        </div>
        {!compact && divider(false)}
      </>}
      <div className="comparison-review-inspector">
      {multi ? <>
        <section className="comparison-review-current"><h3>批次回覆 · 已勾選 {counts.n} 筆</h3>
          <p>零件 {Object.entries(counts.parts).map(([r, n]) => r + (n > 1 ? " × " + n : "")).join("、")}</p>
          <p>規則 {Object.entries(counts.rules).map(([r, n]) => ruleName(r, session.result.ruleNames) + " " + n).join("、")}</p>
          <p>嚴重度 {Object.entries(counts.sevs).map(([s, n]) => s + " " + n).join("、")} 已有回覆 {answered} · 未填 {counts.n - optional.length - answered}
            {!!optional.length && ` · 選填 ${optional.length}`}</p>
          {!checked.has(row.key) && <p>目前看的 #{numbers.get(row.key)} 不在勾選裡，不會被寫入。</p>}
          {stale && <div role="alert">{stale.message}{stale.keys.map(k => <div key={k}>#{numbers.get(k)}<ReplyText reply={stale.latest.replies[k]} /></div>)}
            <Button title="已看過別人剛存的回覆，之後的寫入以它為準" onClick={() => { setBase(reviewVersions(stale.latest, [...checked])); setStale(undefined); setMessage(""); }}>已確認最新回覆</Button></div>}
        </section>
        <section className="comparison-review-compose">
          <ReviewReplyFields prefix="checked-reply" value={{ ...EMPTY_REPLY, ...batch }} disabled={disabled} onChange={(k, v) => setBatch(b => ({ ...b, [k]: v }))} />
          <div className="ac-row rv-range"><label title="只寫入還沒有回覆的那幾筆，已有回覆的不動"><input type="radio" title="只寫入還沒有回覆的那幾筆，已有回覆的不動" checked={!overwrite} onChange={() => setOverwrite(false)} /> 只填未填的</label>
            <label title="勾選的每一筆都寫入，已有的回覆會被蓋掉；空白的欄位不改"><input type="radio" title="勾選的每一筆都寫入，已有的回覆會被蓋掉；空白的欄位不改" checked={overwrite} onChange={() => setOverwrite(true)} /> 全部覆蓋（會蓋掉 {counts.has} 筆）</label>空白不改</div>
          <div className="comparison-review-actions">
            <Button disabled={disabled || !count || !!stale} title={!count ? "先在上方填入要寫的欄位" : stale ? "先按「已確認最新回覆」" : "把上方的回覆寫進勾選的項目，再跳到下一筆未填的"} onClick={() => void save(true)}>寫入 {count} 筆並前往下一筆</Button>
            <Button variant="outline" disabled={disabled || !count || !!stale} title={!count ? "先在上方填入要寫的欄位" : stale ? "先按「已確認最新回覆」" : "把上方的回覆寫進勾選的項目，停在原位"} onClick={() => void save()}>只寫入</Button>
            <Button variant="ghost" disabled={saving} title="取消所有勾選，回到一次回覆一筆" onClick={clear}>清除勾選</Button></div>
          {message && <p role="status">{message}</p>}
        </section>
      </> : <>
        <section className="comparison-review-current" aria-label="目前審查項目">
          <div className="rv-current-heading"><span className={"rv-level is-" + row.severity.toLowerCase()}>{row.severity}</span>
            <b>#{numbers.get(row.key)} {ruleName(row.rule, session.result.ruleNames)} {row.refdes.join("、")}</b><LoweredMark row={row} full /></div>
          <CircuitAuditPanel key={"analysis:" + row.key} result={session.result} row={row} />
          <PreviousReply session={session} row={row} />
          {undetermined(row) && <p>資料不足，這筆可自行決定是否回覆，不計入已填或未填。</p>}
          <h3>{(row.wording ?? row).title}</h3>
          <details><summary title="展開看這一筆的項次、頁碼、狀態與追蹤 Key">定位與追蹤資料</summary><p className="comparison-review-info">#{numbers.get(row.key)} · 目前範圍 {rows.length} 筆 · {row.severity} · {ruleName(row.rule, session.result.ruleNames)} · {row.refdes.join("、") || "-"} · 頁 A {locationsA.get(row.key)?.page ?? "-"} · 頁 B {locationsB.get(row.key)?.page ?? "-"} · {statusLabels[row.status] ?? row.status} · {row.key}
            {(["a", "b"] as const).map(side => <span key={side}> · {side.toUpperCase()} 版：{describePdfAnnotation((side === "a" ? locationsA : locationsB).get(row.key), row.nets)}</span>)}</p></details>
          <details open className="comparison-review-evidence" key={`evidence:${row.key}`}><summary title="展開或收合這筆差異的細節、Net 與 Pin。">細節（工具）</summary><p>{(row.wording ?? row).detail || "這筆沒有其他細節。"}</p>{row.nets.length > 0 && <p>Net：{row.nets.join("、")}</p>}{row.pins.length > 0 && <p>Pin：{row.pins.join("、")}</p>}</details>
          {session.result.bomLookup && !!row.refdes.length && <div className="rv-bom-links">{row.refdes.map(rd => <Button variant="link" key={rd} title={`到 BOM 對照看 ${rd} 兩版的料號與規格`} onClick={() => onBom(rd)}>在 BOM 對照看 {rd}</Button>)}</div>}
          {row.wording && <ToolOriginal key={row.key} row={row} />}
          {row.parent && rows.some(item => item.key === row.parent) && <Button size="sm" variant="link" disabled={saving} title="前往這筆子項的同根因父項。" onClick={() => jump(row.parent!)}>查看根因 #{numbers.get(row.parent)}</Button>}
          {!!children.length && <details className="comparison-review-children" key={`children:${row.key}`}><summary title="查看同根因全部子項的處置，點選項次可前往該筆。">同根因子項 · {children.length} 筆</summary>
            <div className="comparison-batch-scroll"><table><thead><tr>{["項次", "嚴重度", "規則", "RefDes", "Net", "處置", "說明", "操作"].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>
              {children.map(child => <tr key={child.key}><td>#{numbers.get(child.key)}</td><td>{child.severity}</td><td>{ruleName(child.rule, session.result.ruleNames)}</td><td>{child.refdes.join(", ") || "—"}</td><td>{child.nets.join(", ") || "—"}</td><td>{session.replies[child.key]?.disp || (undetermined(child) ? "選填" : "未填")}</td><td>{(child.wording ?? child).title}</td><td><Button size="sm" variant="outline" title="依追蹤 Key 開啟這筆同根因子項。" disabled={saving} onClick={() => { onReviewKey(child.key); jump(child.key); }}>看 #{numbers.get(child.key)}</Button></td></tr>)}
            </tbody></table></div></details>}
        </section>
        <section className="comparison-review-compose"><h3>審查回覆</h3><ReviewReplyFields prefix="side-reply" optional={undetermined(row)} value={draft} disabled={!canEdit || saving || busy} onChange={(field, value) => { bases.current[row.key] ??= reviewVersions(session, [row.key])[row.key]; setMessage(""); setDrafts(current => ({ ...current, [row.key]: { ...current[row.key], [field]: value } })); }} />
          <p className="comparison-review-feedback" role="status">{message || (drafts[row.key] ? "此筆有未儲存的修改" : Object.keys(drafts).length ? `另有 ${Object.keys(drafts).length} 筆未儲存草稿` : draft.filled ? `填寫日期：${draft.filled}` : undetermined(row) ? "可選填" : "尚未填寫")}</p>
          <div className="comparison-review-actions"><Button size="sm" variant="outline" title={!canEdit ? "這個帳號只能檢視，不能儲存回覆" : "儲存這一筆改過的回覆欄位，停在原位"} disabled={!canEdit || saving || busy} onClick={() => void save()}><Save />{saving ? "儲存中…" : "儲存回覆"}</Button><Button size="sm" title={!canEdit ? "這個帳號只能檢視，不能儲存回覆" : "儲存這一筆後前往下一筆；最後一筆會停在原位"} disabled={!canEdit || saving || busy} onClick={e => { if (!e || e.detail < 2) void save(true); }}>儲存並下一筆<ArrowRight /></Button></div>
        </section>
        {conflict && <ConflictDialog conflict={conflict} dismiss={() => setConflict(undefined)} draft={drafts[row.key] ?? {}} disabled={disabled}
          override={() => void save(false, conflict.latest)} keep={() => {
            delete bases.current[row.key];
            setDrafts(prev => { const next = { ...prev }; delete next[row.key]; return next; });
            setConflict(undefined); setMessage("已保留目前存著的回覆");
          }} />}
      </>}
      </div>
      </>}
    </div>
  </div>;
}
