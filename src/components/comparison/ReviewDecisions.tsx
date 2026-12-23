import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { boardCandidate, ReviewConflict } from "./reviewBoard";
import { reviewScope } from "./reviewScope";
import { checkTimeLabel, EMPTY_REPLY, type ReplyPatch } from "./reviewTools";
import type { ComparisonSession, ReviewReply } from "./types";

const pct = (n: number | null) => n === null ? "無資料" : Math.round(n * 100) + "%";
export function ReviewDecision({ session, sessions, decide, disabled }: {
  session: ComparisonSession; sessions: ComparisonSession[]; decide: (source?: ComparisonSession) => Promise<number>; disabled: boolean;
}) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const choose = async (source?: ComparisonSession) => {
    setSaving(true);
    try { await decide(source); }
    catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  };
  return <section className="rv-decision">
    <strong>輸入檔有變動，接續哪一次審查？</strong> 選擇前只能查看，先前的結果會保留。
    {sessions.filter(item => boardCandidate(item, session)).map(item => {
      const preview = reviewScope(item, session.result);
      return <div className="ac-row" key={item.id}>
        <b>{item.projectName} · {checkTimeLabel(item.result.meta.generated)}</b>
        <span>零件重疊 A {pct(preview.overlapA)} ／ B {pct(preview.overlapB)}</span>
        <span>沿用 {preview.carry} 筆回覆 · 內容已變 {preview.changed} 筆 · 這次沒出現 {preview.gone} 筆</span>
        <Button disabled={disabled || saving} title="接著這一次審查做下去：左邊寫的可沿用回覆會帶到這份結果" onClick={() => void choose(item)}>接續這次審查</Button>
      </div>;
    })}
    <Button variant="outline" disabled={disabled || saving} title="不沿用任何回覆，當成一塊新的板子從頭審查" onClick={() => void choose()}>這是另一塊板子</Button>
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function ReplyText({ reply }: { reply?: Partial<ReviewReply> }) {
  return <div className="rv-reply-text">{(["disp", "owner", "target_rev", "note"] as const).map((key, i) =>
    <p key={key}>{["處置", "負責人", "預計版次", "備註"][i]} {reply?.[key] || "未填"}</p>)}</div>;
}
export function ConflictDialog({ conflict, draft, keep, dismiss, override, disabled }: {
  conflict: ReviewConflict; draft: ReplyPatch; dismiss: () => void; keep: () => void; override: () => void; disabled: boolean;
}) {
  const key = conflict.keys[0];
  return <Dialog open onOpenChange={open => { if (!open && !disabled) dismiss(); }}>
    <DialogContent className="rv-conflict"><DialogHeader><DialogTitle>其他分頁改過這一筆</DialogTitle>
      <DialogDescription>尚未寫入。請核對 {key} 的兩份回覆。只有你修改的欄位會被覆蓋。</DialogDescription></DialogHeader>
      <div className="rv-columns"><section><b>我打的</b><ReplyText reply={{ ...EMPTY_REPLY, ...conflict.latest.replies[key], ...draft }} /></section>
        <section><b>目前存著的</b><ReplyText reply={conflict.latest.replies[key]} /></section></div>
      <div className="ac-row"><Button disabled={disabled} title="放棄你這次打的內容，保留其他分頁已經存好的回覆" onClick={keep}>保留目前存著的</Button>
        <Button variant="outline" disabled={disabled} title="只把你改過的欄位寫進去，其他欄位維持目前存著的內容" onClick={override}>用我打的覆蓋</Button></div>
    </DialogContent>
  </Dialog>;
}
