import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Square } from "lucide-react";
import type { RunProgress } from "./runPresentation";

const steps = ["讀檔與跑規則", "PDF 報告", "標註線路圖", "檢視器資料", "Excel 追蹤表與存檔"];
export function ComparisonRun({ name, single, progress, started, cancel }: {
  name: string; single: boolean; progress: RunProgress; started: number; cancel: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const detail = typeof progress === "object" ? progress : null;
  return <section className="comparison-section ac-running">
    <div className="ac-row"><h2>{single ? "正在檢查單板" : "正在比對"} {name}</h2>
      <Button variant="outline" onClick={cancel}><Square />取消</Button></div>
    <div className="ac-row"><progress max={100} value={detail?.percent} aria-label="總進度" />{detail && <b>{detail.percent}%</b>}</div>
    <div className="ac-row"><p role="status">{typeof progress === "string" ? progress : progress.message}</p>
      <span>已用 {Math.max(0, Math.floor((now - started) / 1000))} 秒</span></div>
    {detail && <ol>{steps.map((label, index) => <li key={label} aria-current={index + 1 === detail.step ? "step" : undefined}>
      {index + 1} {label} {index + 1 < detail.step ? "已完成" : index + 1 === detail.step ? "處理中" : ""}
      {index === 2 && detail.sides?.map(side => <div className="ac-row" key={side.label}>
        {side.label} {side.phase} {side.page}／{side.pages} 頁<progress aria-label={side.label} max={side.pages || 1} value={side.page} />
      </div>)}
    </li>)}</ol>}
    <p className="comparison-help">可以切換 AutoCheck 頁面，比對會繼續。請不要關閉這個瀏覽器分頁。</p>
  </section>;
}
