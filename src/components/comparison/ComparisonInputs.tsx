import { useCallback, useEffect, useId, useMemo, useRef, useState, type Dispatch, type SetStateAction, type DragEvent, type InputHTMLAttributes } from "react";
import { Check, FilePlus2, FolderOpen, AlertCircle, Minus, PenLine, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { singleBoardFolder, addRevisionFiles, chosenFile, classifyRevision, filePath, fileMetadata, formatBytes, inspectRevision, removeRevisionFile, revisionChoices, revisionHints, roleReason, selectRevisionRole, roleMismatch, INPUT_ROLES, INPUT_ROLE_ACCEPT, INPUT_ROLE_DETAILS, NETLIST_ROLES, revisionBasis, type RevisionSelection } from "./files";
import type { EngineRuntime } from "./runtime";
import type { EngineMode } from "./engineSettings";
import type { InputRole } from "./types";
import { isFileDrag, readDroppedFiles } from "@/lib/droppedFiles";

import { directoryFiles, pickDirectory } from "./comparisonFolders";
import { ROLE_PURPOSE } from "./comparisonHints";
import { SkuPicker, type SkuPeekOptions, type SkuSideState } from "./ComparisonSkuPicker";

export type RevisionInput = RevisionSelection & { handle?: FileSystemDirectoryHandle };

export function ComparisonInputs({ side, step, label, onLabel, value, onChange, disabled, runtime, engineMode, canClassify, declaredOverride, single = false, skuOptions, onSku }: { side: "A" | "B"; step?: number; label: string; onLabel: (value: string) => void; value: RevisionInput; onChange: Dispatch<SetStateAction<RevisionInput>>; disabled: boolean; runtime: EngineRuntime; engineMode: EngineMode; canClassify: boolean; declaredOverride?: File; single?: boolean; skuOptions?: SkuPeekOptions; onSku?: (state?: SkuSideState) => void }) {
  const folder = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  // One hidden input serves every slot; the slot asking for a file is remembered until the dialog closes.
  const slot = useRef<HTMLInputElement>(null);
  const slotRole = useRef<InputRole | null>(null);
  const labelId = useId();
  const board = single ? "這張板子的" : side === "A" ? "舊版" : "新版";
  const inventory = useMemo(() => {
    try { return { data: inspectRevision(value.files), error: "" }; }
    catch (error) { return { data: null, error: error instanceof Error ? error.message : String(error) }; }
  }, [value.files]);
  const sourceFiles = value.files;
  const requestId = useRef(0);
  const picking = "正在依桌面版規則選檔…";
  const classStatus = value.classifying ? picking : value.classificationError;
  const needsBrowserPick = engineMode === "browser" && !value.classification;
  const classify = useCallback(async () => {
    const id = requestId.current + 1;
    requestId.current = id;
    const generation = runtime.generation;
    const current = () => requestId.current === id;
    onChange(latest => latest.files === sourceFiles ? { ...latest, classifying: true, classificationError: undefined } : latest);
    try {
      const report = await classifyRevision(runtime, sourceFiles);
      if (current() && runtime.generation === generation) onChange(latest => latest.files === sourceFiles ? { ...latest, classification: report, classifying: false } : latest);
    } catch (error) {
      if (!current()) return;
      const reason = (error instanceof Error ? error.message : String(error)).trim().split(/\r?\n/).filter(Boolean).at(-1);
      onChange(latest => latest.files === sourceFiles ? { ...latest, classification: undefined, classifying: false, classificationError: `自動選檔失敗，請重新選檔。原因：${reason || "引擎無法選檔。"}` } : latest);
    }
  }, [sourceFiles, runtime, onChange]);
  useEffect(() => {
    if (canClassify && sourceFiles.length && needsBrowserPick) void classify();
    else onChange(latest => latest.files === sourceFiles && latest.classifying ? { ...latest, classifying: false } : latest);
    // Switching sides, accounts or runtimes invalidates both a pending file read and its reply.
    return () => { requestId.current += 1; };
  }, [classify, canClassify, needsBrowserPick, onChange, sourceFiles]);
  const choices = revisionChoices(value);
  const dsnSide = !single && inventory.data && revisionBasis(inventory.data, choices) === "dsn";
  const required: InputRole[] = dsnSide ? ["dsn"] : NETLIST_ROLES;
  const roles = INPUT_ROLES.map(key => ({ key, ...INPUT_ROLE_DETAILS[key], required: required.includes(key) }));
  const hints = inventory.data && revisionHints(value, inventory.data);
  const rows = roles.map(role => {
    const candidates = inventory.data?.roles[role.key] ?? [];
    const chosen = inventory.data && chosenFile(inventory.data, role.key, choices);
    // Keep the proposed name visible while letting the user confirm that very
    // file. Selecting an already-active Radix item would not fire onValueChange.
    const selected = role.key === "pdf" && hints?.pdf ? "choose" : chosen ? filePath(chosen) : choices[role.key];
    const state = chosen ? "ready" : role.required ? "missing" : "optional";
    const status = chosen ? "已選取" : dsnSide && NETLIST_ROLES.includes(role.key) ? "沒有放，改用 DSN" : candidates.length > 1 && selected !== "" ? "待選來源" : role.required ? (value.files.length ? "這一版缺這份" : "尚未選擇") : selected === "" && value.manual?.[role.key] ? "不使用" : role.key === "bom" ? "強烈建議提供" : "選用，可不放";
    const selectionReason = inventory.data ? roleReason(value, role.key, inventory.data) : "";
    const reason = role.key === "i2c_declared" && declaredOverride
      ? `本次使用選用工具指定的 ${declaredOverride.name}。${selectionReason}` : selectionReason;
    return { role, candidates, selected, chosen, state, status, reason };
  });
  const readyCount = rows.filter(row => row.role.required && row.chosen).length;
  const chosenFor = (role: InputRole) => rows.find(row => row.role.key === role)?.chosen ?? undefined;
  // The SKU picker reads the DSN once the slots are settled; a server reads it only after it was asked to pick this side's files.
  const skuSettled = canClassify && !value.classifying && (engineMode === "browser" || Boolean(value.classification));
  const [dragging, setDragging] = useState(false);
  const [problem, setProblem] = useState("");
  // A delayed folder drop may finish after another source or result has already been selected.
  const changeFiles = (next: RevisionInput) => onChange(latest => latest.files === sourceFiles
    ? { ...next, classifying: engineMode === "browser" && next.files.length > 0 } : latest);
  // A folder is one whole version, so it replaces what was there. A folder with nothing usable is refused instead of wiping the panel.
  const loadFolder = (list: File[], handle?: FileSystemDirectoryHandle) => {
    if (!list.length) return;
    if (inspectRevision(list).ignored === list.length) { setProblem(`這個資料夾的 ${list.length} 份檔案裡沒有可用的工程檔，請確認選的是${board}資料夾。`); return; }
    setProblem("");
    changeFiles({ files: list, selected: {}, handle });
  };
  const chooseFolder = async () => {
    const generation = runtime.generation;
    try {
      const picker = pickDirectory();
      if (!picker) { folder.current?.click(); return; }
      const handle = await picker;
      const list = await directoryFiles(handle);
      if (generation === runtime.generation) loadFolder(list, handle);
    } catch (e) {
      if (generation !== runtime.generation || (e as Error).name === "AbortError") return;
      // A browser policy can refuse the folder dialog. The plain folder input still works there.
      if ((e as Error).name === "SecurityError" || (e as Error).name === "NotAllowedError") folder.current?.click();
      else setProblem("無法讀取資料夾。請重新選取、拖入資料夾或逐檔加入。");
    }
  };
  // Loose files are added to the version, so sources kept in different folders can be picked one after another.
  const addFiles = (list: File[]) => {
    if (!list.length) return;
    if (inspectRevision(list).ignored === list.length) { setProblem(`${list.length === 1 ? `「${list[0].name}」` : `這 ${list.length} 份檔案`}不是比對會用到的類型。可以放 Netlist .dat、BOM 用料表、電路圖 PDF、DSN 或 I²C 圖對照 CSV。`); return; }
    setProblem("");
    changeFiles(addRevisionFiles(value, list));
  };
  const pickSlot = (role: InputRole) => {
    const input = slot.current;
    if (!input) return;
    slotRole.current = role;
    input.accept = INPUT_ROLE_ACCEPT[role];
    input.value = "";
    input.click();
  };
  const fillSlot = (list: FileList | null) => {
    const role = slotRole.current;
    const file = list?.[0];
    if (!role || !file) return;
    const mismatch = roleMismatch(role, file);
    if (mismatch) { setProblem(mismatch); return; }
    setProblem("");
    changeFiles(addRevisionFiles(value, [file], role));
  };
  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    if (disabled || !isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!dragging) setDragging(true);
  };
  // A folder dragged in is read without Chrome's "upload N files to this site?" confirmation.
  const handleDrop = (event: DragEvent<HTMLElement>) => {
    if (disabled || !isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    setDragging(false);
    const generation = runtime.generation;
    const dropped = readDroppedFiles(event.dataTransfer);
    void dropped.files
      .then(list => { if (generation === runtime.generation) return dropped.hasDirectory ? loadFolder(list) : addFiles(list); })
      .catch(() => { if (generation === runtime.generation) setProblem("讀不到這個資料夾，請改用「選擇資料夾」。"); });
  };
  const directoryProps = { webkitdirectory: "" } as InputHTMLAttributes<HTMLInputElement>;
  return <section className="comparison-input-panel" aria-label={`${side} 版資料`} data-side={side} data-has-files={value.files.length > 0} data-ready={readyCount === required.length} data-dragging={dragging || undefined} onDragOver={handleDragOver} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false); }} onDrop={handleDrop}>
    <div className="comparison-input-heading">
      <span className="comparison-revision-mark">{single ? "單" : side}</span>
      <h2 title={step ? "步驟 " + step : undefined}>{single ? "單板資料" : side === "A" ? "舊版" : "新版"}</h2>
      {!inventory.error && <p className="comparison-required-summary" data-ready={readyCount === required.length} role="status">{readyCount === required.length ? <Check /> : <AlertCircle />}<span>{dsnSide ? "只用 DSN 比" : <>{single || readyCount === required.length ? "必要檔案" : "Netlist"} <strong>{readyCount}／{required.length}</strong></>}</span><span>{dsnSide ? "只比零件與屬性" : readyCount === required.length ? "已選齊" : `還需 ${required.length - readyCount} 份${single ? "" : "，或只放 DSN"}`}</span></p>}
      <div className="comparison-revision-name"><Label htmlFor={labelId}><PenLine />版本名稱（可改）</Label><Input id={labelId} aria-label={single ? "單板版本名稱" : `${side} 版名稱`} title={single ? "版本名稱會寫進報表。留空時使用選入的資料夾名稱，逐檔加入時使用 BOARD。" : "版本名稱會寫進報表檔名與比對紀錄，例如 EVT、DVT。"} value={label} onChange={event => onLabel(event.target.value)} placeholder={single ? singleBoardFolder(value.files) : side} maxLength={80} disabled={disabled} className="comparison-revision-label" /></div>
      <div className="comparison-file-actions"><Button variant="outline" className="comparison-folder-action" disabled={disabled} title="選這一版的資料夾，自動找出 Netlist、BOM、DSN 與線路圖 PDF；會取代這一版已選的檔案" onClick={() => void chooseFolder()}><FolderOpen />選擇資料夾</Button><Button variant="ghost" disabled={disabled} title="一次加入一份或多份檔案，原本選好的會保留" onClick={() => files.current?.click()}><FilePlus2 />加入檔案</Button>{value.files.length > 0 && <Button variant="ghost" disabled={disabled} aria-label={`清除 ${side} 版已選的檔案`} title="清掉這一版已選的全部檔案，重新選" onClick={() => { setProblem(""); onChange({ files: [], selected: {} }); }}><X />清除</Button>}</div>
    </div>
    {(engineMode === "server" || value.classificationError) && value.files.length > 0 && <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={disabled || value.classifying} title={engineMode === "server" ? "把這一邊的候選檔送到設定的伺服器選檔。開始檢查也會自動選檔，保留手動指定的來源。" : "重新依桌面版規則選出每個角色的來源。"} onClick={() => void classify()}>依桌面版規則自動選檔</Button>}
    {classStatus && <p className="comparison-input-footnote" role="status" title={classStatus}>{classStatus}</p>}
    {problem && <p className="comparison-alert comparison-input-problem" role="alert"><AlertCircle /><span>{problem}</span><Button variant="ghost" size="icon" aria-label="關閉這則提示" title="收起這則提示" onClick={() => setProblem("")}><X /></Button></p>}
    <input ref={folder} {...directoryProps} type="file" multiple className="sr-only" aria-label={`選取 ${side} 版資料夾`} onChange={event => { loadFolder(Array.from(event.target.files ?? [])); event.target.value = ""; }} disabled={disabled} />
    <input ref={files} type="file" multiple className="sr-only" aria-label={`選取 ${side} 版檔案`} accept=".dat,.xls,.xlsx,.csv,.htm,.html,.bom,.txt,.dsn,.pdf" onChange={event => { addFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} disabled={disabled} />
    <input ref={slot} type="file" className="sr-only" tabIndex={-1} aria-label={`選取 ${side} 版單一檔案`} onChange={event => { fillSlot(event.target.files); event.target.value = ""; }} disabled={disabled} />
    {inventory.error ? <p className="comparison-alert" role="alert">{inventory.error}</p> : <div className="comparison-input-inventory" role="table" aria-label={board + "檔案"}>
      <div role="row" className="comparison-input-file ac-file-head">{["狀態", "檔案", "檔名", "修改時間／大小", "選檔依據", "操作"].map(name => <span key={name} role="columnheader">{name}</span>)}</div>
      {rows.map(({ role, candidates, selected, chosen, state, status, reason }) => {
      return <div key={role.key} role="row" className="comparison-input-file" data-slot={role.key} data-dsn-fallback={dsnSide && NETLIST_ROLES.includes(role.key) || undefined} data-state={state} data-required={Boolean(role.required)}>
        <span role="cell" title={status} aria-label={status} className={chosen ? "comparison-good" : state === "missing" ? "comparison-missing" : "text-muted-foreground"}>{chosen ? <Check /> : state === "missing" ? <AlertCircle /> : <Minus />}</span>
        <span role="cell" className="comparison-file-role" title={role.label + " · " + role.hint}>{({ pstxnet: "連線", pstxprt: "零件", pstchip: "接腳", bom: "BOM", dsn: "DSN", pdf: "線路圖 PDF", i2c_declared: "I²C 對照" })[role.key]}{role.required && " *"}</span>
        <div role="cell" className="comparison-file-evidence">{(candidates.length > 1 || candidates.length === 1 && (!role.required || !chosen)) ? <Select value={selected === "" && !role.required ? "skip" : selected || "choose"} onValueChange={path => onChange(selectRevisionRole(value, role.key, path === "skip" ? "" : path))} disabled={disabled}><SelectTrigger title={chosen ? `換成已加入的另一份檔案；目前用 ${filePath(chosen)}` : `已加入 ${candidates.length} 份可用的檔案，從中選一份作為${role.label}`} aria-label={`${side} 版${role.label}來源`} className="comparison-file-source"><SelectValue placeholder="選擇來源">{chosen ? chosen.name : selected === "" && !role.required ? "不使用" : "選擇來源"}</SelectValue></SelectTrigger><SelectContent>{!role.required && <SelectItem value="skip" title="這個角色在本次比對中不使用檔案。">不使用</SelectItem>}<SelectItem value="choose" disabled>有 {candidates.length} 份，請選一份</SelectItem>{candidates.map(file => <SelectItem value={filePath(file)} key={filePath(file)} title={`使用 ${filePath(file)} 作為這個角色的來源。`}>{filePath(file)}</SelectItem>)}</SelectContent></Select> : <span className="comparison-file-name" data-empty={!chosen || undefined} title={chosen ? filePath(chosen) : ""}>{chosen ? chosen.name : role.required && !candidates.length ? `${role.hint}（${status}）` : status}</span>}
          {chosen && filePath(chosen) !== chosen.name && <small className="comparison-source-path" title={filePath(chosen)}>{filePath(chosen)}</small>}
        </div>
        {chosen ? <>
          <span role="cell" className="comparison-file-meta">{fileMetadata(chosen)}</span>
          <span role="cell" className="comparison-file-reason" title={reason}>{reason || "—"}</span>
        </> : <span role="cell" className="comparison-file-purpose" title={reason ? `${ROLE_PURPOSE[role.key]}。${reason}` : ROLE_PURPOSE[role.key]}>{ROLE_PURPOSE[role.key]}</span>}
        <div role="cell" className="comparison-slot-actions">
          <Button type="button" size="sm" variant={chosen ? "ghost" : "outline"} className="comparison-slot-pick" data-labelled={!chosen || undefined} disabled={disabled} title={chosen ? "換成另一份檔案" : `從電腦選一份檔案，當作這一版的「${role.label}」（${role.hint}）`} aria-label={`${chosen ? "更換" : "選擇"} ${side} 版${role.label}`} onClick={() => pickSlot(role.key)}>{chosen ? <PenLine /> : <><FilePlus2 /><span>選檔</span></>}</Button>
          {chosen && (!role.required || role.key === "dsn") && <Button type="button" size="icon" variant="ghost" className="comparison-slot-remove" disabled={disabled} aria-label={`移除 ${side} 版${role.label}`} title="移除這份檔案" onClick={() => changeFiles(removeRevisionFile(value, filePath(chosen)))}><X /></Button>}
        </div>
      </div>;
    })}</div>}
    {!inventory.error && <SkuPicker side={side} dsn={chosenFor("dsn")} pstxprt={chosenFor("pstxprt")} bom={chosenFor("bom")} settled={skuSettled} runtime={runtime} engineMode={engineMode} disabled={disabled} options={skuOptions} onSku={onSku} />}
    {hints && [hints.pick, hints.pdf, hints.bom, hints.mixed, !single && hints.dsn].filter(Boolean).map(hint => <p key={hint} className="comparison-input-warning" role="status"><AlertCircle /><span className="min-w-0 [overflow-wrap:anywhere]">{hint === hints.pick && NETLIST_ROLES.some(role => value.manual?.[role]) && "桌面版預選時的說明："}{hint}</span></p>)}
    <p className="comparison-input-footnote" title="可以把整個資料夾拖到這裡，拖曳不會跳確認視窗。">{value.files.length ? `可將資料夾拖到這裡，拖曳不會跳確認視窗。${value.files.length} 份檔案 · ${formatBytes(inventory.data?.totalBytes ?? 0)}${inventory.data?.ignored ? ` · ${inventory.data.ignored} 份用不到的檔案已略過，不會讀取` : ""}` : "可以把整個資料夾拖到這裡。"}</p>
  </section>;
}
