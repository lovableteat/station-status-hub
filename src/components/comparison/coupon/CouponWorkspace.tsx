import { useEffect, useRef, useState } from "react";
import { Archive, CheckCircle2, FileSpreadsheet, FileText, FolderOpen, LoaderCircle, Network, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readDroppedFiles } from "@/lib/droppedFiles";
import { loadComparisonPdfReader } from "../pdfResources";
import { analyze, parseNets } from "./couponModel";
import { indexPdf } from "./couponPdf";
import { readCouponBook } from "./couponWorkbook";
import CouponReview from "./CouponReview";
import "./coupon.css";

const slots = [
  { key: "net", icon: Network, name: "Allegro Netlist", hint: "pstxnet.dat", test: /^pstxnet\.dat$/i },
  { key: "pdf", icon: FileText, name: "原理圖 PDF", hint: "含線名與位號", test: /\.pdf$/i },
  { key: "book", icon: FileSpreadsheet, name: "疊構 Excel", hint: "Physical Rule · .xlsm / .xlsx", test: /\.xls[mx]$/i },
  { key: "parts", icon: Network, name: "零件表", hint: "pstxprt.dat", test: /^pstxprt\.dat$/i },
  { key: "chips", icon: Network, name: "元件定義", hint: "pstchip.dat", test: /^pstchip\.dat$/i },
] as const;
type Inputs = Partial<Record<typeof slots[number]["key"], File>>;
const accept = ".7z,.zip,.dat,.pdf,.xlsm,.xlsx";
const message = (e: unknown) => e instanceof Error ? e.message : "無法讀取檔案，請重新選擇。";

async function readSources(files: File[], signal: AbortSignal) {
  const inputs: Inputs = {};
  function add(file: File) {
    if (/^(~\$|\._)/.test(file.name)) return;
    const slot = slots.find(s => s.test.test(file.name));
    if (!slot) return;
    if (inputs[slot.key]) throw new Error("找到多份「" + slot.name + "」，請單獨選取同一版的檔案。");
    inputs[slot.key] = file;
  }
  for (const file of files) {
    signal.throwIfAborted();
    if (!/\.(zip|7z)$/i.test(file.name)) { add(file); continue; }
    const { readMaterialSpecDocument } = await import("../../api-management/materialSpecDocumentReaders");
    const { children } = await readMaterialSpecDocument(file.name, file, signal);
    for (const {name, bytes} of children ?? []) {
      if (!/\.(dat|pdf|xls[mx])$/i.test(name)) continue;
      add(new File([new Uint8Array(bytes)], name.replace(/^.*[\\/]/, "")));
    }
  }
  if (!Object.keys(inputs).length) throw new Error("沒有找到 Netlist、PDF 或疊構 Excel。請選取原檔或完整壓縮包。");
  return inputs;
}

async function inspect(inputs: Inputs, signal: AbortSignal, progress: (s: string) => void) {
  if (!inputs.net || !inputs.book || !inputs.pdf) return;
  progress("讀取 Netlist 與疊構規則");
  const [net, parts, chips, book, load, buffer] = await Promise.all([
    inputs.net.text(), inputs.parts?.text(), inputs.chips?.text(), readCouponBook(inputs.book),
    loadComparisonPdfReader(), inputs.pdf.arrayBuffer(),
  ]);
  signal.throwIfAborted();
  const nets = parseNets(net);
  const task = load(buffer);
  const release = () => { void task.destroy().catch(() => undefined); };
  signal.addEventListener("abort", release, { once: true });
  try {
    const pdf = await task.promise;
    const locate = await indexPdf(pdf, signal, progress);
    const plan = analyze(nets, book.targets, locate, parts, chips);
    if (!plan.rows.length) throw new Error("Netlist 沒有可供比對的訊號。");
    return { book, pdf, plan };
  } catch (e) {
    signal.removeEventListener("abort", release);
    if (!signal.aborted) release();
    throw e;
  }
}

export default function CouponWorkspace({ canEdit }: { canEdit: boolean }) {
  const [inputs, setInputs] = useState<Inputs>({});
  const [result, setResult] = useState<Awaited<ReturnType<typeof inspect>>>();
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const job = useRef<AbortController>();
  useEffect(() => () => job.current?.abort(), []);
  function reset() {
    job.current?.abort();
    setProgress(""); setError(""); setInputs({}); setResult(undefined);
  }
  async function open(files: Promise<File[]>) {
    if (!canEdit || progress) return;
    job.current?.abort();
    const { signal } = job.current = new AbortController();
    setError(""); setProgress("正在整理檔案…");
    try {
      const incoming = await readSources(await files, signal);
      signal.throwIfAborted();
      const next = { ...inputs, ...incoming };
      setInputs(next);
      const data = await inspect(next, signal, s => { if (!signal.aborted) setProgress(s); });
      if (!signal.aborted) setResult(data);
    } catch (e) {
      if (!signal.aborted) setError(message(e));
    } finally {
      if (!signal.aborted) setProgress("");
    }
  }
  if (result) return <CouponReview {...result} canEdit={canEdit} reset={reset} />;
  return <section className="coupon cp-import" aria-label="COUPON_NETLIST 自動填入">
    <header>
      <h2>COUPON_NETLIST 自動填入</h2>
      <p>依測試類型和阻抗配對，點選異常就能回到原理圖。確認後下載填好的 Excel 副本。</p>
    </header>
    <div className="cp-drop" data-drag={drag}
      onDragOver={e => { e.preventDefault(); e.stopPropagation(); setDrag(true); }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false); }}
      onDrop={e => {
        e.preventDefault(); e.stopPropagation(); setDrag(false);
        if (canEdit && !progress) void open(readDroppedFiles(e.dataTransfer).files);
      }}>
      <input type="file" hidden multiple accept={accept} aria-label="Coupon 來源檔案" ref={picker}
        onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) void open(Promise.resolve(files)); }} />
      {progress ? <><LoaderCircle className="animate-spin" /><h3 role="status">{progress}</h3>
        <Button variant="outline" onClick={reset}>取消</Button></> :
        <><Archive /><h3>拖入整包 .7z 或 .zip</h3>
          <p>也可以拖入資料夾，或分次加入下列三種檔案。檔案備齊就會開始分析。</p>
          <Button disabled={!canEdit} onClick={() => picker.current?.click()}><FolderOpen />選擇檔案</Button></>}
    </div>
    {error && <p role="alert" className="cp-danger">{error}</p>}
    <div className="cp-slots">
      {slots.map(({key, icon: Icon, name, hint}, i) => {
        const file = inputs[key];
        if (i >= 3 && !file) return null;
        return <div key={key} data-ready={!!file}>
          {file ? <CheckCircle2 /> : <Icon />}
          <div><strong>{name}</strong><p title={file?.name}>{file?.name || hint}</p></div>
          {file && <button disabled={!!progress} aria-label={"移除" + name} onClick={() => setInputs({...inputs, [key]: undefined})}><X /></button>}
        </div>;
      })}
    </div>
    <p>{canEdit ? "檔案只在本機處理。若有 pstxprt.dat 與 pstchip.dat，請一併加入以核對位號和元件。" : "此帳號目前只有檢視權限。"}</p>
  </section>;
}
