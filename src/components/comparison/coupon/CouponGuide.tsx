import { useState } from "react";
import { Copy, FileSpreadsheet } from "lucide-react";
import { assignment, targetLabel, type Plan, type Target } from "./couponModel";

type Props = {plan: Plan; edits: Record<string,string>; cells: Map<string,string[]>};
export default function CouponGuide({plan,edits,cells}: Props) {
  const [copied, setCopied] = useState("");
  const [failed, setFailed] = useState("");
  function explain(t: Target) {
    if (t.existing) return "這格已有內容，匯出時會保留。";
    const assigned = plan.rows.filter(r => assignment(r,edits) === t.cell);
    if (assigned.length) {
      const labels = Array.from(new Set(assigned.map(r => r.group))).join("、");
      const manual = assigned.some(r => r.suggested !== t.cell);
      const count = assigned.every(r => r.signals.length === 2) ? assigned.length+" 對，DP 和 DN 都填入。" : "每條線名都填入。";
      return (manual ? "含手動指定的 " : "填入 ") + labels + "，" + count;
    }
    const same = plan.rows.filter(r => r.impedance && r.impedance === t.impedance && !r.issues.length);
    if (!same.length) {
      if (plan.rows.some(r => r.impedance === t.impedance)) return "相同阻抗的訊號有異常，請先核對 PDF。";
      return t.impedance.endsWith("_T-BO") ? "找不到 T-BO 專用線，與一般 "+t.impedance.split("_")[0]+"Ω 分開處理。" : "找不到符合的線名，請確認是否需要這組測試線。";
    }
    const routes = Array.from(new Set(same.map(r => assignment(r,edits)).filter(Boolean)));
    const unassigned = same.filter(r => !assignment(r,edits));
    if (!unassigned.length) return "同阻抗訊號已指定到 "+routes.join("、")+"，這格不重複填。";
    const labels = Array.from(new Set(unassigned.map(r => r.group))).join("、");
    if (unassigned.some(r => r.kind === t.kind)) return labels + " 尚未指定，請確認 BusCode 後選擇欄位。";
    return labels + " 的測試用途不同。確認可以共用後，才在「整組指定」選 "+t.cell+"。";
  }
  async function copy(t: Target) {
    setCopied(""); setFailed("");
    try {
      await navigator.clipboard.writeText(cells.get(t.cell)!.join("\n"));
      setCopied(t.cell);
    } catch { setFailed(t.cell); }
  }
  return <div className="cp-guide">
    <p><FileSpreadsheet />只填 Physical Rule 的 Netlist 欄。展開格號看完整線名，匯出會直接填好副本。</p>
    <div>
      {plan.targets.map(t => {
        const names = cells.get(t.cell);
        return <details key={t.cell}>
          <summary>
            <strong>{targetLabel(t)}</strong>
            <b className={names ? "cp-done" : ""}>{names ? names.length+" 條" : t.existing ? "保留" : "留白"}</b>
            <p>{explain(t)}</p>
          </summary>
          <div className="cp-code"><code>{t.code}</code>
            {!!names && <button onClick={() => copy(t)}><Copy />{copied === t.cell ? "已複製" : "複製整格"}</button>}
          </div>
          {failed === t.cell && <p role="alert">請選取下方線名手動複製。</p>}
          {(names || t.existing) && <pre>{names?.join("\n") || t.existing}</pre>}
        </details>;
      })}
    </div>
  </div>;
}
