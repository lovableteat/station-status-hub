import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpFromLine, Check, FileSpreadsheet, FileText, FolderOpen, LoaderCircle, Network, Plus, RefreshCw, ShieldCheck, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isFileDrag, readDroppedFiles } from "@/lib/droppedFiles";
import { loadComparisonPdfReader } from "../pdfResources";
import { analyze, applyTargets, parseNets } from "./couponModel";
import { indexPdf } from "./couponPdf";
import { readCouponBooks, type Book } from "./couponWorkbook";
import CouponReview from "./CouponReview";
import "./coupon.css";

const slots = [
  { key: "net", icon: Network, name: "Allegro Netlist", hint: "pstxnet.dat", test: /^pstxnet\.dat$/i, accept: ".dat", purpose: "讀出每條線的線名，用來配對測試線" },
  { key: "pdf", icon: FileText, name: "原理圖 PDF", hint: "含線名與位號", test: /\.pdf$/i, accept: ".pdf", purpose: "核對時在線路圖上找出這條線的位置" },
  { key: "book", icon: FileSpreadsheet, name: "疊構 Excel", hint: "含 Netlist 欄的 .xlsm 或 .xlsx", test: /\.xls[mx]$/i, accept: ".xlsx,.xlsm", purpose: "要填線名的疊構表，會另存一份填好的副本" },
  { key: "parts", icon: Network, name: "零件表", hint: "pstxprt.dat", test: /^pstxprt\.dat$/i, accept: ".dat", purpose: "選用：用來核對位號" },
  { key: "chips", icon: Network, name: "元件定義", hint: "pstchip.dat", test: /^pstchip\.dat$/i, accept: ".dat", purpose: "選用：用來核對接腳" },
] as const;
type Slot = typeof slots[number]["key"];
type Inputs = Partial<Record<Slot, File>>;
const accept = ".7z,.zip,.dat,.pdf,.xlsm,.xlsx";
const message = (e: unknown) => e instanceof Error ? e.message : "無法讀取檔案，請重新選擇。";

async function readSources(files: File[], signal: AbortSignal, onlyBook: boolean) {
  const sources: Inputs = {};
  const workbooks: File[] = [], bundled: File[] = [];
  function add(file: File, fromArchive = false) {
    if (/^(~\$|\._)/.test(file.name)) return;
    const slot = slots.find(s => s.test.test(file.name));
    if (!slot) return;
    if (slot.key === "book") { (fromArchive ? bundled : workbooks).push(file); return; }
    if (onlyBook) return;
    if (sources[slot.key]) throw new Error("找到多份「" + slot.name + "」，請分次加入同一版的檔案。");
    sources[slot.key] = file;
  }
  for (const file of files) {
    signal.throwIfAborted();
    if (!/\.(zip|7z)$/i.test(file.name)) { add(file); continue; }
    const { readMaterialSpecDocument } = await import("../../api-management/materialSpecDocumentReaders");
    const { children } = await readMaterialSpecDocument(file.name, file, signal);
    for (const {name, bytes} of children ?? []) {
      if (!/\.(dat|pdf|xls[mx])$/i.test(name)) continue;
      add(new File([new Uint8Array(bytes)], name.replace(/^.*[\\/]/, "")), true);
    }
  }
  if (!workbooks.length && !bundled.length && !Object.keys(sources).length) {
    throw new Error(onlyBook ? "請拖入 .xlsx 或 .xlsm 疊構檔。要更換 Netlist 或 PDF 請用「重新選檔」。" :
      "沒有找到可用的檔案。請選取 pstxnet.dat、PDF、.xlsx、.xlsm 或完整壓縮包。");
  }
  return {sources, workbooks: workbooks.length ? workbooks : bundled};
}

async function inspect(inputs: Inputs, signal: AbortSignal, progress: (s: string) => void) {
  if (!inputs.net || !inputs.pdf) return;
  progress("讀取 Netlist 與原理圖");
  const [net, parts, chips, load, buffer] = await Promise.all([
    inputs.net.text(), inputs.parts?.text(), inputs.chips?.text(), loadComparisonPdfReader(), inputs.pdf.arrayBuffer(),
  ]);
  signal.throwIfAborted();
  const nets = parseNets(net);
  const task = load(buffer);
  const release = () => { void task.destroy().catch(() => undefined); };
  signal.addEventListener("abort",release,{ once:true });
  try {
    const pdf = await task.promise;
    const locate = await indexPdf(pdf,signal,progress);
    signal.throwIfAborted();
    const plan = analyze(nets,[],locate,parts,chips);
    if (!plan.rows.length) throw new Error("Netlist 沒有可供比對的訊號。");
    return {pdf,plan};
  } catch (e) {
    if (!signal.aborted) release();
    throw e;
  } finally {
    signal.removeEventListener("abort",release);
  }
}

export default function CouponWorkspace({ canEdit }: { canEdit: boolean }) {
  const [inputs, setInputs] = useState<Inputs>({});
  const [books, setBooks] = useState<Book[]>([]);
  const [selected, setSelected] = useState(0);
  const [revision, setRevision] = useState(0);
  const [circuit, setCircuit] = useState<Awaited<ReturnType<typeof inspect>>>();
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const job = useRef<AbortController>();
  const book = books[selected];
  const plan = useMemo(() => circuit && book && applyTargets(circuit.plan,book.targets),[circuit,book]);
  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => () => { void circuit?.pdf.destroy().catch(() => undefined); }, [circuit]);
  function reset() {
    job.current?.abort();
    setProgress(""); setError(""); setInputs({}); setCircuit(undefined); setBooks([]); setSelected(0);
  }
  function pick(extensions = accept) {
    const input = picker.current!;
    input.accept = extensions;
    input.click();
  }
  async function open(files: Promise<File[]>) {
    if (!canEdit || progress) return;
    job.current?.abort();
    const { signal } = job.current = new AbortController();
    setError(""); setProgress("正在整理檔案…");
    try {
      const {sources,workbooks} = await readSources(await files,signal,!!circuit);
      signal.throwIfAborted();
      const next = { ...inputs, ...sources };
      setInputs(next);
      let active = book;
      if (workbooks.length) {
        const found: Book[] = [], failed: string[] = [];
        for (const file of workbooks) {
          setProgress("讀取疊構 · "+file.name);
          try { found.push(...await readCouponBooks(file,signal)); }
          catch (e) { failed.push(file.name+" — "+message(e)); }
          signal.throwIfAborted();
        }
        if (!found.length) {
          setError(failed.join("\n") + (book ? "\n目前仍使用原疊構「"+book.source.name+"」。" : ""));
          return;
        }
        setBooks(found); setSelected(0); setRevision(r => r+1);
        active = found[0];
        if (failed.length) setError(failed.join("\n"));
      }
      if (circuit || !active || !next.net || !next.pdf) return;
      const data = await inspect(next,signal,s => { if (!signal.aborted) setProgress(s); });
      if (signal.aborted) void data?.pdf.destroy().catch(() => undefined);
      else setCircuit(data);
    } catch (e) {
      if (!signal.aborted) setError(message(e));
    } finally {
      if (!signal.aborted) setProgress("");
    }
  }
  const ready = Number(!!inputs.net) + Number(!!inputs.pdf) + Number(!!book);
  const sheetPicker = books.length > 1 && <select className="cp-sheet-picker" aria-label="選擇疊構工作表與欄位" title="疊構 Excel 裡有好幾個可填的工作表，選要填的那一個"
    value={selected} disabled={!!progress} onChange={e => {setSelected(Number(e.target.value)); setError("");}}>
    {books.map((b,i) => <option key={i} value={i}>{i+1}/{books.length} · {b.sheetName} · {b.netCol} 欄 · {b.targets.length} 列 — {b.source.name}</option>)}
  </select>;
  return <div className="coupon cp-work" data-drag={drag}
    onDragOver={e => {
      if (!canEdit || progress || !isFileDrag(e.dataTransfer)) return;
      e.preventDefault(); e.stopPropagation(); setDrag(true);
    }}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false); }}
    onDrop={e => {
      e.preventDefault(); e.stopPropagation(); setDrag(false);
      if (canEdit && !progress) void open(readDroppedFiles(e.dataTransfer).files);
    }}>
    <input type="file" hidden multiple accept={accept} aria-label="Coupon 來源檔案" ref={picker}
      onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) void open(Promise.resolve(files)); }} />
    {error && <div role="alert" className="cp-notice cp-danger"><TriangleAlert /><span>{error}</span>
      <button aria-label="關閉提示" title="收起這則提示" onClick={() => setError("")}><X /></button></div>}
    {progress && <div className="cp-notice" role="status"><LoaderCircle className="animate-spin" /><span>{progress}</span>
      <button title="停止讀取檔案" onClick={() => {job.current?.abort(); setProgress("");}}>取消</button></div>}
    {drag && <div className="cp-drag-message"><ArrowUpFromLine />{circuit ? "放開以更換疊構，保留 Netlist 與 PDF" : "放開以加入檔案"}</div>}
    {circuit && plan && book ?
      <CouponReview key={revision+"-"+selected} book={book} plan={plan} pdf={circuit.pdf} canEdit={canEdit && !progress}
        reset={reset} replace={() => pick(".xlsx,.xlsm,.zip,.7z")} sheetPicker={sheetPicker} /> :
      <section className="cp-import" aria-label="COUPON_NETLIST 自動填入">
        <header><h2>COUPON_NETLIST 自動填入</h2>
          <p>加入三份檔案後自動配對，核對線名與 PDF，再下載填好的 Excel 副本。</p></header>
        <div className="cp-import-main">
          <div className="cp-drop">
            <ArrowUpFromLine />
            <h3>拖入檔案或資料夾</h3>
            <p>可一起加入，也支援 .7z、.zip 整包匯入</p>
            <Button disabled={!canEdit || !!progress} title="一次選好 Netlist、PDF 與疊構 Excel（也可選 .zip、.7z），會自動分到下面三格" onClick={() => pick()}><FolderOpen />選擇檔案</Button>
          </div>
          <div className="cp-slots">
            <div className="cp-bar"><h3>來源檔案</h3><span>已就緒 {ready} / 3</span></div>
            {slots.map(({key, icon: Icon, name, hint, accept: ext, purpose}, i) => {
              const file = key === "book" ? book?.source : inputs[key];
              if (i >= 3 && !file) return null;
              return <div className="cp-slot" key={key} data-type={key} data-ready={!!file}>
                <button disabled={!!progress || !canEdit} aria-label={(file ? "更換" : "選擇")+name} onClick={() => pick(ext)} title={(file ? `換一份${name}（目前：${file.name}）` : `選${name}（${hint}）`) + "：" + purpose}>
                  <span><Icon /></span>
                  <span><strong>{name}{file && <Check />}</strong><small>{file?.name || hint}</small></span>
                  {file ? <RefreshCw /> : <Plus />}
                </button>
                {file && <button disabled={!!progress || !canEdit} aria-label={"移除" + name} title={"移除這份" + name} onClick={() => {
                  if (key === "book") { setBooks([]); setSelected(0); }
                  else setInputs({...inputs, [key]: undefined});
                  setError("");
                }}><X /></button>}
              </div>;
            })}
            {book && <div className="cp-book-ready" role="status">
              {sheetPicker || <strong>{book.sheetName} · Netlist 在 {book.netCol} 欄</strong>}
              <p>讀到 {book.targets.length} 列規則 · {book.targets.slice(0,10).map(t => t.cell+(t.hidden ? "（隱藏）" : "")).join("、")}{book.targets.length > 10 && "…"}</p>
            </div>}
          </div>
        </div>
        <p className="cp-local"><ShieldCheck />{canEdit ? "檔案只在本機處理。可加選 pstxprt.dat 與 pstchip.dat 核對位號和接腳。" : "此帳號目前只有檢視權限。"}</p>
      </section>}
  </div>;
}
