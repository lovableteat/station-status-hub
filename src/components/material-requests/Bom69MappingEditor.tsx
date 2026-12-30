import { useId, useMemo, useState, type ReactNode } from "react";
import { Check, ChevronDown, SlidersHorizontal, Table2, TriangleAlert, WandSparkles } from "lucide-react";
import type { NvBomFile, NvBomMapping, NvBomSheet } from "./nvBomCompare";
import { findNvBomTable, readNvBomItems, readNvBomLayoutAt } from "./bomCompareSources";
import { guessManual69, readManual69, type Manual69 } from "./bomCompare69";
import { check69Scope } from "./bom69Scope";
import { Bom69Grid } from "./Bom69Grid";
import { Bom69PairPreview } from "./Bom69PairPreview";
import "./bom69MappingEditor.css";

type NvLayout = { sheet: number; mapping: NvBomMapping; scope?: string };
type Props = {
  ownBook: NvBomFile;
  nvBook: NvBomFile;
  ownLayout: Manual69;
  nvLayout: NvLayout & { basis?: string };
  allowUnchanged?: boolean;
  onApply: (own: Manual69, nv: NvLayout) => void;
  onCancel: () => void;
};
const ownFields = {
  refs: "位號", pn: "PEGA 料號", name: "品名", spec: "規格", maker: "廠牌", mpn: "廠商料號",
  qty: "數量", mount: "安裝方式", approval: "承認狀態", fitted: "上件狀態",
};
const nvFields = {
  refs: "位號", partNumber: "NV 料號", description: "品名／描述", manufacturer: "廠牌", mpn: "廠商料號", qty: "數量",
};
const count = (n: number) => n.toLocaleString("zh-TW");
const short = (s = "", max = 40) => {
  const value = s.trim().replace(/\s+/g, " ");
  return value.length > max ? value.slice(0, max) + "…" : value;
};
function letter(n: number): string {
  return n > 0 ? letter(Math.floor((n - 1) / 26)) + String.fromCharCode(65 + (n - 1) % 26) : "";
}

const targets = { refs: "位號", partNumber: "料號", description: "品名", manufacturer: "廠牌", mpn: "廠商料號" };
type Target = keyof typeof targets;
const keys = Object.keys(targets) as Target[];

// Prefer a real placement over a CPU sub-board name or a document in the first data row.
// Keep unnamed columns selectable, including those beyond the last named header.
function samples(sheet: NvBomSheet, headerRow: number, example?: number) {
  const names = sheet.rows[headerRow - 1] ?? [];
  const first = example ? sheet.rows[example - 1] : undefined;
  const values = new Map<number, string>();
  for (let i = headerRow; i < sheet.rows.length; i++) {
    sheet.rows[i]?.forEach((value, j) => {
      if (!values.has(j) && value?.trim()) values.set(j, short(value));
    });
  }
  const width = sheet.rows.reduce((max, row) => Math.max(max, row.length), names.length);
  return Array.from({ length: width }, (_, i) => {
    const name = short(names[i], 26) || "無欄名";
    const sample = short(first?.[i]) || values.get(i) || "沒有資料";
    return letter(i + 1) + " 欄 " + name + " → " + sample;
  });
}

function sameColumns<T extends { headerRow: number }>(a: T, b: T) {
  return Object.keys(a).every(k => a[k as keyof T] === b[k as keyof T]);
}

function preview<T>(sheet: NvBomSheet, mapping: Manual69 | NvBomMapping, read: () => T) {
  try {
    if (!sheet || sheet.rows.length < 2) throw new Error("這個工作表沒有可讀的資料，請換一張工作表。");
    if (!Number.isInteger(mapping.headerRow) || mapping.headerRow < 1 || mapping.headerRow >= sheet.rows.length) {
      throw new Error("請輸入表頭列號，範圍是 1 到 " + (sheet.rows.length - 1) + "。");
    }
    if (!mapping.refs) throw new Error("請選擇位號欄，例如有 C25_C0P9、R1 的那一欄。");
    if ("pn" in mapping && !mapping.pn) throw new Error("請選擇 PEGA 料號欄。");
    if ("partNumber" in mapping && !mapping.partNumber && !mapping.description && !mapping.mpn) {
      throw new Error("請再選一欄辨識 NV 用料，NV 料號、品名或廠商料號都可以。");
    }
    const used = new Map<number, string>();
    const labels = "pn" in mapping ? ownFields : nvFields;
    for (const [key, label] of Object.entries(labels)) {
      const n = mapping[key as keyof typeof mapping];
      if (!n) continue;
      if (used.has(n)) throw new Error("「" + used.get(n) + "」與「" + label + "」都選了 " + letter(n) + " 欄，請改選其中一項。");
      used.set(n, label);
    }
    return { result: read(), error: "" };
  } catch (err) {
    return { result: undefined, error: err instanceof Error ? err.message : "讀不到資料，請確認工作表和表頭列。" };
  }
}

function headerValid(sheet: NvBomSheet, row: number) {
  return Number.isInteger(row) && row > 0 && row < sheet.rows.length;
}

function Panel<K extends string>({ side, book, sheet, mapping, names, refs, example, error, warning, gridKey, onDetect, onHeader, onColumn, children }: {
  side: "69" | "nv"; book: NvBomFile; sheet: number;
  mapping: Record<NoInfer<K>, number | null> & { headerRow: number }; names: Record<K, string>;
  refs: string[]; example?: number; gridKey?: NoInfer<K>; error: string; warning: string;
  onDetect: (sheet?: number) => void; onHeader: (row: number) => void;
  onColumn: (key: K, column: number | null) => void;
  children: (field: (key: K, label?: string) => ReactNode) => ReactNode;
}) {
  const active = book.sheets[sheet];
  const { headerRow } = mapping;
  const headers = useId();
  const options = useMemo(() => headerValid(active, headerRow) ? samples(active, headerRow, example) : [],
    [active, headerRow, example]);
  const field = (key: K, label = names[key]) => {
    const required = key === "refs" || key === "pn";
    const col = mapping[key];
    return <label className="b69-map-row">
      <span>{label}{required && <em>必選</em>}</span>
      <select name={key} value={col ?? ""} title={col ? options[col - 1] : undefined}
        required={required} aria-invalid={required && !col} disabled={!options.length}
        onChange={e => onColumn(key, Number(e.target.value) || null)}>
        <option value="">{required ? "請選擇欄位" : "不使用這一欄"}</option>
        {options.map((option, i) => <option key={i} value={i + 1}>{option}</option>)}
      </select>
    </label>;
  };
  const title = side === "69" ? "69 BOM" : "NV BOM";
  return <section className="b69-map-panel" data-side={side} aria-label={title + " 欄位"}>
    <header>
      <div><h4>{title}</h4><p title={book.name}>{book.name}</p></div>
      <button type="button" className="b69-map-auto" onClick={() => onDetect()}
        title="重新偵測這份檔案的工作表、表頭和欄位"><WandSparkles size={15} />自動偵測</button>
    </header>
    <div className="b69-map-source">
      <label>工作表
        <select value={sheet} onChange={e => onDetect(Number(e.target.value))}>
          {book.sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
        </select>
      </label>
      <label>表頭列
        <input type="number" list={headers} min={1} max={Math.max(1, active.rows.length - 1)} value={headerRow || ""}
          aria-invalid={!headerValid(active, headerRow)} title="Excel 裡寫著欄位名稱的那一列"
          onChange={e => onHeader(Number(e.target.value))} />
        <datalist id={headers}>
          {active.rows.slice(0, Math.min(60, active.rows.length - 1)).map((row, i) => {
            const cells = row.filter(Boolean).slice(0, 4).map(s => short(s, 14));
            return cells.length ? <option key={i} value={i + 1} label={cells.join(" · ")} /> : null;
          })}
        </datalist>
      </label>
    </div>
    {gridKey ? <Bom69Grid title={title} sheet={active} header={headerRow} example={example} letters={options.map((_, i) => letter(i + 1))}
      label={gridKey === "spec" ? "廠牌／料號" : names[gridKey]} selected={mapping[gridKey]}
      onPick={col => onColumn(gridKey, col)} /> : <div className="b69-map-fields">{children(field)}</div>}
    <div className="b69-map-preview" aria-live="polite" hidden={!!gridKey && !error && !warning}>
      {error ? <p role="alert">{error}</p> : <>
        {!gridKey && <><strong>{count(refs.length)} 個位號</strong> {refs.slice(0, 4).join("、")}{refs.length > 4 && "…"}</>}
        {warning && <p><TriangleAlert size={14} />{warning}</p>}
      </>}
    </div>
  </section>;
}

function More({ children }: { children: ReactNode }) {
  return <details><summary><ChevronDown size={15} />更多欄位</summary>{children}</details>;
}

export function Bom69MappingEditor({ ownBook, nvBook, ownLayout, nvLayout, allowUnchanged, onApply, onCancel }: Props) {
  const [own, setOwn] = useState(ownLayout);
  const [nv, setNv] = useState<NvLayout>(() => ({
    sheet: nvLayout.sheet, mapping: nvLayout.mapping, ...(nvLayout.scope && { scope: nvLayout.scope }),
  }));
  const [split, setSplit] = useState(!!(own.maker || own.mpn));
  const [target, setTarget] = useState<Target>("refs");
  const [full, setFull] = useState(false);
  const ownTarget = ({
    refs: "refs", partNumber: "pn", description: "name", manufacturer: split ? "maker" : "spec", mpn: split ? "mpn" : "spec",
  } as const)[target];
  const left = useMemo(() => preview(ownBook.sheets[own.sheet], own, () => readManual69(ownBook, own)), [ownBook, own]);
  const right = useMemo(() => {
    const sheet = nvBook.sheets[nv.sheet];
    return preview(sheet, nv.mapping, () => readNvBomItems(sheet, nv.mapping, { scope: nv.scope }));
  }, [nvBook, nv]);
  const a = left.result, b = right.result;
  const check = a && b ? check69Scope(a, b, nvBook.name) : undefined;
  const ownRefs = [...new Set(a?.parts.map(p => p.ref))];
  const nvRefs = [...new Set(b?.items.flatMap(p => p.refs))];
  const changed = !sameColumns(own, ownLayout) || nv.sheet !== nvLayout.sheet
    || nv.scope !== nvLayout.scope || !sameColumns(nv.mapping, nvLayout.mapping);
  const previewing = changed || allowUnchanged || nvLayout.basis === "content";
  const ready = previewing && !!check && !!check.own && !!check.nv;
  const detect69 = (sheet?: number, header?: number) => {
    const m = guessManual69(ownBook, sheet, header);
    setOwn(m);
    setSplit(!!(m.maker || m.mpn));
  };
  const updateNv = (sheet: number, mapping: NvBomMapping) => {
    const scope = sheet === nvLayout.sheet && mapping.headerRow === nvLayout.mapping.headerRow ? nvLayout.scope : undefined;
    setNv({ sheet, mapping, ...(scope && { scope }) });
  };
  const detectNv = (index?: number) => {
    const hit = findNvBomTable(index === undefined ? nvBook : { ...nvBook, sheets: [nvBook.sheets[index]] });
    const sheet = index ?? hit?.sheet ?? nv.sheet;
    updateNv(sheet, hit?.mapping ?? readNvBomLayoutAt(nvBook.sheets[sheet], 1));
  };
  const ownWarning = !own.name ? "沒選品名，可能讀不到規格。"
    : split ? (!own.maker || !own.mpn ? "廠牌或廠商料號未選，無法完整核對。" : "")
    : !own.spec ? "沒選規格，可能讀不到廠牌與廠商料號。" : "";
  const nvWarning = !nv.mapping.manufacturer || !nv.mapping.mpn ? "缺廠牌或廠商料號，只能核對已提供的資料。"
    : !nv.mapping.description ? "沒選品名，無法核對規格。"
    : !nv.mapping.partNumber ? "沒選 NV 料號，結果中會留白。"
    : b && !b.items.some(item => item.sources.some(s => s.mpn && s.manufacturer && !s.ambiguousMaker))
      ? "沒有讀到能配對的廠牌和廠商料號，請確認這兩欄。" : "";
  const splitControl = <label className="b69-map-split"><input type="checkbox" checked={split} onChange={e => {
    setSplit(e.target.checked);
    if (!e.target.checked) setOwn({ ...own, maker: null, mpn: null });
  }} />廠牌與廠商料號分欄</label>;
  return <div className="b69-map" data-grid={!full || undefined}>
    <div className="b69-map-head">
      <div><h3>手動調整比對</h3><p>{full ? "選擇每個欄位，確認右側範例。" : "先選要調整的項目，再點兩張表中對應的欄位。"}</p></div>
      <div className="b69-map-match" aria-live="polite">
        <span>69 位號 <b>{a ? count(ownRefs.length) : "—"}</b></span>
        <span>NV 位號 <b>{b ? count(nvRefs.length) : "—"}</b></span>
        <strong data-warning={check?.warning || undefined}>共同位號 {check ? count(check.both) : "—"}</strong>
      </div>
    </div>
    {check?.warning && <p className="b69-map-warning"><TriangleAlert size={16} />{check.warning}，請確認選到同一張板子和正確的位號欄。</p>}
    <div className="b69-map-tools">
      {!full && <div role="group" aria-label="要調整的項目">
        {keys.map(key => <button key={key} type="button" data-field={key}
          aria-pressed={key === target} onClick={() => setTarget(key)}>{targets[key]}</button>)}
      </div>}
      {!full && (target === "manufacturer" || target === "mpn") && splitControl}
      <button type="button" className="b69-map-toggle" onClick={() => setFull(!full)}>
        {full ? <><Table2 size={16} />回到表格選欄</> : <><SlidersHorizontal size={16} />完整設定</>}
      </button>
    </div>
    <div className="b69-map-scroll">
      <Panel side="69" book={ownBook} sheet={own.sheet} mapping={own} names={ownFields} gridKey={full ? undefined : ownTarget}
        example={a?.parts[0]?.line} refs={ownRefs} error={left.error} warning={ownWarning} onDetect={detect69}
        onHeader={n => headerValid(ownBook.sheets[own.sheet], n) ? detect69(own.sheet, n) : setOwn({ ...own, headerRow: n })}
        onColumn={(k, v) => setOwn({ ...own, [k]: v })}>
        {field => <>
          {field("refs")}{field("pn")}{field("name")}
          {split ? <>{field("maker")}{field("mpn")}</> : field("spec", "廠牌／料號")}
          {splitControl}
          <More>{split && field("spec")}{field("qty")}{field("mount")}{field("fitted")}{field("approval")}</More>
        </>}
      </Panel>
      <Panel side="nv" book={nvBook} sheet={nv.sheet} mapping={nv.mapping} names={nvFields} gridKey={full ? undefined : target}
        example={b?.items[0]?.row} refs={nvRefs} error={right.error} warning={nvWarning} onDetect={detectNv}
        onHeader={n => updateNv(nv.sheet, headerValid(nvBook.sheets[nv.sheet], n)
          ? readNvBomLayoutAt(nvBook.sheets[nv.sheet], n) : { ...nv.mapping, headerRow: n })}
        onColumn={(k, v) => updateNv(nv.sheet, { ...nv.mapping, [k]: v })}>
        {field => <>
          {field("refs")}{field("partNumber")}{field("description")}{field("manufacturer")}{field("mpn")}
          <More>{field("qty")}</More>
        </>}
      </Panel>
      {!full && a && b && <Bom69PairPreview own={ownRefs} nv={nvRefs} />}
    </div>
    <footer>
      <span>{!check ? "請先補齊必選欄位並確認有讀到位號。" : previewing ? "目前是預覽，套用後才會重新比對。" : "尚未變更欄位。"}</span>
      <button type="button" onClick={onCancel}>取消</button>
      <button type="button" disabled={!ready} onClick={() => ready && onApply(own, nv)}>
        <Check size={16} />套用並重新比對
      </button>
    </footer>
  </div>;
}
