import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, Cloud, CloudUpload, Copy, Download, FolderGit2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ArchivedRunDetail } from "./ArchivedRunDetail";
import { RUN_PICKER_EMPTY, runPickerHint } from "./comparisonHints";
import { downloadLocal } from "./downloads";
import { runToken } from "./filters";
import { byCheckTime, checkTimeLabel } from "./reviewTools";
import type { RunSummary } from "./runArchive";
import { listArchivedRuns, needsArchive, openArchivedRun, saveArchivedRun } from "./runArchiveStore";
import { downloadReport } from "./runReportFiles";
import { syncEnabledFor } from "./storage";
import type { ComparisonSession } from "./types";

type Props = {
  owner?: string; canEdit: boolean; busy: boolean;
  session: ComparisonSession | null; sessions: ComparisonSession[];
  title: (item: ComparisonSession) => string; choose: (id: string) => void;
};
type Detail = Awaited<ReturnType<typeof openArchivedRun>>;

// Process one archive at a time. A changed reply during a transfer is picked up
// by the next pass. Failed uploads stay local until retry, reconnect or remount.
function useRunSync(owner: string, sessions: ComparisonSession[]) {
  const [attempt, setAttempt] = useState(0);
  const [revision, refresh] = useState(0);
  const [phase, setPhase] = useState("");
  const failures = useRef(new Map<string, string>());
  const writing = useRef(false);
  function retry() { failures.current.clear(); setAttempt(i => i + 1); }
  useEffect(() => {
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  const pending = owner ? sessions.filter(s => syncEnabledFor(owner, s) && needsArchive(owner, s)) : [];
  const next = pending.find(s => failures.current.get(s.id) !== s.savedAt);
  useEffect(() => {
    if (!owner || !next || writing.current) return;
    writing.current = true;
    setPhase("儲存明細中");
    let reports = false;
    void saveArchivedRun(owner, next, () => { reports = true; setPhase("明細已存，報表上傳中"); })
      .catch(() => {
        failures.current.set(next.id, next.savedAt);
        setPhase(reports ? "明細已存，報表待補傳" : "雲端待補傳");
      }).finally(() => { writing.current = false; refresh(n => n + 1); });
  }, [owner, next, revision, attempt]);
  return { retry, revision, failed: pending.length > 0 && !next, pending: pending.length, phase };
}

export function RunPicker({ owner = "", canEdit, session, sessions, title, choose, busy }: Props) {
  const [open, setOpen] = useState(false);
  const [location, setLocation] = useState<"local" | "cloud">("local");
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<RunSummary[]>([]);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(false);
  const [selected, select] = useState("");
  const [detail, setDetail] = useState<Detail>();
  const [message, setMessage] = useState("");
  const [downloading, setDownloading] = useState(false);
  const { retry, revision, phase, failed: needsRetry, pending } = useRunSync(canEdit ? owner : "", sessions);
  const code = session && runToken(session.id);
  const synced = owner && session && syncEnabledFor(owner, session) && !needsArchive(owner, session);
  const status = pending ? needsRetry ? "待補傳 " + pending : phase || "待同步" : synced ? "雲端已存" : "";
  useEffect(() => {
    if (!owner || !open) return;
    let active = true;
    setLoading(true);
    void listArchivedRuns(owner).then(items => {
      if (active) { setRemote(items); setFailed(false); }
    }).catch(() => { if (active) setFailed(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, owner, reload, revision]);
  useEffect(() => {
    setDetail(undefined); setMessage("");
    if (!owner || !selected) return;
    let active = true;
    void openArchivedRun(owner, selected).then(item => { if (active) setDetail(item); })
      .catch(() => { if (active) setMessage("讀取失敗，請返回清單再試一次。"); });
    return () => { active = false; };
  }, [owner, selected, revision]);
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setMessage("已複製編號 " + value); }
    catch { setMessage("請手動複製編號 " + value); }
  };
  const download = async (item: Detail, file: Detail["files"][number]) => {
    setMessage(""); setDownloading(true);
    try { downloadLocal(await downloadReport(owner, item.runId, file), file.name, file.mime); }
    catch { setMessage("下載未完成，請確認連線後再試一次。"); }
    finally { setDownloading(false); }
  };
  const label = session ? title(session) : "開啟比對結果";
  const hint = busy ? "處理完成後才能切換比對結果" : owner ? "依紀錄編號、版本或日期開啟本機與私人雲端結果" : !sessions.length ? RUN_PICKER_EMPTY : runPickerHint(sessions.length, session ? title(session) : undefined);
  const matches = (value: string) => value.toLowerCase().includes(query.toLowerCase().trim());
  const local = [...sessions].sort(byCheckTime).filter(s => matches(title(s) + " " + runToken(s.id)));
  const cloud = remote.filter(s => matches([s.run_code, s.project_name, s.label_a, s.label_b, checkTimeLabel(s.generated)].join(" ")));
  return <Dialog open={open} onOpenChange={value => { setOpen(value); setLocation(sessions.length ? "local" : "cloud"); setQuery(""); select(""); setMessage(""); }}>
    <DialogTrigger asChild><Button className="ac-picker" variant="outline" aria-label={"已儲存的比對結果，" + label + " " + status} title={hint + (code ? " · " + code : "")} disabled={busy || (!owner && !sessions.length)}>
      <FolderGit2 /><span>{label}</span>{status && <small role="status" className={needsRetry ? "text-amber-500" : "text-primary"}>{status}</small>}<ChevronDown />
    </Button></DialogTrigger>
    <DialogContent className="ac-menu ac-runs sm:max-w-2xl">
      <DialogHeader><DialogTitle>{selected ? "雲端比對明細" : "已儲存的比對結果"}</DialogTitle>
        <DialogDescription>{selected ? detail ? detail.session.projectName + " · " + checkTimeLabel(detail.session.result.meta.generated) : selected
          : owner ? "本機可接續審查。私人雲端可跨裝置查看明細和下載原始報表。" : "依檢查時間由新到舊排列，只列出這個帳號在此瀏覽器儲存的結果。"}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap items-center gap-2">
        {selected && <Button variant="outline" size="sm" title="返回已儲存的比對結果" onClick={() => select("")}><ArrowLeft />返回清單</Button>}
        {(selected || code) && <Button variant="outline" size="sm" title="複製這次比對的紀錄編號" onClick={() => void copy(selected || code!)}><Copy />複製編號 {selected || code}</Button>}
        {!selected && !!pending && <span role="status">{needsRetry ? "雲端待補傳" : phase} · {pending} 筆</span>}
        {!selected && (needsRetry || failed) && <Button variant="outline" size="sm" title="重新連線並補傳尚未儲存的紀錄" onClick={() => { retry(); setReload(n => n + 1); }}><CloudUpload />重試</Button>}
      </div>
      {message && <p role="status">{message}</p>}
      {selected ? detail ? <>
        {!detail.ready && <p className="ac-warning">報表尚未存完，請在原瀏覽器連線補傳。</p>}
        {detail.ready && <div className="grid gap-1">{detail.files.map(file => <Button key={file.key} className="h-auto min-h-10 justify-start whitespace-normal text-left" variant="outline" title={"下載原始報表 " + file.name} disabled={downloading} onClick={() => void download(detail, file)}><Download />{file.name}</Button>)}</div>}
        <ArchivedRunDetail session={detail.session} />
      </> : !message && <p role="status">正在讀取雲端紀錄…</p> : <>
        <Input aria-label="搜尋已儲存的比對" title="搜尋編號、比對名稱、版本或時間" placeholder="搜尋編號、比對名稱、版本或時間" value={query} onChange={event => setQuery(event.target.value)} />
        {query && <Button title="清除搜尋" className="justify-self-start" variant="outline" size="sm" onClick={() => setQuery("")}>搜尋「{query}」 × 全部清除</Button>}
        {owner && <div className="flex gap-2">
          <Button variant={location === "local" ? "secondary" : "outline"} aria-pressed={location === "local"} title="接續此瀏覽器的比對與審查" onClick={() => setLocation("local")}>此瀏覽器 · {local.length}</Button>
          <Button variant={location === "cloud" ? "secondary" : "outline"} aria-pressed={location === "cloud"} title="查看私人雲端紀錄" onClick={() => setLocation("cloud")}><Cloud />私人雲端 · {cloud.length}</Button>
        </div>}
        <div key={location} className="ac-run-list">
          {(!owner || location === "local") && <>
          {local.map(item => <Button key={item.id} variant="ghost" aria-pressed={item.id === session?.id} title="開啟這份本機比對結果" onClick={() => { setOpen(false); setQuery(""); choose(item.id); }}>
            <small>{item.result.mode === "single" ? "單板" : "雙板"}</small><span>{title(item)}</span>
          </Button>)}
          {!local.length && <p role="status">沒有符合的比對紀錄</p>}
          </>}
          {owner && location === "cloud" && <>
            {failed && <p className="ac-warning">雲端清單讀取失敗，本機結果仍可開啟。</p>}
            {loading && <p role="status">正在讀取雲端清單…</p>}
            {!loading && !failed && !cloud.length && <p>沒有符合的雲端紀錄</p>}
            {cloud.map(item => <Button key={item.run_id} variant="ghost" title="查看雲端明細和原始報表" onClick={() => select(item.run_code)}>
              <small>{item.mode === "single" ? "單板" : "雙板"}</small>
              <span><strong>{item.project_name}</strong> · {item.mode === "compare" && item.label_a + " → "}{item.label_b} · 待核對 {item.issue_count}{item.partial && " · 部分結果"}{!item.reports_ready && " · 報表待補傳"}
                <br />{checkTimeLabel(item.generated)} · {item.run_code}</span>
            </Button>)}
          </>}
        </div>
      </>}
    </DialogContent>
  </Dialog>;
}
