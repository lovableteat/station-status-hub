import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, ClipboardPaste, Download, FileText, ImagePlus, Loader2, MessageSquarePlus, Paperclip, Plus, RotateCcw, Search, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useIsCompactLayout } from "@/hooks/use-mobile";
import {
  addMaterialQuestionReply, createMaterialQuestion, EMPTY_MATERIAL_QUESTION_FILTERS, filterMaterialQuestions, formatMaterialQuestionTime,
  isMaterialQuestionImage, MATERIAL_QUESTION_MAX_FILES, MATERIAL_QUESTION_MAX_IMAGES, MATERIAL_QUESTION_POINT_MAX, MATERIAL_QUESTION_POINTS_MAX, MATERIAL_QUESTION_REPLY_MAX, MATERIAL_QUESTION_STATUS,
  MATERIAL_QUESTION_STATUS_ORDER, MATERIAL_QUESTION_TITLE_MAX, materialQuestionLink, materialQuestionNotices, materialQuestionProblems, materialQuestionsWaitingFor,
  nameMaterialQuestionScreenshot, reassignMaterialQuestion, setMaterialQuestionClosed,
  type MaterialQuestion, type MaterialQuestionActor, type MaterialQuestionContext, type MaterialQuestionFile, type MaterialQuestionFilters, type MaterialQuestionPerson, type MaterialQuestionStatus,
} from "./materialQuestions";
import { materialQuestionStore, type MaterialQuestionStore } from "./materialQuestionStorage";
import { formatMaterialSpecSize, MATERIAL_SPEC_ACCEPT, validateMaterialSpecFile } from "./materialSpecDocuments";
import "./materialQuestions.css";

const IMAGE_ACCEPT = ".png,.jpg,.jpeg,.webp,.gif,.bmp";
const POLL_MS = 60_000;
const UPLOADS_AT_ONCE = 3;

/** One screenshot or file being added: uploaded at once, so a long form never waits on send. */
interface Attachment { key: string; kind: "image" | "file"; name: string; size: number; status: "uploading" | "done" | "failed"; error?: string; preview?: string; uploaded?: MaterialQuestionFile; file?: File }

/**
 * Screenshots and files of one question or reply: each added file uploads by itself (three at a time), a failure is listed
 * by name with 重試 and never drops the others (AGENTS.md upload rule), and at most 100 of each are taken.
 */
function useAttachments(store: MaterialQuestionStore, questionId: string, uploadedBy: string, initial: MaterialQuestionFile[] = [], initialFiles: MaterialQuestionFile[] = []) {
  const [items, setItems] = useState<Attachment[]>(() => [
    ...initial.map(file => ({ key: file.path, kind: "image" as const, name: file.name, size: file.size, status: "done" as const, uploaded: file })),
    ...initialFiles.map(file => ({ key: file.path, kind: "file" as const, name: file.name, size: file.size, status: "done" as const, uploaded: file })),
  ]);
  const [notice, setNotice] = useState("");
  const queue = useRef<Attachment[]>([]), running = useRef(0), alive = useRef(true), latest = useRef(items);
  latest.current = items;
  useEffect(() => () => { alive.current = false; }, []);
  const pump = useCallback(() => {
    while (running.current < UPLOADS_AT_ONCE && queue.current.length) {
      const item = queue.current.shift()!;
      running.current++;
      void store.upload(questionId, [item.file!], uploadedBy).then(result => {
        if (!alive.current) return;
        const uploaded = result.uploaded[0];
        setItems(current => current.map(entry => entry.key !== item.key ? entry : uploaded ? { ...entry, status: "done", uploaded, file: undefined, error: undefined } : { ...entry, status: "failed", error: result.failures[0]?.error || "上傳失敗，請重試。" }));
      }).catch(error => { if (alive.current) setItems(current => current.map(entry => entry.key === item.key ? { ...entry, status: "failed", error: error instanceof Error ? error.message : "上傳失敗，請重試。" } : entry)); })
        .finally(() => { running.current--; pump(); });
    }
  }, [store, questionId, uploadedBy]);
  const add = useCallback((files: File[], forced?: "image" | "file") => {
    const now = new Date(), skipped: string[] = [], refused: string[] = [], added: Attachment[] = [];
    let images = latest.current.filter(item => item.kind === "image").length, others = latest.current.filter(item => item.kind === "file").length;
    files.forEach((source, index) => {
      const kind = forced ?? (isMaterialQuestionImage(source) ? "image" : "file");
      const name = kind === "image" ? nameMaterialQuestionScreenshot(source, index, now) : source.name;
      const file = name === source.name ? source : new File([source], name, { type: source.type || "image/png" });
      if (kind === "image" && images >= MATERIAL_QUESTION_MAX_IMAGES) { skipped.push(name); return; }
      if (kind === "file" && others >= MATERIAL_QUESTION_MAX_FILES) { skipped.push(name); return; }
      try { validateMaterialSpecFile(file); } catch (error) { refused.push(`${name}（${error instanceof Error ? error.message : "不能上傳"}）`); return; }
      if (kind === "image") images++; else others++;
      added.push({ key: `${now.getTime()}-${index}-${Math.random().toString(36).slice(2)}`, kind, name, size: file.size, status: "uploading", file, ...(kind === "image" ? { preview: URL.createObjectURL(file) } : {}) });
    });
    latest.current = [...latest.current, ...added];
    setItems(latest.current);
    queue.current.push(...added);
    setNotice([skipped.length ? `已達上限（截圖 ${MATERIAL_QUESTION_MAX_IMAGES} 張、檔案 ${MATERIAL_QUESTION_MAX_FILES} 個），沒有加入：${skipped.slice(0, 5).join("、")}${skipped.length > 5 ? ` 等 ${skipped.length} 個` : ""}` : "",
      refused.length ? `沒有加入：${refused.slice(0, 3).join("；")}${refused.length > 3 ? ` 等 ${refused.length} 個` : ""}` : ""].filter(Boolean).join("。"));
    pump();
  }, [pump]);
  const retry = useCallback((key: string) => {
    const item = latest.current.find(entry => entry.key === key);
    if (!item?.file || item.status !== "failed") return;
    const next = { ...item, status: "uploading" as const, error: undefined };
    latest.current = latest.current.map(entry => entry.key === key ? next : entry);
    setItems(latest.current);
    queue.current.push(next);
    pump();
  }, [pump]);
  const remove = useCallback((key: string) => setItems(current => { const item = current.find(entry => entry.key === key); if (item?.preview) URL.revokeObjectURL(item.preview); return current.filter(entry => entry.key !== key); }), []);
  const clear = useCallback(() => setItems(current => { current.forEach(item => item.preview && URL.revokeObjectURL(item.preview)); return []; }), []);
  const done = (kind: "image" | "file") => items.filter(item => item.kind === kind && item.status === "done" && item.uploaded).map(item => item.uploaded!);
  return { items, add, retry, remove, clear, notice, setNotice, uploading: items.some(item => item.status === "uploading"), failed: items.filter(item => item.status === "failed"), images: done("image"), files: done("file") };
}
type Attachments = ReturnType<typeof useAttachments>;

/** The signed address of each stored file, fetched when shown and kept for the window's life. */
function useLinks(store: MaterialQuestionStore) {
  const [links, setLinks] = useState<Record<string, string>>({});
  const asked = useRef(new Set<string>());
  const want = useCallback((paths: string[]) => {
    for (const path of paths) {
      if (asked.current.has(path)) continue;
      asked.current.add(path);
      void store.link(path).then(url => setLinks(current => ({ ...current, [path]: url }))).catch(() => asked.current.delete(path));
    }
  }, [store]);
  return { links, want };
}

const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

/** The screenshots and files being added, with how each upload went. */
function AttachmentTray({ attachments, label }: { attachments: Attachments; label: string }) {
  const compact = useIsCompactLayout();
  const images = attachments.items.filter(item => item.kind === "image"), files = attachments.items.filter(item => item.kind === "file");
  const imageInput = useRef<HTMLInputElement>(null), fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  return <div className="mq-attach">
    <p className="mq-attach-label"><strong>{label}</strong>{attachments.items.length > 0 && <span>{[images.length ? `截圖 ${images.length} 張` : "", files.length ? `檔案 ${files.length} 個` : ""].filter(Boolean).join(" · ")}</span>}</p>
    <div className="mq-tray" data-dragging={dragging || undefined} data-filled={attachments.items.length > 0 || undefined}
      onDragOver={event => { if (carriesFiles(event)) { event.preventDefault(); setDragging(true); } }} onDragLeave={() => setDragging(false)}
      onDrop={event => { if (!carriesFiles(event)) return; event.preventDefault(); setDragging(false); attachments.add(Array.from(event.dataTransfer.files)); }}>
      <div className="mq-tray-head">
        <ClipboardPaste className="mq-tray-icon" aria-hidden="true" />
        <span className="mq-tray-hint"><strong>{dragging ? "放開就加入" : compact ? "用下面的按鈕加入截圖或檔案" : "按 Ctrl+V 貼上截圖，或把檔案拖到這裡"}</strong>
          <small>PDF、DSN、Excel、PPT、Word、7z、zip、rar 等都可以；每個 50 MB 內，截圖最多 {MATERIAL_QUESTION_MAX_IMAGES} 張、檔案最多 {MATERIAL_QUESTION_MAX_FILES} 個</small></span>
        <span className="mq-tray-actions">
          <Button type="button" variant="outline" size="sm" title="從電腦選擇截圖，可以一次選很多張" onClick={() => imageInput.current?.click()}><ImagePlus />選擇截圖</Button>
          <Button type="button" variant="outline" size="sm" title="附上 PDF、DSN、Excel、PPT、Word、7z、zip、rar 等檔案，可以一次選很多個" onClick={() => fileInput.current?.click()}><Paperclip />附加檔案</Button>
        </span>
        <input ref={imageInput} type="file" accept={IMAGE_ACCEPT} multiple hidden onChange={event => { attachments.add(Array.from(event.target.files ?? []), "image"); event.target.value = ""; }} />
        <input ref={fileInput} type="file" accept={MATERIAL_SPEC_ACCEPT} multiple hidden onChange={event => { attachments.add(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
      </div>
      {attachments.notice && <p className="mq-tray-notice" role="status">{attachments.notice}<button type="button" className="mq-link" onClick={() => attachments.setNotice("")}>知道了</button></p>}
      {images.length > 0 && <ul className="mq-thumbs" aria-label={`已加入的截圖 ${images.length} 張`}>
        {images.map(item => <li key={item.key} data-status={item.status} title={item.name}>
          {item.preview ? <img src={item.preview} alt={item.name} /> : <span className="mq-thumb-name"><FileText aria-hidden="true" />{item.name}</span>}
          <span className="mq-thumb-state">{item.status === "uploading" ? <><Loader2 className="motion-safe:animate-spin" aria-hidden="true" />上傳中</> : item.status === "failed" ? "上傳失敗" : <><Check aria-hidden="true" /><span className="sr-only">已上傳</span></>}</span>
          {item.status === "failed" && <button type="button" className="mq-thumb-retry" title={`${item.name}：${item.error}；按一下重新上傳`} onClick={() => attachments.retry(item.key)}><RotateCcw aria-hidden="true" />重試</button>}
          <button type="button" className="mq-thumb-remove" aria-label={`移除截圖 ${item.name}`} title="不要這張截圖" onClick={() => attachments.remove(item.key)}><X aria-hidden="true" /></button>
        </li>)}
      </ul>}
      {files.length > 0 && <ul className="mq-files" aria-label={`已加入的檔案 ${files.length} 個`}>
        {files.map(item => <li key={item.key} data-status={item.status}>
          <FileText aria-hidden="true" /><span className="mq-file-name" title={item.name}>{item.name}</span><span className="mq-file-size">{formatMaterialSpecSize(item.size)}</span>
          <span className="mq-file-state">{item.status === "uploading" ? <><Loader2 className="motion-safe:animate-spin" aria-hidden="true" />上傳中</> : item.status === "failed" ? <span title={item.error}>上傳失敗</span> : <><Check aria-hidden="true" />已上傳</>}</span>
          {item.status === "failed" && <button type="button" className="mq-link" title={`${item.error}；按一下重新上傳`} onClick={() => attachments.retry(item.key)}>重試</button>}
          <button type="button" className="mq-file-remove" aria-label={`移除檔案 ${item.name}`} title="不要這個檔案" onClick={() => attachments.remove(item.key)}><X aria-hidden="true" /></button>
        </li>)}
      </ul>}
      {attachments.failed.length > 0 && <p className="mq-error" role="alert">{attachments.failed.length} 個沒有上傳成功：{attachments.failed.slice(0, 5).map(item => item.name).join("、")}{attachments.failed.length > 5 ? "…" : ""}。按「重試」再傳一次，或移除；已上傳的會保留。</p>}
    </div>
  </div>;
}

/** Stored screenshots (open one large) and files (download the original). */
function StoredFiles({ images, files, links, onOpenImage, onDownload }: { images: MaterialQuestionFile[]; files: MaterialQuestionFile[]; links: Record<string, string>; onOpenImage: (index: number) => void; onDownload: (file: MaterialQuestionFile) => void }) {
  return <>
    {images.length > 0 && <ul className="mq-thumbs" aria-label={`截圖 ${images.length} 張`}>
      {images.map((image, index) => <li key={image.path}><button type="button" className="mq-thumb-open" title={`放大看 ${image.name}`} onClick={() => onOpenImage(index)}>
        {links[image.path] ? <img src={links[image.path]} alt={image.name} loading="lazy" /> : <span className="mq-thumb-name"><Loader2 className="motion-safe:animate-spin" aria-hidden="true" />{image.name}</span>}
      </button></li>)}
    </ul>}
    {files.length > 0 && <ul className="mq-files" aria-label={`檔案 ${files.length} 個`}>
      {files.map(file => <li key={file.path}><FileText aria-hidden="true" /><span className="mq-file-name">{file.name}</span><span className="mq-file-size">{formatMaterialSpecSize(file.size)}</span>
        <Button type="button" variant="ghost" size="sm" title={`下載原檔 ${file.name}`} onClick={() => onDownload(file)}><Download />下載</Button></li>)}
    </ul>}
  </>;
}

const DRAFT_KEY = (userId: string) => `material-question-draft:v1:${userId}`;
interface StoredDraft { questionId: string; title: string; points: string[]; assigneeId: string; images: MaterialQuestionFile[]; files: MaterialQuestionFile[] }
function readDraft(userId: string): StoredDraft | null {
  try { const value = JSON.parse(window.localStorage.getItem(DRAFT_KEY(userId)) || "null"); return value && typeof value.questionId === "string" ? value : null; } catch { return null; }
}

export interface MaterialQuestionsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentUser: MaterialQuestionActor;
  people: MaterialQuestionPerson[];
  peopleError?: string;
  /** 料號申請 edit: needed to upload screenshots and files (the SPEC bucket's rule) and to write questions. */
  canEdit: boolean;
  context: MaterialQuestionContext;
  /** The question a link asked to open. */
  initialQuestionId?: string;
  onQuestionsChange?: (questions: MaterialQuestion[]) => void;
  store?: MaterialQuestionStore;
}

type View = { kind: "list" } | { kind: "new" } | { kind: "question"; id: string };

export default function MaterialQuestionsDialog({ open, onOpenChange, currentUser, people, peopleError, canEdit, context, initialQuestionId, onQuestionsChange, store = materialQuestionStore }: MaterialQuestionsDialogProps) {
  const compact = useIsCompactLayout();
  const [questions, setQuestions] = useState<MaterialQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [filters, setFilters] = useState<MaterialQuestionFilters>(EMPTY_MATERIAL_QUESTION_FILTERS);
  const [view, setView] = useState<View>(() => initialQuestionId ? { kind: "question", id: initialQuestionId } : { kind: "list" });
  const [flash, setFlash] = useState("");
  const { links, want } = useLinks(store);
  const changeRef = useRef(onQuestionsChange); changeRef.current = onQuestionsChange;
  const publish = useCallback((next: MaterialQuestion[]) => { setQuestions(next); changeRef.current?.(next); }, []);
  const reload = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try { publish(await store.list()); setLoadError(""); }
    catch (error) { setLoadError(error instanceof Error ? error.message : "問題清單讀不到，請重試。"); }
    finally { setLoading(false); }
  }, [store, publish]);
  useEffect(() => {
    if (!open) return;
    void reload();
    const timer = window.setInterval(() => void reload(true), POLL_MS);
    return () => window.clearInterval(timer);
  }, [open, reload]);
  const upsert = useCallback((question: MaterialQuestion) => setQuestions(current => {
    const next = current.some(item => item.id === question.id) ? current.map(item => item.id === question.id ? question : item) : [question, ...current];
    changeRef.current?.(next); return next;
  }), []);
  const shown = useMemo(() => filterMaterialQuestions(questions, filters), [questions, filters]);
  const waiting = materialQuestionsWaitingFor(questions, currentUser.id);
  const selected = view.kind === "question" ? questions.find(question => question.id === view.id) ?? null : null;
  // Desktop opens on a question or the new form beside the list; with nothing chosen and no question yet, the form.
  useEffect(() => { if (!compact && !loading && !loadError && view.kind === "list" && !questions.length && canEdit) setView({ kind: "new" }); }, [compact, loading, loadError, questions.length, view.kind, canEdit]);
  const peopleById = useMemo(() => new Map(people.map(person => [person.id, person])), [people]);
  const personLabel = (person: MaterialQuestionPerson) => people.filter(other => other.name === person.name).length > 1 && person.username ? `${person.name}（${person.username}）` : person.name;
  const reporters = useMemo(() => [...new Map(questions.map(question => [question.reporterId, question.reporterName])).entries()].filter(([personId]) => personId), [questions]);
  const assigneeChoices = useMemo(() => { const known = new Map(people.map(person => [person.id, person.name])); for (const question of questions) if (question.assigneeId && !known.has(question.assigneeId)) known.set(question.assigneeId, question.assigneeName); return [...known.entries()]; }, [people, questions]);
  const nameOf = (personId: string) => personId === currentUser.id ? `我（${currentUser.name}）` : assigneeChoices.find(([value]) => value === personId)?.[1] ?? reporters.find(([value]) => value === personId)?.[1] ?? "其他人";
  const chips: Array<{ key: keyof MaterialQuestionFilters; label: string }> = [
    ...(filters.query ? [{ key: "query" as const, label: `搜尋：${filters.query}` }] : []),
    ...(filters.status ? [{ key: "status" as const, label: `狀態：${MATERIAL_QUESTION_STATUS[filters.status].label}` }] : []),
    ...(filters.assigneeId ? [{ key: "assigneeId" as const, label: `負責人：${nameOf(filters.assigneeId)}` }] : []),
    ...(filters.reporterId ? [{ key: "reporterId" as const, label: `發問人：${nameOf(filters.reporterId)}` }] : []),
  ];
  const openImage = useRef<(images: MaterialQuestionFile[], index: number) => void>(() => {});
  const [viewer, setViewer] = useState<{ images: MaterialQuestionFile[]; index: number } | null>(null);
  openImage.current = (images, index) => { want(images.map(image => image.path)); setViewer({ images, index }); };
  const download = (file: MaterialQuestionFile) => { void store.link(file.path, file.name).then(url => window.open(url, "_blank", "noopener")).catch(error => setFlash(error instanceof Error ? error.message : "檔案下載失敗，請重試。")); };
  const pasteTarget = useRef<Attachments | null>(null);
  const paste = (event: ClipboardEvent) => {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (!files.length || !pasteTarget.current) return;
    // Excel and Word put a picture of the copied cells next to their text; in a text field the text is what was meant.
    const field = (event.target as HTMLElement | null)?.closest?.("input,textarea");
    if (field && event.clipboardData.getData("text/plain").trim()) return;
    event.preventDefault();
    pasteTarget.current.add(files);
  };
  const close = () => { setViewer(null); onOpenChange(false); };
  // How many questions each status holds under the other conditions, so a status says what choosing it would show.
  const facet = filterMaterialQuestions(questions, { ...filters, status: "" });
  const waitingOnly = filters.assigneeId === currentUser.id && filters.status === "open";
  const listPane = <section className="mq-list-pane" aria-label="問題清單">
    <div className="mq-list-top">
      <Button type="button" className="mq-new" disabled={!canEdit} aria-current={view.kind === "new" ? "true" : undefined} title={canEdit ? "寫一個新問題，指定一位負責人回覆" : "需要料號申請編輯權限才能提問"} onClick={() => setView({ kind: "new" })}><MessageSquarePlus />新增問題</Button>
      <Button type="button" variant="ghost" size="icon" className="mq-refresh" aria-label="重新整理問題清單" title="重新讀取最新的問題與回覆（每分鐘也會自動更新）" onClick={() => void reload()} disabled={loading}><RotateCcw className={loading ? "motion-safe:animate-spin" : undefined} /></Button>
    </div>
    {(waiting > 0 || waitingOnly) && <button type="button" className="mq-waiting" aria-pressed={waitingOnly} title={waitingOnly ? "現在只看指派給我、還沒回覆的問題；按一下看全部" : "只看指派給我、還沒回覆的問題"}
      onClick={() => setFilters(current => waitingOnly ? { ...current, assigneeId: "", status: "" } : { ...current, assigneeId: currentUser.id, status: "open" })}>
      <span>待我回覆 <strong>{waiting}</strong></span>{" "}<span className="mq-waiting-act">{waitingOnly ? "看全部" : "只看這些"}</span></button>}
    <div className="mq-filters" role="group" aria-label="篩選問題">
      <label className="mq-search"><Search aria-hidden="true" /><span className="sr-only">搜尋問題</span>
        <Input value={filters.query} onChange={event => setFilters(current => ({ ...current, query: event.target.value }))} placeholder="搜尋標題、說明、回覆、人名" title="搜尋問題的標題、說明、回覆內容、發問人、負責人與 BOM" /></label>
      <div className="mq-status-tabs" role="group" aria-label="依狀態篩選">
        {(["", ...MATERIAL_QUESTION_STATUS_ORDER] as Array<MaterialQuestionStatus | "">).map(status => <button key={status || "all"} type="button" data-status={status || "all"} aria-pressed={filters.status === status}
          title={status ? `只看${MATERIAL_QUESTION_STATUS[status].label}的問題：${MATERIAL_QUESTION_STATUS[status].hint}` : "不分狀態，全部都看"} onClick={() => setFilters(current => ({ ...current, status }))}>
          {status ? MATERIAL_QUESTION_STATUS[status].label : "全部"}<span>{status ? facet.filter(question => question.status === status).length : facet.length}</span></button>)}
      </div>
      <label className="mq-select"><span>負責人</span><select value={filters.assigneeId} onChange={event => setFilters(current => ({ ...current, assigneeId: event.target.value }))} title="只看指派給某人回覆的問題">
        <option value="">全部</option><option value={currentUser.id}>我</option>{assigneeChoices.filter(([personId]) => personId !== currentUser.id).map(([personId, name]) => <option key={personId} value={personId}>{name}</option>)}</select></label>
      <label className="mq-select"><span>發問人</span><select value={filters.reporterId} onChange={event => setFilters(current => ({ ...current, reporterId: event.target.value }))} title="只看某人發的問題">
        <option value="">全部</option><option value={currentUser.id}>我</option>{reporters.filter(([personId]) => personId !== currentUser.id).map(([personId, name]) => <option key={personId} value={personId}>{name}</option>)}</select></label>
    </div>
    {chips.length > 0 && <div className="mq-chips" aria-label="目前的篩選條件">
      {chips.map(chip => <button key={chip.key} type="button" className="mq-chip" title={`清除「${chip.label}」`} onClick={() => setFilters(current => ({ ...current, [chip.key]: "" }))}>{chip.label}<X aria-hidden="true" /></button>)}
      <button type="button" className="mq-link" onClick={() => setFilters(EMPTY_MATERIAL_QUESTION_FILTERS)} title="清除所有篩選條件">全部清除</button>
    </div>}
    {loadError && <p className="mq-error" role="alert">{loadError}<button type="button" className="mq-link" onClick={() => void reload()}>重試</button></p>}
    <ol className="mq-list" aria-busy={loading || undefined}>
      {loading && !questions.length ? Array.from({ length: 3 }, (_, index) => <li key={index} className="mq-skeleton" aria-hidden="true" />)
        : !shown.length ? <li className="mq-empty">{questions.length ? <>目前篩選條件沒有符合的問題<button type="button" className="mq-link" onClick={() => setFilters(EMPTY_MATERIAL_QUESTION_FILTERS)}>全部清除</button></> : compact ? <>還沒有人提問。按下面的「新增問題」寫下標題與說明，指定一位負責人回覆。</> : <>還沒有人提問。在右邊寫下第一個問題，送出後會列在這裡。</>}</li>
        : shown.map(question => {
          const mine = question.assigneeId === currentUser.id && question.status === "open";
          return <li key={question.id}><button type="button" className="mq-item" data-status={question.status} data-mine={mine || undefined} aria-current={view.kind === "question" && view.id === question.id ? "true" : undefined}
            onClick={() => setView({ kind: "question", id: question.id })} title={`打開「${question.title}」看說明、截圖與回覆`}>
            <span className="mq-item-top"><span className="mq-status" data-status={question.status}>{MATERIAL_QUESTION_STATUS[question.status].label}</span>{mine && <span className="mq-mine">待你回覆</span>}<span className="mq-item-time">{formatMaterialQuestionTime(question.createdAt)}</span></span>
            <span className="mq-item-title">{question.title}</span>
            <span className="mq-item-meta">發問 {question.reporterName} · 負責 {question.assigneeName || "未指定"}</span>
            <span className="mq-item-meta">{[question.images.length ? `截圖 ${question.images.length}` : "", question.files.length ? `檔案 ${question.files.length}` : "", `回覆 ${question.replies.length}`].filter(Boolean).join(" · ")}{question.context.workspaceName ? ` · ${question.context.workspaceName}` : ""}</span>
          </button></li>;
        })}
    </ol>
  </section>;
  const back = compact && view.kind !== "list" ? <Button type="button" variant="ghost" className="mq-back" onClick={() => setView({ kind: "list" })} title="回到問題清單"><ChevronLeft />返回清單</Button> : null;
  const detail = view.kind === "new" ? <NewQuestion key="new" store={store} currentUser={currentUser} people={people} peopleError={peopleError} personLabel={personLabel} canEdit={canEdit} context={context} pasteTarget={pasteTarget} back={back}
      onSent={(question, warning) => { upsert(question); setView({ kind: "question", id: question.id }); setFlash(warning || "問題已送出，負責人會收到通知。"); }} onCancel={() => setView(compact || questions.length ? { kind: "list" } : { kind: "new" })} />
    : view.kind === "question" ? (selected ? <QuestionDetail key={selected.id} question={selected} store={store} currentUser={currentUser} people={people} peopleById={peopleById} personLabel={personLabel} canEdit={canEdit} links={links} want={want} pasteTarget={pasteTarget} back={back}
      onOpenImage={(images, index) => openImage.current(images, index)} onDownload={download} onSaved={(question, message) => { upsert(question); if (message) setFlash(message); }} />
      : <div className="mq-detail mq-detail-empty">{back}<p>{loading ? "讀取問題…" : "找不到這個問題，可能是連結不完整。請從清單選一個問題。"}</p></div>)
    : <div className="mq-detail mq-detail-empty"><p>從左邊的清單選一個問題，或按「新增問題」。</p></div>;
  return <Dialog open={open} onOpenChange={next => { if (!next) close(); }}>
    <DialogContent hideCloseButton className="material-questions-dialog" data-testid="material-questions" data-screen={compact ? view.kind : undefined} onPaste={paste}
      onInteractOutside={event => { if (viewer) event.preventDefault(); }}>
      <header className="mq-head">
        <div><DialogTitle>問題收集</DialogTitle><DialogDescription>寫下問題、貼上截圖或附檔，指定一位負責人回覆；送出時記下你的名字與時間。</DialogDescription></div>
        <Button type="button" variant="ghost" size="icon" className="mq-close" aria-label="關閉問題收集" title="關閉（Esc）" onClick={close}><X /></Button>
      </header>
      {flash && <p className="mq-flash" role="status">{flash}<button type="button" className="mq-link" onClick={() => setFlash("")}>知道了</button></p>}
      <div className="mq-body">
        {(!compact || view.kind === "list") && listPane}
        {(!compact || view.kind !== "list") && detail}
      </div>
      {viewer && <ImageViewer viewer={viewer} links={links} onMove={index => setViewer(current => current && { ...current, index })} onClose={() => setViewer(null)} onDownload={download} />}
    </DialogContent>
  </Dialog>;
}

/** The new question: title, its explanation point by point, screenshots and files, and who is asked to answer. */
function NewQuestion({ store, currentUser, people, peopleError, personLabel, canEdit, context, pasteTarget, back, onSent, onCancel }: {
  store: MaterialQuestionStore; currentUser: MaterialQuestionActor; people: MaterialQuestionPerson[]; peopleError?: string; personLabel: (person: MaterialQuestionPerson) => string; canEdit: boolean;
  context: MaterialQuestionContext; pasteTarget: { current: Attachments | null }; back: ReactNode; onSent: (question: MaterialQuestion, warning?: string) => void; onCancel: () => void;
}) {
  // A draft survives closing the window or reloading the page (its uploaded files too), until it is sent or thrown away.
  const [saved] = useState(() => readDraft(currentUser.id));
  const [questionId] = useState(() => saved?.questionId ?? crypto.randomUUID());
  const [title, setTitle] = useState(saved?.title ?? "");
  const [points, setPoints] = useState<string[]>(() => { const kept = (saved?.points ?? []).filter(point => point.trim()); return kept.length ? kept : [""]; });
  const [assigneeId, setAssigneeId] = useState(saved?.assigneeId ?? "");
  const attachments = useAttachments(store, questionId, currentUser.name, saved?.images, saved?.files);
  const [sending, setSending] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState("");
  pasteTarget.current = attachments;
  useEffect(() => () => { if (pasteTarget.current === attachments) pasteTarget.current = null; });
  useEffect(() => {
    const draft: StoredDraft = { questionId, title, points, assigneeId, images: attachments.images, files: attachments.files };
    try { if (title || points.some(Boolean) || assigneeId || draft.images.length || draft.files.length) window.localStorage.setItem(DRAFT_KEY(currentUser.id), JSON.stringify(draft)); } catch { /* storage unavailable */ }
  }, [questionId, title, points, assigneeId, attachments.images, attachments.files, currentUser.id]);
  // What 送出 said was missing stops being said (and marked red) as soon as it is filled in.
  useEffect(() => {
    setProblems(current => {
      if (!current.length) return current;
      const still = materialQuestionProblems({ title, points, assigneeId }, attachments.uploading), next = current.filter(problem => still.includes(problem));
      return next.length === current.length ? current : next;
    });
  }, [title, points, assigneeId, attachments.uploading]);
  const compact = useIsCompactLayout();
  const pointRefs = useRef<Array<HTMLTextAreaElement | null>>([]);
  // A point's box is as tall as its words: one line when empty, taller as it is typed (the browser does it where it can).
  useLayoutEffect(() => {
    if (typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content")) return;
    for (const node of pointRefs.current) if (node) { node.style.height = "auto"; node.style.height = `${node.scrollHeight + 2}px`; }
  }, [points]);
  const focusPoint = (index: number) => requestAnimationFrame(() => { const node = pointRefs.current[index]; if (!node) return; node.focus(); node.setSelectionRange(node.value.length, node.value.length); });
  /** Another point after this one; a point still blank is written first, so blank boxes never pile up. */
  const addPoint = (after = points.length - 1) => {
    const blank = points.findIndex(point => !point.trim());
    if (blank >= 0) { focusPoint(blank); return; }
    if (points.length >= MATERIAL_QUESTION_POINTS_MAX) return;
    setPoints(current => [...current.slice(0, after + 1), "", ...current.slice(after + 1)]);
    focusPoint(after + 1);
  };
  const removePoint = (index: number) => { setPoints(current => current.filter((_, at) => at !== index)); focusPoint(Math.max(0, index - 1)); };
  /** Several lines pasted into a blank point become one point each (their own 1. / - marks dropped); past the limit they stay in the last. */
  const pastePoints = (index: number, pasted: string) => {
    const lines = pasted.split(/\r?\n/).map(line => line.replace(/^\s*(?:\d+[.)、．]|[-•*·])\s*/, "").trim()).filter(Boolean);
    if (lines.length < 2) return false;
    setPoints(current => {
      const room = Math.max(1, MATERIAL_QUESTION_POINTS_MAX - (current.length - 1));
      const taken = lines.length > room ? [...lines.slice(0, room - 1), lines.slice(room - 1).join("\n")] : lines;
      return [...current.slice(0, index), ...taken, ...current.slice(index + 1)];
    });
    return true;
  };
  const discard = () => { try { window.localStorage.removeItem(DRAFT_KEY(currentUser.id)); } catch { /* storage unavailable */ } attachments.clear(); onCancel(); };
  const send = async () => {
    const draft = { title, points, assigneeId };
    const missing = materialQuestionProblems(draft, attachments.uploading);
    setProblems(missing); setError("");
    if (missing.length) return;
    const assignee = people.find(person => person.id === assigneeId);
    if (!assignee) { setProblems(["負責人名單裡找不到這個人，請重新選擇"]); return; }
    setSending(true);
    try {
      const now = new Date().toISOString();
      const created = createMaterialQuestion({ questionId, draft, images: attachments.images, files: attachments.files, reporter: currentUser, assignee, context, now });
      const question = await store.save(questionId, latest => latest ?? created);
      try { window.localStorage.removeItem(DRAFT_KEY(currentUser.id)); } catch { /* storage unavailable */ }
      let warning = "";
      try { await store.notify(materialQuestionNotices("created", question, currentUser), { senderId: currentUser.id, senderName: currentUser.name, questionId, actionUrl: materialQuestionLink(window.location.href, questionId) }); }
      catch (failure) { warning = `問題已送出，但通知沒有送到 ${assignee.name}（${failure instanceof Error ? failure.message : "請稍後再試"}）；請直接告訴對方。`; }
      onSent(question, warning || (assignee.id === currentUser.id ? "問題已送出（負責人是你自己，所以沒有另外通知）。" : `問題已送出，${assignee.name} 會在「協作」收到通知。`));
    } catch (failure) { setError(failure instanceof Error ? failure.message : "問題沒有送出，請重試；你寫的內容仍保留。"); }
    finally { setSending(false); }
  };
  const missing = (problem: string) => problems.includes(problem) || undefined;
  return <section className="mq-detail mq-form" aria-label="新增問題">
    {back}
    <div className="mq-detail-body">
      <h3>新增問題</h3>
      <div className="mq-form-top">
        <label className="mq-field"><span>問題標題</span>
          <Input value={title} maxLength={MATERIAL_QUESTION_TITLE_MAX} onChange={event => setTitle(event.target.value)} placeholder="例：C1 的料號申請被退回，要補什麼資料？" disabled={!canEdit} aria-invalid={missing("請填寫問題標題")} title="一句話寫出要問什麼；清單和通知都顯示這一句" /></label>
        <label className="mq-field"><span>負責回覆的人</span>
          <select value={assigneeId} disabled={!canEdit} onChange={event => setAssigneeId(event.target.value)} aria-invalid={missing("請選擇負責回覆的人")} title="這個人會收到通知，並在這裡回覆">
            <option value="">請選擇</option>{people.map(person => <option key={person.id} value={person.id}>{personLabel(person)}{person.id === currentUser.id ? "（我）" : ""}</option>)}</select></label>
      </div>
      {peopleError && <p className="mq-error" role="alert">{peopleError}</p>}
      <fieldset className="mq-field mq-points" data-invalid={missing("請至少寫一條問題說明")}><legend>問題說明<small>一條寫一個重點{compact ? "" : "；按 Enter 寫下一條，Shift+Enter 在同一條換行"}</small></legend>
        <ol>{points.map((point, index) => <li key={index}>
          <span className="mq-point-no" aria-hidden="true">{index + 1}</span>
          <textarea ref={node => { pointRefs.current[index] = node; }} className="mq-point-input" value={point} rows={1} maxLength={MATERIAL_QUESTION_POINT_MAX} disabled={!canEdit} aria-label={`問題說明第 ${index + 1} 條`}
            placeholder={index === 0 ? "例：PLM 退件原因寫「缺 SPEC」" : "再補充一點"}
            onChange={event => setPoints(current => current.map((value, at) => at === index ? event.target.value : value))}
            onPaste={event => { if (!point.trim() && pastePoints(index, event.clipboardData.getData("text/plain"))) { event.preventDefault(); event.stopPropagation(); } }}
            onKeyDown={event => {
              // Enter that picks a word in the input method is not a new point.
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey || (!event.shiftKey && !compact))) { event.preventDefault(); addPoint(index); }
              else if (event.key === "Backspace" && !point && points.length > 1) { event.preventDefault(); removePoint(index); }
            }} />
          {points.length > 1 && <button type="button" className="mq-point-remove" aria-label={`刪掉第 ${index + 1} 條說明`} title="刪掉這一條說明" onClick={() => removePoint(index)}><X aria-hidden="true" /></button>}
        </li>)}</ol>
        <Button type="button" variant="ghost" size="sm" disabled={!canEdit || points.length >= MATERIAL_QUESTION_POINTS_MAX} onClick={() => addPoint()} title="再加一條說明；還有空白的一條時會先跳到那一條"><Plus />再加一條說明</Button>
      </fieldset>
      <AttachmentTray attachments={attachments} label="截圖與檔案（選填）" />
    </div>
    <footer className="mq-foot">
      {problems.length > 0 && <ul className="mq-error" role="alert">{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>}
      {error && <p className="mq-error" role="alert">{error}</p>}
      <div className="mq-actions">
        <p className="mq-stamp">送出人：<strong>{currentUser.name}</strong>，送出時會自動記下時間{context.workspaceName ? `；附上目前的 BOM：${context.workspaceName}${context.versionLabel ? ` ${context.versionLabel}` : ""}` : ""}。</p>
        <Button type="button" variant="ghost" onClick={discard} disabled={sending} title="不送出，清掉這份草稿（沒送出的內容平常會自動留在這台電腦）">捨棄草稿</Button>
        <Button type="button" className="mq-send" onClick={() => void send()} disabled={!canEdit || sending} aria-busy={sending || undefined} title={canEdit ? "送出問題並通知負責人" : "需要料號申請編輯權限才能提問"}>
          {sending ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}{sending ? "送出中…" : "送出問題"}</Button>
      </div>
    </footer>
  </section>;
}

/** One question with its answers: who asked when, who answers, the explanation, files, replies, and a reply box. */
function QuestionDetail({ question, store, currentUser, people, peopleById, personLabel, canEdit, links, want, pasteTarget, back, onOpenImage, onDownload, onSaved }: {
  question: MaterialQuestion; store: MaterialQuestionStore; currentUser: MaterialQuestionActor; people: MaterialQuestionPerson[]; peopleById: Map<string, MaterialQuestionPerson>; personLabel: (person: MaterialQuestionPerson) => string;
  canEdit: boolean; links: Record<string, string>; want: (paths: string[]) => void; pasteTarget: { current: Attachments | null }; back: ReactNode;
  onOpenImage: (images: MaterialQuestionFile[], index: number) => void; onDownload: (file: MaterialQuestionFile) => void; onSaved: (question: MaterialQuestion, message?: string) => void;
}) {
  const compact = useIsCompactLayout();
  const [replyId, setReplyId] = useState(() => crypto.randomUUID());
  const [body, setBody] = useState("");
  const attachments = useAttachments(store, question.id, currentUser.name);
  const [busy, setBusy] = useState<"" | "reply" | "assign" | "close">("");
  const [error, setError] = useState("");
  pasteTarget.current = attachments;
  useEffect(() => () => { if (pasteTarget.current === attachments) pasteTarget.current = null; });
  useEffect(() => { want([...question.images, ...question.replies.flatMap(reply => reply.images)].map(image => image.path)); }, [question, want]);
  const notify = async (kind: "assigned" | "replied", saved: MaterialQuestion) => {
    try { await store.notify(materialQuestionNotices(kind, saved, currentUser), { senderId: currentUser.id, senderName: currentUser.name, questionId: saved.id, actionUrl: materialQuestionLink(window.location.href, saved.id) }); return ""; }
    catch (failure) { return `已儲存，但通知沒有送出（${failure instanceof Error ? failure.message : "請稍後再試"}）。`; }
  };
  const reply = async () => {
    setError("");
    if (!body.trim() && !attachments.images.length && !attachments.files.length) { setError("請寫下回覆，或附上截圖或檔案"); return; }
    if (attachments.uploading) { setError("截圖或檔案還在上傳，請等上傳完成"); return; }
    setBusy("reply");
    try {
      const entry = { id: replyId, authorId: currentUser.id, authorName: currentUser.name, createdAt: new Date().toISOString(), body: body.trim().slice(0, MATERIAL_QUESTION_REPLY_MAX), images: attachments.images, files: attachments.files };
      const saved = await store.save(question.id, latest => { if (!latest) throw new Error("找不到這個問題，請重新整理。"); return addMaterialQuestionReply(latest, entry); });
      const warning = await notify("replied", saved);
      setBody(""); attachments.clear(); setReplyId(crypto.randomUUID());
      onSaved(saved, warning || "回覆已送出，相關的人會收到通知。");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "回覆沒有送出，請重試；你寫的內容仍保留。"); }
    finally { setBusy(""); }
  };
  const reassign = async (personId: string) => {
    const person = peopleById.get(personId);
    if (!person) return;
    setBusy("assign"); setError("");
    try {
      const saved = await store.save(question.id, latest => { if (!latest) throw new Error("找不到這個問題，請重新整理。"); return reassignMaterialQuestion(latest, person, currentUser, new Date().toISOString()); });
      const warning = await notify("assigned", saved);
      onSaved(saved, warning || `已改由 ${person.name} 負責回覆${person.id === currentUser.id ? "" : "，對方會收到通知"}。`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "負責人沒有改成功，請重試。"); }
    finally { setBusy(""); }
  };
  const toggleClosed = async () => {
    setBusy("close"); setError("");
    const closing = question.status !== "closed";
    try {
      const saved = await store.save(question.id, latest => { if (!latest) throw new Error("找不到這個問題，請重新整理。"); return setMaterialQuestionClosed(latest, closing, currentUser, new Date().toISOString()); });
      onSaved(saved, closing ? "已結案。" : "已重新打開，等待回覆。");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "沒有改成功，請重試。"); }
    finally { setBusy(""); }
  };
  const assigneeMissing = question.assigneeId && !peopleById.has(question.assigneeId);
  return <article className="mq-detail mq-question" aria-labelledby={`mq-title-${question.id}`}>
    {back}
    <div className="mq-detail-body">
    <header className="mq-question-head">
      <span className="mq-status" data-status={question.status} title={MATERIAL_QUESTION_STATUS[question.status].hint}>{MATERIAL_QUESTION_STATUS[question.status].label}</span>
      <h3 id={`mq-title-${question.id}`}>{question.title}</h3>
      <p className="mq-question-meta">發問：<strong>{question.reporterName}</strong> · {formatMaterialQuestionTime(question.createdAt)}{question.context.workspaceName ? ` · BOM：${question.context.workspaceName}${question.context.versionLabel ? ` ${question.context.versionLabel}` : ""}` : ""}</p>
      <label className="mq-assignee"><span>負責回覆</span>
        <select value={question.assigneeId} disabled={!canEdit || busy !== ""} onChange={event => void reassign(event.target.value)} title="改由別人回覆；新的負責人會收到通知" aria-busy={busy === "assign" || undefined}>
          {assigneeMissing && <option value={question.assigneeId}>{question.assigneeName}</option>}
          {!question.assigneeId && <option value="">未指定</option>}
          {people.map(person => <option key={person.id} value={person.id}>{personLabel(person)}{person.id === currentUser.id ? "（我）" : ""}</option>)}</select></label>
    </header>
    <section className="mq-block" aria-label="問題說明">
      <ol className="mq-points-read">{question.points.map((point, index) => <li key={index}>{point}</li>)}</ol>
      <StoredFiles images={question.images} files={question.files} links={links} onOpenImage={index => onOpenImage(question.images, index)} onDownload={onDownload} />
    </section>
    <section className="mq-replies" aria-label={`回覆 ${question.replies.length} 則`}>
      <h4>回覆 {question.replies.length} 則</h4>
      {!question.replies.length && <p className="mq-muted">還沒有回覆。{question.assigneeId === currentUser.id ? "你是負責人，請在下面回覆。" : `等 ${question.assigneeName || "負責人"} 回覆。`}</p>}
      <ol>{question.replies.map(entry => <li key={entry.id} className="mq-reply" data-assignee={entry.authorId === question.assigneeId || undefined}>
        <p className="mq-reply-head"><strong>{entry.authorName}</strong>{entry.authorId === question.assigneeId && <span className="mq-tag">負責人</span>}{entry.authorId === question.reporterId && <span className="mq-tag">發問人</span>}<span>{formatMaterialQuestionTime(entry.createdAt)}</span></p>
        {entry.body && <p className="mq-reply-body">{entry.body}</p>}
        <StoredFiles images={entry.images} files={entry.files} links={links} onOpenImage={index => onOpenImage(entry.images, index)} onDownload={onDownload} />
      </li>)}</ol>
    </section>
    <section className="mq-compose" aria-label="寫回覆">
      <label className="mq-field"><span>{question.assigneeId === currentUser.id ? "回覆這個問題" : "補充或回覆"}</span>
        <Textarea value={body} onChange={event => setBody(event.target.value)} rows={3} maxLength={MATERIAL_QUESTION_REPLY_MAX} disabled={!canEdit} placeholder={compact ? "寫下回覆" : "寫下回覆；可以在這個視窗按 Ctrl+V 貼上截圖"} /></label>
      <AttachmentTray attachments={attachments} label="附上截圖或檔案（選填）" />
    </section>
    </div>
    <footer className="mq-foot">
      {error && <p className="mq-error" role="alert">{error}</p>}
      <div className="mq-actions">
        <Button type="button" variant="outline" className="mq-close-question" onClick={() => void toggleClosed()} disabled={!canEdit || busy !== ""} aria-busy={busy === "close" || undefined} title={question.status === "closed" ? "重新打開，等待回覆" : "問題已經解決，結案"}>{question.status === "closed" ? "重新打開" : "結案"}</Button>
        <Button type="button" className="mq-send" onClick={() => void reply()} disabled={!canEdit || busy !== ""} aria-busy={busy === "reply" || undefined} title={canEdit ? "送出回覆並通知相關的人" : "需要料號申請編輯權限才能回覆"}>
          {busy === "reply" ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}{busy === "reply" ? "送出中…" : "送出回覆"}</Button>
      </div>
    </footer>
  </article>;
}

/** One screenshot large, with the others a step away and the original a download away. */
function ImageViewer({ viewer, links, onMove, onClose, onDownload }: { viewer: { images: MaterialQuestionFile[]; index: number }; links: Record<string, string>; onMove: (index: number) => void; onClose: () => void; onDownload: (file: MaterialQuestionFile) => void }) {
  const image = viewer.images[viewer.index], count = viewer.images.length;
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeRef.current?.focus(); }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
      else if (event.key === "ArrowRight" && viewer.index < count - 1) onMove(viewer.index + 1);
      else if (event.key === "ArrowLeft" && viewer.index > 0) onMove(viewer.index - 1);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [viewer.index, count, onMove, onClose]);
  if (!image) return null;
  return <div className="mq-viewer" role="dialog" aria-modal="true" aria-label={`截圖 ${viewer.index + 1} / ${count}：${image.name}`}>
    <div className="mq-viewer-bar">
      <span>{viewer.index + 1} / {count} · {image.name}</span>
      <Button type="button" variant="ghost" size="sm" onClick={() => onDownload(image)} title="下載這張截圖的原檔"><Download />下載</Button>
      <Button ref={closeRef} type="button" variant="ghost" size="icon" aria-label="關閉放大的截圖" title="關閉（Esc）" onClick={onClose}><X /></Button>
    </div>
    <div className="mq-viewer-image">{links[image.path] ? <img src={links[image.path]} alt={image.name} /> : <Loader2 className="motion-safe:animate-spin" aria-label="讀取截圖" />}</div>
    {count > 1 && <div className="mq-viewer-steps">
      <Button type="button" variant="outline" disabled={viewer.index === 0} onClick={() => onMove(viewer.index - 1)} title="上一張（←）"><ChevronLeft />上一張</Button>
      <Button type="button" variant="outline" disabled={viewer.index === count - 1} onClick={() => onMove(viewer.index + 1)} title="下一張（→）">下一張<ChevronRight /></Button>
    </div>}
  </div>;
}
