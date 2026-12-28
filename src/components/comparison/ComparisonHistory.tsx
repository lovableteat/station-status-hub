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
    <History aria-hidden="true" size={16} /><label htmlFor="rp-history">選檔紀錄</label>
    <select id="rp-history" title={!records.length ? "可帶回之前比對過的版本名稱與資料夾；目前還沒有紀錄，比對一次後才能選" : "重新使用之前比對過的版本名稱與資料夾；瀏覽器允許時可直接重讀原資料夾"} disabled={disabled || !records.length} value="" onChange={e => history.choose(records.find(r => r.id === e.target.value))}>
      <option value="" disabled>{records.length ? "選一筆，帶回當時的版本與資料夾" : "還沒有紀錄，比對一次後會出現在這裡"}</option>
      {records.map(r => <option key={r.id} value={r.id}>{title(r)}{r.aHandle || r.bHandle ? " · 可重讀" : ""}</option>)}
    </select>
    <Button variant="outline" disabled={disabled || !records.length} title={!records.length ? "還沒有紀錄可以整理" : "刪除不需要的紀錄。只移除捷徑，比對結果與回覆都保留"} onClick={() => setManage(true)}>整理</Button>
    <Dialog open={manage} onOpenChange={open => { setManage(open); setRemove(undefined); }}>
      <DialogContent className="rp-dialog"><DialogHeader><DialogTitle>整理選檔紀錄</DialogTitle>
        <DialogDescription>這裡只列最近 30 筆選檔捷徑。歷次結果請從上方「已儲存的比對結果」開啟。刪除紀錄只會移除捷徑與資料夾授權記錄，比對結果和回覆會保留。</DialogDescription></DialogHeader>
        {remove === "*" || selected ? <><p>確定要刪除{remove === "*" ? "全部紀錄" : "「" + title(selected) + "」"}？</p>
          <div className="ac-row"><Button variant="outline" title="不刪除，回到紀錄清單" onClick={() => setRemove(undefined)}>取消</Button><Button variant="destructive" disabled={disabled} title="刪除這些紀錄捷徑；比對結果與回覆不會被刪" onClick={erase}>確定刪除</Button></div></>
          : <><div className="rp-records">{records.map(r => <div className="ac-row" key={r.id}><span>{title(r)}</span>
            <Button variant="ghost" aria-label={"刪除 " + title(r)} title="刪除這筆紀錄捷徑，刪除前會再確認一次" onClick={() => setRemove(r.id)}><Trash2 /></Button></div>)}</div>
            {!records.length && <p>還沒有選檔紀錄</p>}
            <div className="ac-row"><Button variant="outline" disabled={!records.length} title="刪除全部紀錄捷徑，刪除前會再確認一次" onClick={() => setRemove("*")}>全部清除</Button>
              <Button title="關閉整理視窗" onClick={() => setManage(false)}>完成</Button></div></>}
        {error && <p role="alert">{error}</p>}
      </DialogContent>
    </Dialog>
    <Dialog open={!!history.prompt} onOpenChange={open => { if (!open) history.dismiss(); }}>
      <DialogContent className="rp-dialog"><DialogHeader><DialogTitle>重新讀取原資料夾</DialogTitle>
        <DialogDescription>{history.prompt && title(history.prompt.record)}。{history.prompt?.repeat ? "若檔案與上次相同，讀取後會自動重新比對。" : "讀取後可逐項確認檔案。"}</DialogDescription></DialogHeader>
        <div className="ac-row"><Button variant="outline" title="不讀原資料夾，自己重新選這兩版的檔案" onClick={history.dismiss}>重新選檔</Button>
          <Button pending={history.reading} disabled={disabled} title="讓瀏覽器重新讀取上次的資料夾，帶回當時的檔案" onClick={() => void history.allow()}>允許讀取</Button></div>
      </DialogContent>
    </Dialog>
  </div>;
}
