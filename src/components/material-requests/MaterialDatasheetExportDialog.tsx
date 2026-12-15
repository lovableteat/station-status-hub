import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Download, FileArchive, Folder, Loader2, RotateCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { MaterialWorkbookRecord } from "./materialRequestUtils";
import { downloadBlob } from "./materialRequestExport";
import { buildMaterialDatasheetPlan, exportMaterialDatasheets, type DatasheetExportProgress } from "./materialDatasheetExport";
import type { DatasheetArchiveFormat } from "./materialDatasheetArchive";
import "./materialDatasheetExport.css";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  records: MaterialWorkbookRecord[];
  workspaceName: string;
  loading?: boolean;
  onLoadRecords?: () => Promise<MaterialWorkbookRecord[]>;
}

type ExportResult = Awaited<ReturnType<typeof exportMaterialDatasheets>>;

export default function MaterialDatasheetExportDialog({ open, onOpenChange, records, workspaceName, loading = false, onLoadRecords }: Props) {
  const [loadedRecords, setLoadedRecords] = useState<MaterialWorkbookRecord[] | null>(loading ? null : records);
  const [loadingRecords, setLoadingRecords] = useState(loading);
  const [loadError, setLoadError] = useState("");
  const [format, setFormat] = useState<DatasheetArchiveFormat>("zip");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<DatasheetExportProgress | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [error, setError] = useState("");
  const [cancelled, setCancelled] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const alive = useRef(true);
  const loadRecords = useRef(onLoadRecords);
  const currentRecords = useRef(records);
  loadRecords.current = onLoadRecords;
  currentRecords.current = records;

  useEffect(() => { alive.current = true; return () => { alive.current = false; controller.current?.abort(); }; }, []);
  useEffect(() => {
    if (!open) return;
    if (!loading) { setLoadedRecords(currentRecords.current); setLoadingRecords(false); setLoadError(""); return; }
    let current = true;
    setLoadingRecords(true);
    void loadRecords.current?.().then(all => {
      if (current) { setLoadedRecords(all); setLoadingRecords(false); setLoadError(""); }
    }).catch(failure => {
      if (current) { setLoadingRecords(false); setLoadError(failure instanceof Error ? failure.message : "BOM 載入失敗，請重試。"); }
    });
    return () => { current = false; };
  }, [open, loading]);
  useEffect(() => {
    if (open && !loading && !busy) setLoadedRecords(records);
  }, [open, loading, busy, records]);

  const plan = useMemo(() => loadedRecords ? buildMaterialDatasheetPlan(loadedRecords) : null, [loadedRecords]);
  const example = plan?.groups.find(group => group.partNumber && group.files.length > 0) ?? plan?.groups.find(group => group.files.length > 0);
  const examplePaths = example?.files.slice(0, 2).map(file => file.path) ?? ["0201-011R00/0201-011R00.pdf", "0201-011R00/0201-011R00_02.zip"];

  async function retryLoad() {
    setLoadError(""); setLoadingRecords(true);
    try {
      const all = await loadRecords.current?.();
      if (alive.current && all) setLoadedRecords(all);
    } catch (failure) {
      if (alive.current) setLoadError(failure instanceof Error ? failure.message : "BOM 載入失敗，請重試。");
    } finally { if (alive.current) setLoadingRecords(false); }
  }

  function close(next: boolean) {
    if (!next) controller.current?.abort();
    onOpenChange(next);
  }

  function cancelExport() {
    const request = controller.current;
    if (!request) return;
    controller.current = null;
    request.abort();
    setBusy(false); setProgress(null); setCancelled(true); setError("");
  }

  async function startExport() {
    if (busy || !plan?.fileCount || loadingRecords || loadError) return;
    const request = new AbortController();
    controller.current = request;
    const isCurrent = () => alive.current && controller.current === request;
    setBusy(true); setResult(null); setError(""); setCancelled(false); setProgress(null);
    body.current?.scrollTo({ top: 0 });
    try {
      const exported = await exportMaterialDatasheets({
        plan, format, sourceName: workspaceName, signal: request.signal,
        onProgress: value => { if (isCurrent() && !request.signal.aborted) setProgress(value); },
      });
      if (!isCurrent() || request.signal.aborted) return;
      setResult(exported);
      downloadBlob(exported.blob, exported.fileName);
    } catch (failure) {
      if (!isCurrent()) return;
      if (request.signal.aborted) setCancelled(true);
      else setError(failure instanceof Error ? failure.message : "匯出失敗，請重試。");
    } finally {
      if (controller.current === request) {
        controller.current = null;
        if (alive.current) { setBusy(false); setProgress(null); }
      }
    }
  }

  const stagePercent = Math.max(0, Math.min(100, progress?.percent ?? 0));
  const percent = Math.round(progress?.stage === "compressing" ? 80 + stagePercent * .2 : stagePercent * .8);
  return <Dialog open={open} onOpenChange={close}>
    <DialogContent className="material-datasheet-dialog" data-testid="material-datasheet-dialog">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><FileArchive className="h-5 w-5 text-primary" aria-hidden="true" />匯出全部 Datasheet</DialogTitle>
        <DialogDescription className="material-datasheet-source">{workspaceName}</DialogDescription>
      </DialogHeader>

      <div className="material-datasheet-body" ref={body}>
        <p className="text-sm leading-6 text-muted-foreground">只匯出這份 BOM 中已上傳 Datasheet 的主料與替代料，包含 PDF、Office、圖片、工程檔與壓縮附件，不受搜尋、篩選或分頁影響。</p>
        {busy && <section className="material-datasheet-progress" aria-label="匯出進度" aria-live="polite">
          <div><strong>{progress?.stage === "compressing" ? `正在打包 ${format.toUpperCase()}` : "正在取得 SPEC 檔案"}</strong><span>{percent}%</span></div>
          <Progress value={percent} aria-label="匯出進度" className="h-2" />
          <p>{progress?.stage === "compressing" ? "檔案已取得，正在建立壓縮包…" : `${progress?.completed ?? 0} / ${progress?.total ?? plan?.fileCount ?? 0} 份`}</p>
          {progress?.currentFile && <p className="material-datasheet-current">{progress.currentFile}</p>}
        </section>}

        {result && <section className="material-datasheet-result" data-partial={result.failedCount > 0} role="status">
          {result.failedCount ? <TriangleAlert className="h-5 w-5 shrink-0" aria-hidden="true" /> : <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />}
          <div><strong>{result.failedCount ? result.downloadedCount ? `已打包 ${result.downloadedCount} 份，${result.failedCount} 份未取得` : "附件未取得，已匯出缺件清單" : `已打包 ${result.downloadedCount} 份 SPEC`}</strong><p>已開始下載 {result.fileName}</p>{result.failedCount > 0 && <p>成功檔案已保留；失敗項目列在壓縮包的匯出清單，可重新匯出再試。</p>}</div>
        </section>}
        {cancelled && <p className="text-sm text-muted-foreground" role="status">已取消匯出，可以重新開始。</p>}
        {error && <p className="material-datasheet-notice" role="alert"><TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />{error}</p>}

        {loadingRecords ? <div className="material-datasheet-loading" role="status"><Loader2 className="h-5 w-5 motion-safe:animate-spin" aria-hidden="true" />正在讀取完整 BOM…</div> : loadError ? <div className="material-datasheet-notice" role="alert"><TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" /><div><p>{loadError}</p><Button type="button" variant="outline" size="sm" onClick={() => void retryLoad()} className="mt-3 gap-2"><RotateCw className="h-4 w-4" aria-hidden="true" />重新載入</Button></div></div> : plan && <>
          <dl className="material-datasheet-summary">
            <div><dt>有 Datasheet 的料件</dt><dd>{plan.groups.length.toLocaleString()}</dd></div>
            <div><dt>Pega 料號</dt><dd>{plan.partCount.toLocaleString()}</dd></div>
            <div><dt>SPEC 檔案</dt><dd>{plan.fileCount.toLocaleString()}</dd></div>
          </dl>

          <fieldset disabled={busy} className="material-datasheet-format">
            <legend>壓縮格式</legend>
            <RadioGroup value={format} onValueChange={value => setFormat(value as DatasheetArchiveFormat)} className="material-datasheet-format-options" aria-label="壓縮格式" disabled={busy}>
              <label className="material-datasheet-format-option" data-selected={format === "zip"} htmlFor="datasheet-format-zip"><RadioGroupItem value="zip" id="datasheet-format-zip" /><span><strong>ZIP</strong><small>Windows、Mac 可直接解壓縮</small></span></label>
              <label className="material-datasheet-format-option" data-selected={format === "7z"} htmlFor="datasheet-format-7z"><RadioGroupItem value="7z" id="datasheet-format-7z" /><span><strong>7z</strong><small>使用 7-Zip 等工具解壓縮</small></span></label>
            </RadioGroup>
          </fieldset>

          <section className="material-datasheet-example" aria-label="資料夾與檔案命名">
            <h3><Folder className="h-4 w-4 text-primary" aria-hidden="true" />每個 Pega 實體料號一個資料夾</h3>
            <div className="material-datasheet-paths">{examplePaths.map(path => <code key={path}>{path}</code>)}</div>
            <p>檔名使用 Pega 料號並保留原副檔名；同料號多份附件加上 _02、_03。同料號、同一附件只收一份。</p>
          </section>

          {plan.missingSpecCount > 0 && <p className="text-xs leading-6 text-muted-foreground">已略過 {plan.missingSpecCount.toLocaleString()} 個沒有 Datasheet 的料件。</p>}
          {plan.missingPartNumberCount > 0 && <p className="material-datasheet-missing"><TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" /><span>{plan.missingPartNumberCount.toLocaleString()} 種有 Datasheet 的料件尚無 Pega 實體料號，附件依廠商料號放在「未編料」資料夾。</span></p>}
          {!plan.fileCount && <p className="material-datasheet-empty" role="status">目前這份 BOM 尚未上傳可匯出的 SPEC 檔案。</p>}
        </>}

      </div>

      <DialogFooter className="material-datasheet-footer">
        {busy ? <Button type="button" variant="outline" onClick={cancelExport}>取消匯出</Button> : <>
          <Button type="button" variant="outline" onClick={() => close(false)}>關閉</Button>
          {result && <Button type="button" variant="outline" onClick={() => downloadBlob(result.blob, result.fileName)}><Download className="mr-1.5 h-4 w-4" aria-hidden="true" />再次下載</Button>}
          <Button type="button" onClick={() => void startExport()} disabled={loadingRecords || !!loadError || !plan?.fileCount}><FileArchive className="mr-1.5 h-4 w-4" aria-hidden="true" />{result ? `重新匯出 ${format.toUpperCase()}` : `匯出 ${format.toUpperCase()}`}</Button>
        </>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
