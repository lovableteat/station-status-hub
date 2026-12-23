import { useEffect, useState } from "react";
import { Laptop, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { engineHost, mixedContentProblem, normalizeEngineUrl, type EngineMode, type EngineSettings } from "./engineSettings";
import { checkEngineServer } from "./runtime";

type Status = { tone: "ok" | "error" | "busy"; text: string } | null;

/** The badge beside the tabs: shows where comparisons run and opens the dialog that changes it. */
export function EngineSettingsControl({ settings, onChange, disabled, canRecordFailures }: { canRecordFailures: boolean; settings: EngineSettings; onChange: (next: EngineSettings) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<EngineMode>(settings.mode);
  const [url, setUrl] = useState(settings.url);
  const [token, setToken] = useState(settings.token);
  const [status, setStatus] = useState<Status>(null);
  useEffect(() => { if (open) { setMode(settings.mode); setUrl(settings.url); setToken(settings.token); setStatus(null); } }, [open, settings]);

  const reachable = (value: string) => { const problem = mixedContentProblem(value); if (problem) throw new Error(problem); return value; };
  const test = async () => {
    try {
      setStatus({ tone: "busy", text: "連線中…" });
      const info = await checkEngineServer({ url: reachable(normalizeEngineUrl(url)), token: token.trim() }, AbortSignal.timeout(8000));
      setStatus({ tone: "ok", text: `連線成功：引擎 ${info.revision}（${info.files} 個檔案）${info.auth === "token" ? "，token 正確" : ""}` });
    } catch (error) { setStatus({ tone: "error", text: error instanceof Error ? error.message : String(error) }); }
  };
  const save = () => {
    try {
      const next: EngineSettings = { mode, url: normalizeEngineUrl(url), token: token.trim() };
      if (next.mode === "server" && !next.url) throw new Error("請填寫伺服器位址");
      if (next.mode === "server") reachable(next.url);
      onChange(next);
      setOpen(false);
    } catch (error) { setStatus({ tone: "error", text: error instanceof Error ? error.message : String(error) }); }
  };
  const label = settings.mode === "server" ? `伺服器處理 · ${engineHost(settings.url)}` : "本機處理";

  return <>
    <Button variant="outline" size="sm" className="comparison-engine-badge" disabled={disabled} title={settings.mode === "server" ? "目前把檔案送到比對伺服器處理；按一下改處理位置" : "目前檔案只在這台電腦的瀏覽器處理；按一下改處理位置"} onClick={() => setOpen(true)}>{settings.mode === "server" ? <Server aria-hidden="true" /> : <Laptop aria-hidden="true" />}{label}</Button>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="comparison-engine-dialog">
      <DialogHeader><DialogTitle>比對在哪裡處理</DialogTitle><DialogDescription>兩種方式用同一套引擎，結果相同；這個設定只存在這台電腦的瀏覽器。</DialogDescription></DialogHeader>
      <div className="comparison-engine-modes" role="radiogroup" aria-label="處理位置">
        <label data-selected={mode === "browser"}><input type="radio" name="comparison-engine-mode" title="檔案不上傳，在這台電腦算" checked={mode === "browser"} onChange={() => setMode("browser")} /><Laptop aria-hidden="true" /><span><strong>在這台電腦的瀏覽器處理</strong><small>首次使用時下載執行套件，工程檔案在本機計算。</small></span></label>
        <label data-selected={mode === "server"}><input type="radio" name="comparison-engine-mode" title="檔案上傳到比對伺服器算，處理完就刪除" checked={mode === "server"} onChange={() => setMode("server")} /><Server aria-hidden="true" /><span><strong>送到比對伺服器處理</strong><small>檔案上傳到伺服器計算，瀏覽器只收結果；伺服器處理完就刪除檔案</small></span></label>
      </div>
      <p className="comparison-help">正式登入且有 AI 對話檢視權限時，兩種處理位置遇到系統執行失敗，都會將檔名及可取得的相關內容預覽送到本站「意見收集」後台。一般選檔提示只顯示在畫面。{canRecordFailures ? "目前帳號會送出這類失敗紀錄，離線時暫存在本機等候重送。" : "目前工作階段的失敗紀錄只顯示在本機。"}</p>
      {mode === "server" && <div className="comparison-engine-fields">
        <div><Label htmlFor="comparison-engine-url">伺服器位址</Label><Input id="comparison-engine-url" title="比對伺服器的網址，向管理員索取" placeholder="http://autocheck.company.local:8000" value={url} autoComplete="off" spellCheck={false} onChange={event => setUrl(event.target.value)} /></div>
        <div><Label htmlFor="comparison-engine-token">API token（伺服器有設定才需要）</Label><Input id="comparison-engine-token" title="伺服器有設定通行碼時才要填" type="password" value={token} autoComplete="off" onChange={event => setToken(event.target.value)} /></div>
        <div className="comparison-engine-actions"><Button variant="outline" disabled={!url.trim() || status?.tone === "busy"} title={!url.trim() ? "先填伺服器位址" : "試連一次伺服器，確認位址與 token 正確"} onClick={() => void test()}>測試連線</Button>{status && <p role="status" data-tone={status.tone}>{status.text}</p>}</div>
      </div>}
      {mode === "browser" && status && <p role="status" data-tone={status.tone}>{status.text}</p>}
      <div className="comparison-engine-footer"><Button variant="ghost" title="關閉視窗，不改處理位置" onClick={() => setOpen(false)}>取消</Button><Button title="存起來，之後的比對用這個處理位置" onClick={save}>儲存設定</Button></div>
    </DialogContent></Dialog>
  </>;
}
