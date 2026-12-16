import { useState } from "react";
import { History, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { clearComparisonRecords, deleteComparisonRecord, type ComparisonRecord } from "./profileStore";
import { notifyRuleProfile, type useComparisonRules } from "./useRuleProfile";
import type { useComparisonHistory } from "./useComparisonHistory";

type Rules = ReturnType<typeof useComparisonRules>;
const title = (r: ComparisonRecord) => (r.mode === "single" ? "單板 " + r.bLabel : r.aLabel + " → " + r.bLabel)
  + " · " + new Date(r.savedAt).toLocaleString("zh-TW", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

export function ComparisonHistory({ rules, history, disabled }: {
  rules: Rules; history: ReturnType<typeof useComparisonHistory>; disabled: boolean;
}) {
  const [manage, setManage] = useState(false);
  const [remove, setRemove] = useState<string>();
  const [error, setError] = useState("");
  const records = rules.state?.records ?? [];
  const selected = records.find(r => r.id === remove);
  const erase = async () => {
    try {
      if (remove === "*") await clearComparisonRecords(rules.accountId);
      else await deleteComparisonRecord(rules.accountId, remove);
      setRemove(undefined); setError(""); notifyRuleProfile(rules.accountId);
    } catch { setError("無法刪除紀錄，請重新讀取後再試。"); }
  };
  return <div className="ac-row rp-history">
    <History aria-hidden="true" size={16} /><label htmlFor="rp-history">比對紀錄</label>
    <select id="rp-history" disabled={disabled || !records.length} value="" onChange={e => history.choose(records.find(r => r.id === e.target.value))}>
      <option value="" disabled>{records.length ? "最近用過 · 選一筆帶回版本" : "還沒有比對紀錄"}</option>
      {records.map(r => <option key={r.id} value={r.id}>{title(r)}{r.aHandle || r.bHandle ? " · 可重讀" : ""}</option>)}
    </select>
    <Button variant="outline" disabled={disabled || !records.length} onClick={() => setManage(true)}>整理</Button>
    <Dialog open={manage} onOpenChange={open => { setManage(open); setRemove(undefined); }}>
      <DialogContent className="rp-dialog"><DialogHeader><DialogTitle>整理比對紀錄</DialogTitle>
        <DialogDescription>這個帳號在此瀏覽器最多保留 30 筆。刪除紀錄只會移除捷徑與資料夾授權記錄，比對結果和回覆會保留。</DialogDescription></DialogHeader>
        {remove === "*" || selected ? <><p>確定要刪除{remove === "*" ? "全部紀錄" : "「" + title(selected) + "」"}？</p>
          <div className="ac-row"><Button variant="outline" onClick={() => setRemove(undefined)}>取消</Button><Button variant="destructive" disabled={disabled} onClick={erase}>確定刪除</Button></div></>
          : <><div className="rp-records">{records.map(r => <div className="ac-row" key={r.id}><span>{title(r)}</span>
            <Button variant="ghost" aria-label={"刪除 " + title(r)} onClick={() => setRemove(r.id)}><Trash2 /></Button></div>)}</div>
            {!records.length && <p>還沒有比對紀錄</p>}
            <div className="ac-row"><Button variant="outline" disabled={!records.length} onClick={() => setRemove("*")}>全部清除</Button>
              <Button onClick={() => setManage(false)}>完成</Button></div></>}
        {error && <p role="alert">{error}</p>}
      </DialogContent>
    </Dialog>
    <Dialog open={!!history.prompt} onOpenChange={open => { if (!open) history.dismiss(); }}>
      <DialogContent className="rp-dialog"><DialogHeader><DialogTitle>重新讀取原資料夾</DialogTitle>
        <DialogDescription>{history.prompt && title(history.prompt.record)}。{history.prompt?.repeat ? "設定已儲存。若檔案與上次相同，讀取後會自動重新比對。" : "讀取後可逐項確認檔案。"}</DialogDescription></DialogHeader>
        <div className="ac-row"><Button variant="outline" onClick={history.dismiss}>重新選檔</Button>
          <Button pending={history.reading} disabled={disabled} onClick={() => void history.allow()}>允許讀取</Button></div>
      </DialogContent>
    </Dialog>
  </div>;
}
