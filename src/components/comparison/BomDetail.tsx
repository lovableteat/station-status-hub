import { Fragment, type ReactNode } from "react";
import { ArrowRight, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  CAT_ZH, FIELD_RESULT_ZH, FIELD_ZH, KIND_ZH, RATING_RESULT_ZH, ROLE_ZH, SKIP_ZH, SRC_ZH, TAG_ZH,
  clsText, conflictText, rawRows, specOf, type BomLookup, type BomPart, type NoBomRow, type ReviewItem, type Side,
} from "./bomLookup";
import { fields, sides, type BomModel } from "./bomPage";

const tones: Record<string, string> = {
  SPEC_SAME: "same", MPN_SAME: "same", SPEC_DIFF: "error", RATING_LOWER: "error", MPN_CHANGED: "error",
  MPN_SET_CHANGED: "warning", MPN_SUSPECT: "warning", MPN_UNVERIFIED_SIDE: "warning", SOURCE_CONFLICT: "warning",
  ONLY_A: "info", ONLY_B: "info",
};
const reasons: Record<string, string> = {
  INPUT_PART_MISSING: "圖面有這顆零件，同版的網路表沒有", INPUT_NEIGHBOR_MISSING: "同一條線上有零件未列入網路表",
  IMPACT_UNCONFIRMED: "網路表缺零件，無法排除影響", INPUT_SOURCE_UNRELIABLE: "圖面與網路表不一致",
  NO_MPN_IN_BOM: "這列沒有廠商料號可核對", NO_MPN_EVIDENCE: "兩版都缺少足夠的廠商料號資料",
  MPN_MULTI_CANDIDATE: "廠商料號不只一個，清單可能不完整", VALUE_UNREADABLE: "值、尺寸或耐壓讀不出來",
  SOURCE_CONFLICT_OPEN: "資料來源互相不符，無法判定",
};

export function BomTags({ tags, counts }: { tags: string[]; counts?: Record<string, number> }) {
  return <span className="bom-tags">{tags.map(t => <span key={t} className="bom-tag" data-tone={tones[t]}>
    {TAG_ZH[t] || t}{counts && " " + counts[t]}</span>)}</span>;
}

export function DrawingMarks({ row, side, short }: { row: NoBomRow; side: Side; short?: boolean }) {
  return <span className="bom-tags">{row.marks[side].map(([text, kind], i) =>
    short && (kind === "warn" || kind === "note") ? null :
      <span key={i} className="bom-mark" data-tone={kind} title={text}>{text}</span>)}</span>;
}

type ReviewProps = { items: ReviewItem[]; onReview: (key: string) => void; detail?: boolean };
export function BomItems({ items, onReview, detail }: ReviewProps) {
  if (!items.length) return detail ? <p className="ac-muted">沒有相關審查項次，仍請核對零件資料。</p> : null;
  return <div className={detail ? "bom-related" : "bom-links"}>{items.map(item => <div key={item.key}>
    {item.hidden ? <span className="ac-muted">#{item.n}（設定隱藏）</span> :
      <Button variant="link" title={"到審查追蹤看這一筆：" + item.title} aria-label={"查看審查項次 #" + item.n} onClick={e => {
        e.stopPropagation(); onReview(item.key);
      }}>#{item.n}</Button>}
    {detail && <span>{item.title}</span>}
  </div>)}</div>;
}

function PairRow({ label, cell }: { label: ReactNode; cell: (s: Side) => ReactNode }) {
  return <tr><th scope="row">{label}</th>{sides.map(s => <td key={s}>{cell(s) || "—"}</td>)}</tr>;
}

function CompareTable({ data, children }: { data: BomLookup; children: ReactNode }) {
  return <table className="bom-pair"><thead><tr><th /><th>A 版 {data.sides.A.label}</th><th>B 版 {data.sides.B.label}</th></tr></thead>
    <tbody>{children}</tbody></table>;
}

function candidates(p: BomPart, s: Side, f: typeof fields[number]) {
  const original = p.side[s];
  const lines = new Set<string>();
  for (const read of original.reads ?? []) {
    const source = (SRC_ZH[read.src] || read.src) + (read.src.startsWith("BOM") && original.row ? " 第 " + original.row + " 列" : "");
    if (read[f]) lines.add(read[f] + "　" + source + "：" + read.text);
    if (f === "value" && read.skip) lines.add("未採用 " + source + "：" + read.text + "（" + (SKIP_ZH[read.skip] || read.skip) + "）");
  }
  return [...lines].join("\n") || "讀不到";
}

function Specifications({ part: p, data }: { part: BomPart; data: BomLookup }) {
  const sources = (s: Side) => {
    const { header, rows } = data.bom[s];
    return p.mpn[s].strong.map(m => {
      for (const [row] of p.side[s].rows) {
        const col = rows[row]?.findIndex((x, i) => i < header.length && x.toUpperCase().includes(m));
        if (col >= 0) return "第 " + row + " 列 " + header[col];
      }
      return "—";
    }).join("\n");
  };
  return <CompareTable data={data}>
    {sides.some(s => !p.in_bom[s] || !p.in_netlist[s]) && <PairRow label="資料狀態" cell={s =>
      p.in_bom[s] ? p.in_netlist[s] ? "兩份都有" : "網路表無此零件" : p.in_netlist[s] ? "BOM 無此零件" : "本版無此零件"} />}
    {!p.kind ? <>
      <PairRow label="BOM 的 MPN" cell={s => <>{p.mpn[s].strong.join("\n") || "沒有"}
        {!p.mpn[s].strong_complete && p.in_bom[s] && <small>清單可能不完整</small>}</>} />
      <PairRow label="來源" cell={sources} />
      <PairRow label="線路圖名稱" cell={s => p.mpn[s].weak.join("\n") || p.side[s].value} />
    </> : fields.filter(f => f !== "rating" || p.kind === "cap").map(f => {
      const verdict = p.fields?.[f] ?? "";
      return <Fragment key={f}>
        <PairRow label={FIELD_ZH[f] + "候選"} cell={s => candidates(p, s, f)} />
        <PairRow label="顯示用保留值" cell={s => {
          const src = p.spec?.[s]?.[f]?.src;
          return specOf(p, s, f) ? <>{specOf(p, s, f)}<small>取自 {SRC_ZH[src] || src || "不明"}</small></> : "讀不到";
        }} />
        <tr><th scope="row">最終判定</th><td colSpan={2}><b>{(f === "rating" && RATING_RESULT_ZH[verdict]) || FIELD_RESULT_ZH[verdict] || "沒有比（不是兩版都有）"}</b></td></tr>
      </Fragment>;
    })}
    <PairRow label={<>公司料號<small>僅供參考</small></>} cell={s => p.company_pn[s]} />
  </CompareTable>;
}

function RawBom({ data, part }: { data: BomLookup; part: BomPart }) {
  return <>{sides.map(s => {
    const rows = rawRows(data, part, s);
    const bom = data.bom[s];
    return <Fragment key={s}>{!rows.length && <p className="ac-muted">{s} 版 · {data.sides[s].bom_file || "沒有 BOM"} · {part.in_bom[s] ? "沒有原始列" : "無此零件"}</p>}
      {rows.map(({ row, role, used, alt }, i) => <div className="bom-raw" key={i}>
        <b>{s} 版第 {row} 列</b> {alt || ROLE_ZH[role] || role} {used && <span className="bom-tag" data-tone="same">引擎採用</span>}
        <small>{data.sides[s].bom_file}</small>
        <div>{bom.rows[row]?.map((v, j) => v.trim() && <span key={j}><span className="ac-muted">{bom.header[j] || "第 " + (j + 1) + " 欄"}＝</span>{v}</span>)}</div>
      </div>)}</Fragment>;
  })}</>;
}

type DetailProps = { model: BomModel; part: BomPart; missing?: NoBomRow; onOpen: () => void;
  onReview: (key: string) => void; urls: Record<string, string>; side: string | null };
export function BomDetail({ model, part: p, missing, onOpen, onReview, urls, side }: DetailProps) {
  const { data } = model;
  const conflicts = conflictText(p, { A: "A", B: "B" });
  const why = [...new Set((p.reasons ?? []).map(w => (reasons[String(w.code)] || String(w.code || "")) + (w.side ? "（" + w.side + "）" : "")))];
  const items = model.items(p.refdes);
  const first = items.find(i => !i.hidden);
  const pdf = (s: Side) => urls[s === "A" ? "schematic_clean_a" : "schematic_clean_b"] || urls[s === "A" ? "schematic_a" : "schematic"];
  const preferred = side === "A" || side === "B" ? side : p.in_netlist.B ? "B" : "A";
  const drawing = pdf(preferred) || pdf(preferred === "A" ? "B" : "A");
  return <section className="bom-detail" aria-label={p.refdes + " 零件詳情"}>
    <header><h2>{p.refdes}</h2>
      {missing ? <span className="bom-tag" data-tone={["one", "neither"].includes(missing.cls) || missing.open ? "warning" : ""}>{clsText(missing)}</span> :
        <BomTags tags={p.results} />}
      <span className="ac-muted">{KIND_ZH[p.kind]}</span>
      {missing ? <Button variant="outline" title="到 BOM 對照看這顆零件的完整資料" onClick={onOpen}>到 BOM 對照看這顆<ArrowRight /></Button> :
        drawing && (first ? <Button variant="outline" title="到審查追蹤，開這顆零件相關的第一筆並看線路圖" onClick={() => onReview(first.key)}>看線路圖</Button> :
          <Button variant="outline" asChild><a href={drawing + "#search=" + encodeURIComponent(p.refdes)} target="_blank" rel="noopener noreferrer" title="在新分頁開線路圖並搜尋這顆零件">看線路圖<ExternalLink /></a></Button>)}
    </header>
    {why.length > 0 && <p className="ac-muted">{why.join("；")}</p>}
    {missing && <>
      <h3>圖面標示 A／B 對照</h3>
      <CompareTable data={data}>
        <PairRow label="圖面標示" cell={s => <DrawingMarks row={missing} side={s} />} />
        <PairRow label="在網路表" cell={s => p.in_netlist[s] ? "有" : "無"} />
        <PairRow label="BOM" cell={() => <span className="bom-tag" data-tone="warning">無此零件</span>} />
        <PairRow label="值" cell={s => missing.value[s]} />
      </CompareTable>
      <p>{CAT_ZH[missing.cat]} · {missing.odd ? "另有異常" : "無其他異常"} <BomTags tags={missing.other} /></p>
    </>}
    {!missing && <>
      <h3>規格 A／B 對照</h3>
      <Specifications part={p} data={data} />
      {!!conflicts.length && <p className="bom-conflict">{conflicts.join("\n")}{!data.cross_design && "\n此比對模式不另開來源矛盾審查項。"}</p>}
      <h3>BOM 原文</h3><RawBom part={p} data={data} />
    </>}
    <h3>相關審查項次</h3><BomItems items={items} onReview={onReview} detail />
  </section>;
}
