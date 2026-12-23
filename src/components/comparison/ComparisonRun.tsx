import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { CheckCircle2, Circle, CircleDot, Square } from "lucide-react";
import type { RunProgress } from "./runPresentation";

const steps = ["讀檔與跑規則", "PDF 報告", "標註線路圖", "檢視器資料", "Excel 追蹤表與存檔"];
function clock(seconds: number) {
  const sec = Math.max(0, Math.round(seconds));
  return sec < 60 ? sec + " 秒" : Math.floor(sec / 60) + " 分 " + String(sec % 60).padStart(2, "0") + " 秒";
}

export function ComparisonRun({ name, single, progress, started, cancel, hidden }: {
  name: string; single: boolean; progress: RunProgress; started: number; cancel: () => void; hidden?: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  const [times, setTimes] = useState<Record<number, number>>({ 1: started });
  const detail = typeof progress === "object" ? progress : null;
  const step = detail?.step;
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (step) setTimes(previous => previous[step] ? previous : { ...previous, [step]: Date.now() });
  }, [step]);
  const elapsed = (now - started) / 1000;
  const pages = detail?.sides?.reduce((sum, side) => sum + side.pages, 0) ?? 0;
  const estimate = pages ? Math.max(1, Math.round(pages * .9)) : 20;
  if (hidden) return null;
  return <section className="comparison-section ac-running">
    <div className="ac-row"><h2>{single ? "正在檢查單板" : "正在比對"} {name}</h2>
      <Button variant="outline" title="停止這次比對；已選的檔案會留著，可以再開始" onClick={cancel}><Square />取消</Button></div>
    <div className="ac-row"><progress max={100} value={detail?.percent} aria-label="總進度" />{detail && <b>{detail.percent}%</b>}</div>
    <div className="ac-row ac-muted"><span>已用 {clock(elapsed)}</span>
      {detail && detail.percent < 100 && <span>{elapsed > estimate ? "超過原預估，仍在處理中" : "預估共約 " + clock(estimate)}</span>}</div>
    <p role="status">{typeof progress === "string" ? progress : progress.message}</p>
    {detail && !single && <ol>{steps.map((label, index) => {
      const n = index + 1;
      const current = n === step;
      const past = n < step || detail.percent === 100;
      const finish = Object.values(times).find(t => t > times[n]) ?? now;
      const Icon = past ? CheckCircle2 : current ? CircleDot : Circle;
      return <li key={label} aria-current={current ? "step" : undefined}>
        <div className="ac-row"><Icon size={16} /><span className="flex-1">{n} {label}</span>
          {times[n] ? clock((finish - times[n]) / 1000) : ""}</div>
        {n === 3 && current && detail.sides?.map(side => <div className="ac-row rp-side" key={side.label}>
          {side.label} {side.phase === "read" ? "讀取文字" : side.phase === "check" ? "畫框與核對" : side.phase} {side.page}／{side.pages} 頁
          <progress aria-label={side.label} max={side.pages || 1} value={side.page} />
        </div>)}
      </li>;
    })}</ol>}
    {detail && single && detail.sides?.map(side => <div key={side.label} aria-current="step" className="ac-row">
      {side.label} {side.phase === "read" ? "讀取文字" : side.phase === "check" ? "畫框與核對" : side.phase} {side.page}／{side.pages} 頁
      <progress aria-label={side.label} max={side.pages || 1} value={side.page} /></div>)}
    <p className="comparison-help">可以切換 AutoCheck 頁面，比對會繼續。請不要關閉這個瀏覽器分頁。</p>
  </section>;
}
