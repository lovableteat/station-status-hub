import { useState } from "react";
import { Download, FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { downloadLocal } from "../downloads";
import { fillCouponBook, type Book } from "./couponWorkbook";
import { targetLabel } from "./couponModel";

type Props = {
  book: Book;
  cells: Map<string, string[]>;
  assigned: number;
  total: number;
  canEdit: boolean;
};

export default function CouponPreview({book, cells, assigned, total, canEdit}: Props) {
  const [open, setOpen] = useState(false);
  const [separator, setSeparator] = useState("\n");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true); setError("");
    try {
      const {blob,filename} = await fillCouponBook(book, cells, separator);
      downloadLocal(blob,filename,blob.type);
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "無法產生 Excel 副本。");
    } finally { setBusy(false); }
  }
  return <Dialog open={open} onOpenChange={v => { if (!busy) { setOpen(v); setError(""); } }}>
    <DialogTrigger asChild><Button disabled={!canEdit} title={!canEdit ? "先修正上方的指定錯誤（或這個帳號只能檢視）" : "先看每一格會填什麼，再下載填好的 Excel 副本"}><FileSpreadsheet />預覽與匯出</Button></DialogTrigger>
    <DialogContent className="coupon cp-preview max-w-3xl">
      <DialogHeader>
        <DialogTitle>{book.sheetName} · {book.netCol} 欄 Netlist 預覽</DialogTitle>
        <DialogDescription className="break-all">{book.source.name}<br />填入 {cells.size} 格，共 {assigned} 條 Net。保留原始線名、公式與原有內容。</DialogDescription>
      </DialogHeader>
      <label>同一格內的分隔方式
        <select title="同一格有好幾條線名時，要一行一條還是用逗號隔開" value={separator === "\n" ? "lines" : "commas"} onChange={e => setSeparator(e.target.value === "lines" ? "\n" : ",")}>
          <option value="lines">每條一行</option><option value="commas">逗號分隔</option>
        </select>
      </label>
      <div className="cp-cell-list">
        {book.targets.map(t => {
          const nets = cells.get(t.cell);
          return <details key={t.cell}>
            <summary title="展開看這一格會填進的線名"><strong>{targetLabel(t)}</strong>{t.hidden && "（隱藏列）"} <span>{nets?.length ? nets.length+" 條" : t.existing ? "保留原值" : "留白"}</span></summary>
            <p>{t.code}</p><pre>{nets?.join(separator) || t.existing || "沒有指派訊號"}</pre>
          </details>;
        })}
      </div>
      {total > assigned && <p className="cp-warn">還有 {total-assigned} 條未指定或有異常，這次不會寫入。</p>}
      {error && <p role="alert" className="cp-danger">{error}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={busy} title="關閉預覽，回去改指定" onClick={() => setOpen(false)}>返回調整</Button>
        <Button pending={busy} disabled={!canEdit || !cells.size} title={!cells.size ? "還沒有任何一格要填" : "下載填好的 Excel 副本；原檔不會被改"} onClick={save}><Download />下載 Excel 副本（{assigned} 條）</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
