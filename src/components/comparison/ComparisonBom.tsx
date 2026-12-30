import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronRight, Download, Info, PackageSearch, RefreshCw, Search, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ComparisonEmptyPage } from "./ComparisonShell";
import { BomDetail, BomItems, BomTags, DrawingMarks } from "./BomDetail";
import {
  CAT_ZH, FIELD_ZH, NB_ORDER, NB_SHORT, NB_ZH, TAG_ZH, clsText, mpns, specOf, type BomPart, type NoBomRow, type Side,
} from "./bomLookup";
import { bomList, bomUrl, clearBomLocation, defaultMarks, fields, sides, type BomModel, type BomTab, type CommitBom } from "./bomPage";
import { useDrawingChange } from "./useBomWorkspace";
import { filterTrackingRows, runToken, type ComparisonFilters } from "./filters";
import { refsOf } from "./rulePool";
import type { ComparisonSession } from "./types";
import "./comparisonBom.css";

type Context = { session: ComparisonSession; model: BomModel; commit: CommitBom };
export function BomReviewLink({ session, model, commit, filters }: Context & { filters: ComparisonFilters }) {
  const matches = filterTrackingRows(session.result.rows, session.replies, filters);
  const row = matches.find(r => r.key === (filters.key || session.lastReviewKey)) ?? matches[0];
  if (!row) return null;
  const refs = new Set(refsOf(row));
  const parts = model.data.parts.filter(p => refs.has(p.refdes) || p.row_keys.includes(row.key) || p.dup_keys.includes(row.key));
  const q = new URLSearchParams(window.location.search);
  const from = parts.find(p => p.refdes === q.get("bomRef") && model.data.run_id === q.get("bomRun"));
  const open = (p: BomPart) => commit(bomUrl(session, "bom", p, p === from && q.get("bomSide") === "A" ? "A" : undefined), true);
  if (!parts.length) return null;
  if (from || parts.length === 1) {
    const p = from ?? parts[0];
    return <Button className="bom-return" variant="outline" title={"到 BOM 對照看 " + p.refdes + " 兩版的料號與規格"} onClick={() => open(p)}><PackageSearch />BOM <span>{p.refdes}</span></Button>;
  }
  return <Popover><PopoverTrigger asChild><Button className="bom-return" variant="outline" title="這一筆牽涉好幾顆零件，選一顆到 BOM 對照看它的料號與規格"><PackageSearch />查 BOM</Button></PopoverTrigger>
    <PopoverContent className="ac-menu ac-exports">{parts.map(p => <Button key={p.refdes} variant="ghost" title={`到 BOM 對照看 ${p.refdes}`} onClick={() => open(p)}>{p.refdes}</Button>)}</PopoverContent></Popover>;
}

type Props = Context & { tab: BomTab; config?: File; busy: boolean; compact: boolean; error?: string; onRerun?: () => void;
  onReview: (key: string) => void; onExport: () => void; onSetup: () => void; urls: Record<string, string> };
export function ComparisonBom(props: Props) {
  const { model, session, tab, onSetup, error, commit } = props;
  if (!session?.result.bomLookup || session.result.mode === "single") {
    return <ComparisonEmptyPage tab={tab} session={session} onSetup={onSetup} />;
  }
  if (error) return <p role="alert" className="comparison-alert">{error}</p>;
  if (!model) return <p role="status">正在讀取目前設定組…</p>;
  return <BomBrowser {...props} key={session.id + model.data.run_id} />;
}

type Metric = [string, number, string?];
function Metrics({ model, nb, category, choose }: { model: BomModel; nb: boolean; category: string; choose: (v: string) => void }) {
  const { counts, totals } = model;
  const cells: Metric[] = nb ? [["全部", counts.all, ""], ...NB_ORDER.map((k): Metric => [NB_ZH[k], counts[k], k])] :
    [["全部", totals.all], ["兩份 BOM 都有", totals.both], [TAG_ZH.ONLY_A, totals.ONLY_A], [TAG_ZH.ONLY_B, totals.ONLY_B], [TAG_ZH.NO_BOM, totals.NO_BOM, "nobom"]];
  return <div className="bom-metrics" aria-label={nb ? "圖面分類統計" : "BOM 統計"}>
    {cells.map(([label, n, key]) => {
      const text = <><span>{label}</span><b>{n}{!nb && key && <ChevronRight />}</b></>;
      return key === undefined ? <div key={label}>{text}</div> :
        <Button variant="ghost" key={label} data-class={key} aria-pressed={nb ? key === category : undefined}
          title={nb ? (key ? `只看「${label}」的零件` : "顯示全部分類的零件") : "到「兩版 BOM 都沒有」看這些零件"}
          onClick={() => choose(key)}>{text}</Button>;
    })}
  </div>;
}

type Changes = Record<string, string | string[]>;
function BomBrowser({ tab, session, model, commit, config, onSetup, onRerun, busy, compact, onReview, onExport, urls }: Props) {
  const { totals, counts, data, prefixes } = model;
  const nb = tab === "nobom";
  const dnp = data.sides.A.dnp;
  const drawing = useDrawingChange(dnp, nb ? config : undefined, model.payload.ruleProfile?.options?.not_populated);
  const urlSearch = window.location.search;
  const list = useMemo(() => bomList(model, tab, new URLSearchParams(urlSearch), session.id), [model, tab, urlSearch, session.id]);
  const { query, category, pres, abnormal, mode, parts, hint, total, target, side } = list;
  const [focus, setFocus] = useState<{ url: string; part?: BomPart }>();
  const picked = focus?.url === urlSearch ? focus.part : target ?? (compact ? undefined : parts[0]);
  const current = picked && (picked === target || parts.includes(picked)) ? picked : undefined;
  const away = target && !parts.includes(target);
  const selected = useRef<HTMLTableRowElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (pane.current) pane.current.scrollTop = 0;
    if (current && !compact) selected.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (compact && current) card.current?.scrollIntoView({ block: "start" });
  }, [current, compact]);
  const modify = (changes: Changes, keep = false) => {
    const url = new URL(window.location.href);
    const q = url.searchParams;
    if (!keep) clearBomLocation(q);
    q.set("compareRun", runToken(session.id));
    for (const [key, value] of Object.entries(changes)) {
      q.delete(key);
      for (const v of [value].flat()) if (v) q.append(key, v);
    }
    setFocus(undefined);
    if (table.current) table.current.scrollTop = 0;
    commit(url);
  };
  const reset = () => modify(nb ? { noBomSearch: "", noBomClass: "", noBomPrefix: [] } : { bomSearch: "", bomKind: "all", bomOdd: "all" });
  const pick = (p: BomPart) => {
    const next = compact && p === current ? undefined : p;
    if (target) {
      const url = new URL(window.location.href);
      clearBomLocation(url.searchParams);
      url.searchParams.set("compareRun", runToken(session.id));
      setFocus({ url: url.search, part: next });
      commit(url);
    } else setFocus({ url: urlSearch, part: next });
  };
  const move = (e: KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp"].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || !parts.length) return;
    e.preventDefault();
    const index = parts.indexOf(current);
    const next = parts[Math.max(0, Math.min(parts.length - 1, index + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next !== current) pick(next);
    if (!compact) table.current?.focus({ preventScroll: true });
  };
  const open = (p: BomPart, s?: Side) => commit(bomUrl(session, "bom", p, s), true);
  const reviewPart = (p: BomPart) => (key: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("compareRun", runToken(session.id));
    url.searchParams.set("bomRun", data.run_id);
    url.searchParams.set("bomSide", p === target && side ? side : p.in_netlist.B || p.in_bom.B ? "B" : "A");
    url.searchParams.set("bomRef", p.refdes);
    commit(url);
    onReview(key);
  };
  const detail = current && <BomDetail key={current.refdes} part={current} model={model} side={side}
    missing={nb ? model.missingByRef.get(current.refdes) : undefined} onOpen={() => open(current, model.missingByRef.get(current.refdes)?.side)}
    onReview={reviewPart(current)} urls={urls} />;
  if (list.invalid) return <section className="comparison-section comparison-start-empty">
    <h2>找不到此零件或比對紀錄</h2><p>請確認連結中的比對、版本和位號。</p><Button title="忽略連結裡的零件，回到一般清單" onClick={() => modify({})}>解除定位</Button></section>;
  const searchKey = nb ? "noBomSearch" : "bomSearch";
  const searching = !nb && !!query.trim();
  const choose = (value: string) => nb ? modify({ noBomClass: value }) : commit(bomUrl(session, "nobom"), true);
  const togglePrefix = (value: string) => modify({ noBomPrefix: pres.includes(value) ? pres.filter(v => v !== value) : [...pres, value] });
  const chips: [string, () => void][] = [];
  if (query) chips.push(["搜尋：" + query, () => modify({ [searchKey]: "" })]);
  if (nb) {
    if (category) chips.push(["圖面分類：" + NB_SHORT[category], () => choose("")]);
    for (const value of pres) chips.push(["位號字首：" + value, () => togglePrefix(value)]);
  } else if (!searching) {
    if (mode !== "all") chips.push(["類別：" + (mode === "active" ? "主動件與其他" : "被動件"), () => modify({ bomKind: "all" })]);
    if (abnormal) chips.push(["只列異常零件", () => modify({ bomOdd: "all" })]);
  }
  const headers = nb ? ["位號", "圖面分類", "零件歸類", "A 版圖面標示", "B 版圖面標示", "A 版值", "B 版值", "其他異常", "其他結果", "審查項次"] :
    ["位號", ...mode === "passive" ? fields.flatMap(f => sides.map(s => s + " 版" + FIELD_ZH[f])) :
      mode === "active" ? ["A 版 MPN", "B 版 MPN"] : ["分頁", "A 版", "B 版"], "結果", "審查項次"];
  const summary = (p: BomPart, s: Side) => p.kind ? fields.map(f => specOf(p, s, f)).filter(Boolean).join("、") : mpns(p, s).join("、");
  const placeholder = nb ? "搜尋位號、值" : "搜尋位號、料號、MPN、值";
  const empty = "目前篩選條件沒有符合的零件";
  return <section className="bom-page" data-missing={nb} aria-label={nb ? TAG_ZH.NO_BOM : "BOM 對照"}>
    {nb && <div className="comparison-notice" data-tone="info"><Info /><div>
      這些零件在圖上有，但兩版 BOM 都沒列，請確認是不是刻意的。未列入 BOM 不代表已確認不上件。
        {(data.sides.A.sku || data.sides.B.sku) && <span className="bom-sku">上件組合 A 版 {data.sides.A.sku || "未指定"}、B 版 {data.sides.B.sku || "未指定"}</span>}
        <details><summary title="展開看比對時用哪些屬性與字樣判斷上件、不上件">圖面分類依比對當時的設定</summary>{data.generated} · 屬性 {dnp.props.join("、")} · 不上件 {dnp.values.join("、")} · 上件 {(dnp.install ?? defaultMarks.install).join("、")}</details>
    </div></div>}
    {nb && drawing.error && <p role="status" className="ac-warning">{drawing.error}</p>}
    {(model.changed || (nb && drawing.warning)) && <div role="status" className="comparison-notice" data-tone="warning"><TriangleAlert /><div>
      {nb && drawing.warning ? drawing.warning : "設定組已變更。審查項次與異常數依目前設定顯示，零件判定仍依比對當時的設定。"}
    </div>{nb ? <Button onClick={onRerun} disabled={busy || !onRerun} title={onRerun ? "用目前設定重跑這個比對，若無法讀取原始檔會請你重新選檔" : "唯讀帳號無法重跑比對"}><RefreshCw />重跑這個比對</Button> :
      <Button variant="outline" onClick={onSetup} disabled={busy} title="回到比對檢查重新比對，零件判定改用目前的設定">重新比對</Button>}</div>}
    {data.cross_design && <p className="ac-warning">跨設計比對依位號對照，兩版的零件功能可能不同。</p>}
    <div className="bom-overview">
      <Metrics model={model} nb={nb} category={category} choose={choose} />
      <Button variant="outline" disabled={busy} onClick={onExport} title={"含全部 " + totals.all + " 顆，不受篩選影響。摘要、異常零件、全部零件、兩版 BOM 都沒有、BOM 原文。"}><Download />匯出 Excel</Button>
    </div>
    {target && <div className="bom-location"><span>已定位 {target.refdes}（{side} 版）{away && "，目前篩選未列出這顆零件"}</span>
      {away && <Button title="清掉會藏住這顆零件的篩選條件" onClick={() => modify(nb ? { noBomSearch: "", noBomClass: "", noBomPrefix: [] } :
        { bomOdd: "all", bomKind: target.kind ? "passive" : "active", bomSearch: "" }, true)}>顯示此零件</Button>}
      <Button variant="outline" title="不再固定顯示這顆零件，回到一般清單" onClick={() => modify({})}>解除定位</Button></div>}
    <div className="bom-filters">
      <label><Search /><Input type="search" aria-label={placeholder} title={nb ? "只列出位號或值含有這段字的零件" : "在全部零件裡找位號、料號、MPN 或值；搜尋時類別與異常篩選暫停"} placeholder={placeholder} value={query}
        onChange={e => modify({ [searchKey]: e.target.value })} /></label>
      {nb ? <>
        {!compact && ["", ...NB_ORDER].map(k => <Button key={k} variant="outline" aria-pressed={k === category} title={k ? `只看「${NB_ZH[k]}」的零件` : "顯示全部分類的零件"} onClick={() => choose(k)}>{NB_SHORT[k] || "全部"}</Button>)}
        <select aria-label="位號字首" title="只看某種位號字首的零件（例如 R、C），可以選好幾個；再選一次取消" value="" onChange={e => togglePrefix(e.target.value)}>
          <option disabled value="">位號字首</option>
          {[...prefixes].sort(([a, n], [b, m]) => m - n || a.localeCompare(b)).map(([key, n]) =>
            <option key={key} value={key}>{pres.includes(key) ? "✓ " : ""}{key}（{n}）</option>)}
        </select>
      </> : <>
        <div className="bom-kinds">{(["active", "passive"] as const).map(k => <Button key={k} variant="outline" disabled={searching}
          aria-pressed={mode === k} title={searching ? "搜尋時不分類別；清掉搜尋才能用" : k === "active" ? "只看 IC、連接器等主動件與其他零件，比對 MPN" : "只看電阻、電感、電容，比對值、尺寸與耐壓"} onClick={() => modify({ bomKind: k })}>
          {k === "active" ? compact ? "主動件與其他" : "主動件與其他（比 MPN）" : "被動件 R／L／C"} {totals[k]}</Button>)}</div>
        <Button variant="outline" disabled={searching} aria-pressed={!searching && abnormal} title={searching ? "搜尋時不能用；清掉搜尋才能用" : abnormal ? "目前只列異常零件；按一下列出全部" : "只列兩版料號或規格不一致等異常的零件"} onClick={() => modify({ bomOdd: abnormal ? "all" : "odd" })}>只列異常零件</Button>
        {!compact && <BomTags tags={Object.keys(TAG_ZH).filter(k => totals.tags[k] && !["NO_BOM", "ONLY_A", "ONLY_B"].includes(k))} counts={totals.tags} />}
      </>}
    </div>
    <div className="bom-conditions">
      {chips.map(([text, remove]) => <Button key={text} variant="outline" aria-label={"清除" + text} title="清除這個條件" onClick={remove}><span>{text}</span><X /></Button>)}
      {!!chips.length && <Button variant="ghost" title="清除搜尋與篩選條件，顯示全部零件" onClick={reset}>全部清除</Button>}
      <span role="status">{searching && "搜尋全部零件 · "}{parts.length}／{total} 顆{hint && " · " + hint}
        {nb && "，其中 " + parts.filter(p => model.review.odd.has(p.refdes)).length + " 顆也是異常零件"}</span>
    </div>
    {compact && parts.length > 0 ? <div className="bom-cards" onKeyDown={move}>
      {away && <div ref={card}>{detail}</div>}
      {parts.map(p => {
        const row = nb && model.missingByRef.get(p.refdes);
        return <div className="bom-card" key={p.refdes} ref={current === p ? card : undefined}>
          <Button variant="ghost" aria-expanded={current === p} title={current === p ? "收起這顆零件的詳情" : "展開這顆零件的兩版對照"} onClick={() => pick(p)}>
            <span><b>{p.refdes}</b>{row ? clsText(row) + " · " + CAT_ZH[row.cat] : <BomTags tags={p.results} />}<ChevronRight /></span>
            {sides.map(s => <span key={s}>{s} {row ? <><DrawingMarks side={s} row={row} short /> {row.value[s]}</> : summary(p, s) || "—"}</span>)}
            {row && <span>其他異常 {row.odd ? "有" : "無"} · 其他結果 <OtherResults row={row} /></span>}
          </Button>
          {p === current ? detail : row ? <div className="bom-card-review">審查項次 <MissingItems row={row} model={model} onReview={reviewPart(p)} /></div> :
            <BomItems items={model.items(p.refdes)} onReview={reviewPart(p)} />}
        </div>;
      })}
    </div> : <div className="bom-split">
      <div className="bom-grid" ref={table} tabIndex={0} aria-label="零件清單，使用上下鍵換列" onKeyDown={move}>
        <table data-mode={mode}><thead><tr>{headers.map(h => <th scope="col" key={h}>{h}</th>)}</tr></thead>
          <tbody>{!parts.length && <tr><td className="bom-empty" colSpan={headers.length}>{empty}</td></tr>}
            {parts.map(p => <tr key={p.refdes} aria-selected={current === p} ref={current === p ? selected : undefined}
              onClick={() => { pick(p); table.current?.focus({ preventScroll: true }); }}>
              <td><Button variant="ghost" tabIndex={current === p ? 0 : -1} title="在右邊顯示這顆零件的兩版對照">{p.refdes}</Button></td>
              {nb ? <MissingCells row={model.missingByRef.get(p.refdes)} model={model} onReview={reviewPart(p)} /> : <>
                {mode === "all" && <td>{p.kind ? "被動件" : "主動件與其他"}</td>}
                {mode === "passive" ? fields.flatMap(f => sides.map(s => <td key={s + f}>{specOf(p, s, f) || "—"}</td>)) :
                  sides.map(s => <td key={s}>{summary(p, s) || "—"}</td>)}
                <td><BomTags tags={p.results} /></td><td><BomItems items={model.items(p.refdes)} onReview={reviewPart(p)} /></td>
              </>}
            </tr>)}
          </tbody>
        </table>
      </div>
      {detail && <div className="bom-inspector" ref={pane}>{detail}</div>}
    </div>}
  </section>;
}

function OtherResults({ row }: { row: NoBomRow }) {
  return row.other.length ? <BomTags tags={row.other} /> : <>—</>;
}

type MissingProps = { row: NoBomRow; model: BomModel; onReview: (key: string) => void };
function MissingItems({ row, model, onReview }: MissingProps) {
  const items = model.items(row.refdes);
  return items.length ? <BomItems items={items} onReview={onReview} /> : <>—</>;
}

function MissingCells({ row, model, onReview }: MissingProps) {
  return <><td>{clsText(row)}</td><td>{CAT_ZH[row.cat]}</td>
    {sides.map(s => <td key={s}><DrawingMarks side={s} row={row} short /></td>)}
    {sides.map(s => <td key={s}>{row.value[s] || "—"}</td>)}
    <td>{row.odd ? "有" : "無"}</td>
    <td><OtherResults row={row} /></td>
    <td><MissingItems row={row} model={model} onReview={onReview} /></td></>;
}
