import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { DnpWarning } from "./dnpGrowth";

export function DnpGrowthDialog({ warnings, finish }: { warnings: DnpWarning[]; finish: (confirmed: boolean) => void }) {
  const [agreed, setAgreed] = useState(false);
  const id = useId();
  return <Dialog open onOpenChange={open => { if (!open) finish(false); }}>
    <DialogContent className="gap-4 sm:gap-5 [overflow-wrap:anywhere]">
      <DialogHeader>
        <DialogTitle>確認新增的不上件零件</DialogTitle>
        <DialogDescription>自訂寫法會讓更多零件判定為不上件。請核對位號，確認後才會開始比對。</DialogDescription>
      </DialogHeader>
      <div className="min-w-0 space-y-3 text-sm">
        {warnings.map(item => <section key={item.side} className="space-y-1 rounded-xl border bg-muted/30 p-3">
          <h3 className="font-semibold">{item.side} 版 · {item.label} · {item.sku || "未指定 SKU"}</h3>
          <p>內建 {item.default} 顆 → 自訂 {item.now} 顆 <strong className="text-amber-400">（多 {item.now - item.default} 顆）</strong></p>
          <p>新增寫法：{item.added.join("、")}</p>
          <details>
            <summary className="cursor-pointer py-2 text-primary">查看 {item.side} 版新增的不上件位號（{item.more.length} 顆）</summary>
            <p className="max-h-36 overflow-auto leading-relaxed" tabIndex={0}>{item.more.join("、")}</p>
          </details>
        </section>)}
      </div>
      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
        <Checkbox id={id} checked={agreed} onCheckedChange={value => setAgreed(value === true)} />
        我已核對位號，確認這些零件不上件。
      </label>
      <DialogFooter>
        <Button variant="outline" onClick={() => finish(false)}>返回檢查</Button>
        <Button disabled={!agreed} onClick={() => finish(true)}>套用清單並比對</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
