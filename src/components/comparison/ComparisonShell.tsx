import { useState, type ReactNode } from "react";
import { ChevronDown, Download, FolderGit2, LoaderCircle, Menu, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Plus, ToggleRight, TriangleAlert, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle, SheetTrigger, SheetDescription } from "@/components/ui/sheet";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { groups, navTitle, needsRun, pages } from "./comparisonNav";
import { BACKUP_HINT, EXPORT_DISABLED, EXPORT_HINT, EXPORT_ITEM_HINTS, MORE_HINT, PROFILE_HINT, RUN_PICKER_EMPTY, TO_COMPARE_HINT, runPickerHint } from "./comparisonHints";
import type { ComparisonTab } from "./filters";
import type { Artifact, ComparisonSession } from "./types";
import { byCheckTime } from "./reviewTools";
import { inputSummary, type RunProgress } from "./runPresentation";

type Progress = { needReply: number; needReplyFilled: number; fixes: number; childRows: number };
type Props = {
  tab: ComparisonTab; navigate: (tab: ComparisonTab) => void;
  compact: boolean; canEdit: boolean; busy: boolean; running?: RunProgress;
  session: ComparisonSession | null; sessions: ComparisonSession[]; counts: Progress | null;
  title: (item: ComparisonSession) => string; choose: (id: string) => void;
  onNew: () => void; onImport: () => void; onExport: () => void;
  onDownload: (artifact: Artifact) => void; backupNote?: string;
  feedback: ReactNode; tools: ReactNode; children: ReactNode;
  profileName?: string; profileDirty?: boolean;
  bomCount?: number; noBomCount?: number; onBomExport?: () => void;
  bomLink?: ReactNode;
};

function RunPicker({ session, sessions, title, choose, busy }: Pick<Props, "session" | "sessions" | "title" | "choose" | "busy">) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const matches = [...sessions].sort(byCheckTime).filter(item => title(item).toLowerCase().includes(query.toLowerCase().trim()));
  const label = session ? title(session) : "開啟比對結果";
  const hint = !sessions.length ? RUN_PICKER_EMPTY : busy ? "比對處理中，完成後才能切換比對結果" : runPickerHint(sessions.length, session ? title(session) : undefined);
  return <Dialog open={open} onOpenChange={next => { setOpen(next); setQuery(""); }}>
    <DialogTrigger asChild><Button className="ac-picker" variant="outline" aria-label={"已儲存的比對結果，" + label} title={hint} disabled={busy || !sessions.length}><FolderGit2 /><span>{label}</span><ChevronDown /></Button></DialogTrigger>
    <DialogContent className="ac-menu ac-runs">
      <DialogHeader><DialogTitle>已儲存的比對結果</DialogTitle><DialogDescription>依檢查時間由新到舊排列，只列出這個帳號在此瀏覽器儲存的結果。</DialogDescription></DialogHeader>
      <Input aria-label="搜尋已儲存的比對" title="輸入比對名稱、版本或時間，只列出符合的比對結果" placeholder="搜尋比對名稱、版本或時間" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="ac-run-list">{matches.map(item => <Button key={item.id} variant="ghost" aria-pressed={item.id === session?.id} title={item.id === session?.id ? "這份比對結果目前已開著" : "開啟這份比對結果，各頁改成顯示它的內容"} onClick={() => { setOpen(false); setQuery(""); choose(item.id); }}>
        <small>{item.result.mode === "single" ? "單板" : "雙板"}</small><span>{title(item)}</span>
      </Button>)}{!matches.length && <p role="status">沒有符合的比對紀錄</p>}</div>
    </DialogContent>
  </Dialog>;
}

const exportNames: Record<string, string> = { xlsx: "Excel 追蹤表（含回覆）", ctrl_pull: "控制訊號 Excel", pdf: "PDF 報告", schematic: "標註線路圖 B", schematic_a: "標註線路圖 A" };

function InputSummary({ session }: { session: ComparisonSession }) {
  const { lines, alerts } = inputSummary(session.result);
  return <Dialog><DialogTrigger asChild><Button variant="outline" className="ac-summary-trigger" data-warning={!!alerts.length} title={"看這次比對讀進哪些檔案，以及輸入資料的提醒" + (alerts.length ? `（${alerts.length} 項提醒）` : "")} aria-label="輸入摘要">{!!alerts.length && <TriangleAlert />}輸入摘要</Button></DialogTrigger>
    <DialogContent className="ac-menu"><DialogHeader><DialogTitle>輸入摘要</DialogTitle><DialogDescription>{session.projectName}</DialogDescription></DialogHeader>
      {alerts.map((line, index) => <p className="ac-warning" key={index}>{line}</p>)}
      {lines.map((line, index) => <p key={index}>{line}</p>)}
    </DialogContent></Dialog>;
}

function readPreference(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function ComparisonShell(props: Props) {
  const { tab, navigate, compact, session, counts, running, busy, canEdit, children } = props;
  const [sheet, setSheet] = useState(false);
  const [more, setMore] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [preferences, setPreferences] = useState<Record<string, boolean>>({});
  const wideWork = tab === "review" || tab === "diagram";
  const key = wideWork ? "autocheck.nav.canvas" : "autocheck.nav.general";
  const slim = preferences[key] ?? (readPreference(key) ?? String(wideWork)) === "true";
  const toggle = () => {
    setPreferences(old => ({ ...old, [key]: !slim }));
    try { localStorage.setItem(key, String(!slim)); } catch { /* 本頁仍保留選擇 */ }
  };
  const unfilled = counts ? counts.needReply - counts.needReplyFilled : undefined;
  const numbers: Partial<Record<ComparisonTab, number>> = {
    review: session?.result.mode !== "single" ? unfilled : undefined, control: session?.result.ctrlPull?.tables.warn.length,
    bom: props.bomCount, nobom: props.noBomCount,
  };
  const hasResult = !!session || props.sessions.length > 0;
  const navigation = <nav aria-label="比對系統頁面" className="ac-navigation">
    {groups.map(([group, items]) => <div key={group} role="group" aria-label={group}>
      <h3>{group}</h3>
      {items.map(id => {
        const [name, short, Icon] = pages[id];
        const amount = numbers[id];
        const waiting = !hasResult && needsRun.has(id);
        return <Button key={id} variant="ghost" aria-label={name} title={navTitle(id, amount, hasResult)} data-needs-run={waiting || undefined} aria-current={tab === id ? "page" : undefined}
          onClick={() => { setSheet(false); navigate(id); }}><Icon /><span>{name}</span><small>{short}</small>{amount !== undefined && <em>{amount}</em>}</Button>;
      })}
    </div>)}
  </nav>;
  const profile = (props.profileName || "內建設定") + (props.profileDirty ? "（未儲存）" : "");
  const profileButton = <Button variant="ghost" title={PROFILE_HINT} onClick={() => { setMore(false); navigate("rules"); }}><ToggleRight />規則：{profile}</Button>;
  const newButton = <Button disabled={!canEdit || busy} title={!canEdit ? "這個帳號只能檢視，不能開始新比對" : busy ? "比對處理中，完成或取消後才能開新比對" : "清空目前的輸入，開始另一份比對"} onClick={() => { setMore(false); props.onNew(); }}><Plus />新比對</Button>;
  const summary = session && <InputSummary session={session} />;
  const progress = counts && session?.result.mode !== "single" ? <div className="ac-counts" title={"只計 ERROR 和 WARN，不含同根因子項 " + counts.childRows + " 筆。子項仍需個別填寫。"}>
    <span>待審 {counts.needReply}</span><span>已填 {counts.needReplyFilled}</span><strong>未填 {unfilled}</strong><span>修改 {counts.fixes}</span>
  </div> : <span className="ac-muted">{session ? "單板檢查" : "新比對，尚未執行"}</span>;
  const exports = <Popover open={exporting} onOpenChange={setExporting}>
    <PopoverTrigger asChild><Button variant="outline" disabled={!session || busy} aria-label="匯出" title={!session ? EXPORT_DISABLED : busy ? "比對處理中，完成後才能匯出" : EXPORT_HINT}><Download /><span>匯出</span><ChevronDown /></Button></PopoverTrigger>
    <PopoverContent align="end" className="ac-menu ac-exports">
      {session?.result.artifacts.filter(file => exportNames[file.key] || file.mime === "application/pdf").map(file =>
        <Button key={file.key} variant="ghost" title={(EXPORT_ITEM_HINTS[file.key] ?? "下載這份 PDF") + "。檔名：" + file.name} onClick={() => { setExporting(false); props.onDownload(file); }}>
          {file.key === "schematic" && session.result.mode === "single" ? "標註線路圖" : exportNames[file.key] || file.name}
        </Button>)}
      {props.onBomExport && <Button variant="ghost" title={EXPORT_ITEM_HINTS.bom} onClick={() => { setExporting(false); props.onBomExport?.(); }}>BOM 對照 Excel</Button>}
      <Button variant="ghost" title={props.backupNote || "下載 .autocheck.zip：" + BACKUP_HINT} onClick={() => { setExporting(false); props.onExport(); }}>匯出備份</Button>
      {props.backupNote && <p className="ac-warning" data-testid="comparison-backup-paths-note">{props.backupNote}</p>}
    </PopoverContent>
  </Popover>;
  const moreButton = <Dialog open={more} onOpenChange={setMore}>
    <DialogTrigger asChild><Button size="icon" variant="outline" aria-label="更多" title={MORE_HINT} data-testid="comparison-mobile-tools-trigger"><MoreHorizontal /></Button></DialogTrigger>
    <DialogContent className="ac-menu ac-tools" data-testid="comparison-mobile-tools">
      <DialogHeader><DialogTitle>AutoCheck 工具</DialogTitle><DialogDescription>使用說明、備份與處理位置</DialogDescription></DialogHeader>
      {compact && <>{progress}{summary}{profileButton}{newButton}</>}
      {props.tools}
      <Button variant="outline" disabled={!canEdit || busy} title={!canEdit ? "這個帳號只能檢視，不能匯入備份" : busy ? "比對處理中，完成後才能匯入備份" : "選一份 .autocheck.zip，還原裡面的比對結果與回覆"} onClick={() => { setMore(false); props.onImport(); }}><Upload />匯入備份</Button>
    </DialogContent>
  </Dialog>;
  return <div className="ac-shell" data-slim={slim} data-tab={tab}>
    {!compact && <aside>{navigation}<Button variant="ghost" className="ac-collapse" onClick={toggle} aria-label={slim ? "展開選單" : "收合選單"} title={slim ? "展開左邊選單，顯示完整頁名" : "把左邊選單收成只剩圖示，工作區變寬"}>{slim ? <PanelLeftOpen /> : <><PanelLeftClose />收合選單</>}</Button></aside>}
    <div className="ac-work">
      <div className="ac-bar">
        {compact && <div className="ac-mobile-nav">
          <Sheet open={sheet} onOpenChange={setSheet}><SheetTrigger asChild><Button variant="outline" aria-label={"頁面選擇，" + pages[tab][0]} title={"切換到比對系統的其他頁面；目前在「" + pages[tab][0] + "」"}><Menu />{pages[tab][0]}<ChevronDown /></Button></SheetTrigger>
            <SheetContent side="left" className="ac-sheet"><SheetTitle>頁面選擇</SheetTitle><SheetDescription className="sr-only">AutoCheck 分組選單</SheetDescription>{navigation}</SheetContent>
          </Sheet>{props.feedback}{exports}{moreButton}
        </div>}
        <div className="ac-context">
          <RunPicker {...props} />
          {props.bomLink}
          {running !== undefined ? <Button variant="outline" title="回到比對檢查看進度" onClick={() => navigate("compare")}><LoaderCircle className="animate-spin" />比對中 {typeof running === "object" && running.percent + "%"}</Button> : progress}
          {!compact && <>{summary}{profileButton}<div className="ac-spacer" />{props.feedback}{exports}{moreButton}{newButton}</>}
        </div>
      </div>
      <div className="ac-page">{children}</div>
    </div>
  </div>;
}

export function ComparisonEmptyPage({ tab, session, onSetup }: { tab: "bom" | "nobom"; session: ComparisonSession | null; onSetup: () => void }) {
  const [label, , Icon] = pages[tab];
  return <section className="comparison-section comparison-start-empty">
    <Icon /><h2>{label}</h2>
    <p>{!session ? "請先選擇兩版設計與 BOM。" : session.result.mode === "single" ? "單板檢查沒有兩版 BOM 可以對照。" : "這份結果沒有保存逐顆零件的 BOM 對照資料。請提供兩版 BOM，重新比對後可用。原有報表與回覆仍可查看。"}</p>
    <Button title={session ? "回到比對檢查，提供兩版 BOM 後重新比對" : TO_COMPARE_HINT} onClick={onSetup}>{session ? "重新比對" : "前往比對檢查"}</Button>
  </section>;
}
