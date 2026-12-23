import { useState } from "react";
import { ChevronDown, Copy, EyeOff, LockKeyhole } from "lucide-react";
import { assignment, type Plan, type Target } from "./couponModel";

type Props = {plan: Plan; edits: Record<string,string>; cells: Map<string,string[]>};
const dimension = (v: string) => !v || /^n\/?a$/i.test(v) ? "—" : Number.isFinite(Number(v)) ? Number(Number(v).toFixed(6)).toString() : v;

export default function CouponGuide({plan,edits,cells}: Props) {
  const [copied, setCopied] = useState("");
  const [failed, setFailed] = useState("");
  function explain(t: Target) {
    if (t.existing) return "保留原有內容";
    const assigned = plan.rows.filter(r => assignment(r,edits) === t.cell);
    if (assigned.length) {
      const labels = Array.from(new Set(assigned.map(r => r.group))).join("、");
      const manual = assigned.some(r => r.suggested !== t.cell);
      const count = assigned.every(r => r.signals.length === 2) ? " · "+assigned.length+" 對" : "";
      return (manual ? "手動指定 · " : "") + labels + count;
    }
    if (t.hidden) return "Excel 已隱藏，僅手動指定";
    if (t.note) return t.note;
    const same = plan.rows.filter(r => r.impedance && r.impedance === t.impedance && !r.issues.length);
    if (!same.length) {
      if (plan.rows.some(r => r.impedance === t.impedance)) return "相同阻抗的訊號有異常，請核對 PDF";
      return t.impedance.endsWith("_T-BO") ? "線名未標示 T-BO，請核對線寬與線距" : "未找到相符的線名";
    }
    const routes = Array.from(new Set(same.map(r => assignment(r,edits)).filter(Boolean)));
    const unassigned = same.filter(r => !assignment(r,edits));
    if (!unassigned.length) return "同阻抗訊號已分配至 "+routes.join("、");
    const labels = Array.from(new Set(unassigned.map(r => r.group))).join("、");
    if (unassigned.some(r => r.kind === t.kind)) return labels + " 待指定";
    return labels + " 用途不同，未自動填入";
  }
  async function copy(t: Target) {
    setCopied(""); setFailed("");
    try {
      await navigator.clipboard.writeText(cells.get(t.cell)!.join("\n"));
      setCopied(t.cell);
    } catch { setFailed(t.cell); }
  }
  return <div className="cp-guide">
    <div className="cp-columns" aria-hidden><span>格號</span><span>測試規則</span><span>配對結果</span><span>寫入</span></div>
    <div className="cp-rules">
      {plan.targets.map(t => {
        const names = cells.get(t.cell);
        const layers = t.geometry ?? [];
        return <details key={t.cell}>
          <summary className="cp-columns" data-filled={!!names} title="展開看這一列的完整規則、線寬線距與要填的線名">
            <code>{t.cell}</code>
            <strong>{t.kind === "loss" ? "插入損耗" : "阻抗"} {t.impedance ? t.impedance+"Ω" : "待確認"}
              {t.hidden && <EyeOff aria-label="隱藏列" />}{!!t.existing && <LockKeyhole aria-label="保留原值" />}
            </strong>
            <span className="cp-reason">{explain(t)}</span>
            <b>{names ? names.length+" 條" : t.existing ? "保留" : "留白"}</b>
            <ChevronDown />
          </summary>
          <div className="cp-expanded">
            <div className="cp-code"><code>{t.code}</code>
              {!!names && <button title="把這一格要填的線名複製起來，可以直接貼進 Excel" onClick={() => copy(t)}><Copy />{copied === t.cell ? "已複製" : "複製整格"}</button>}
            </div>
            {t.hidden && <p className="cp-warn">匯出副本會保留 Excel 的隱藏設定。</p>}
            {t.note && <p className="cp-warn">{t.note}，請先核對此列規格。</p>}
            {layers.length > 0 && <table aria-label={t.cell+" 線寬與線距"}>
              <thead><tr><th>層別</th><th>線寬</th><th>差分線距</th><th>單位</th></tr></thead>
              <tbody>{layers.map(d => <tr key={d.layer}><td>{d.layer}</td><td>{dimension(d.width)}</td><td>{dimension(d.gap)}</td><td>{d.unit || "—"}</td></tr>)}</tbody>
            </table>}
            {failed === t.cell && <p role="alert">請選取下方線名手動複製。</p>}
            {(names || t.existing) && <pre>{names?.join("\n") || t.existing}</pre>}
          </div>
        </details>;
      })}
    </div>
    <p>展開格號查看規格與線名。匯出只填入已指定的 Netlist 空格。</p>
  </div>;
}
