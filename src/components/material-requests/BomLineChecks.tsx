import { lineRole, type Finding } from "./bomManufacturerEvidence";
import { BOM_SPEC_FIELDS, bomSpecFieldLabel, compareBomSpecs, formatBomSpecField, type BomSpec } from "./bomCompareSpec";
import type { useLineChecks } from "./useLineChecks";
import "./bom69Lines.css";

export function LookupControls({ checks }: { checks: ReturnType<typeof useLineChecks> }) {
  const { total, enabled, done, found, error } = checks;
  return <div className="bc-lookup">
    <label><input type="checkbox" checked={enabled} onChange={checks.toggle} />自動查原廠</label>
    <span role="status">{error || (total === 0 ? "已套用現有原廠資料" : enabled || done
      ? "已查 " + done + " / " + total + " 個料號，找到 " + found + " 筆" + (!enabled && done < total ? "（已暫停）" : "")
      : "")}</span>
    {error && <button className="bc-link" type="button" onClick={checks.retry}>繼續查詢</button>}
  </div>;
}

function GroupSpec({ item, primary }: { item: Finding["item"]; primary?: BomSpec }) {
  const spec = item.ownSpec;
  if (item.main) {
    const values = BOM_SPEC_FIELDS.filter(field => spec[field] !== undefined).map(field =>
      field === "value" && spec.valueUnsure ? "阻值單位不確定" :
        bomSpecFieldLabel(field, spec.kind) + " " + formatBomSpecField(spec, field));
    return <>{values.join("、") || "看不出主料規格"}</>;
  }
  if (!primary?.kind || !spec.kind) return <>資料不足，無法和主料比</>;
  if (primary.kind !== spec.kind) return <b>種類不同，主料是{formatBomSpecField(primary, "kind")}，替代料是{formatBomSpecField(spec, "kind")}</b>;

  const { compared, differences, unsure } = compareBomSpecs(primary, spec);
  const uncertain = BOM_SPEC_FIELDS.filter(field => {
    if (field === "tolerance" && primary.kind === "resistor" && primary.value === 0 && spec.value === 0) return false;
    if (field === "value" && (primary.valueUnsure || spec.valueUnsure || primary.value === undefined)) return true;
    return unsure.includes(field) || (primary[field] !== undefined) !== (spec[field] !== undefined);
  });
  const label = (field: typeof compared[number]) => bomSpecFieldLabel(field, primary.kind);
  const known = compared.filter(field => !uncertain.some(f => f === field));
  const changes = differences.filter(diff => known.includes(diff.field));
  return <>
    {changes.map(d => <b key={d.field}>{label(d.field)}不同，主料 {d.own}，替代料 {d.nv}</b>)}
    {!changes.length && known.length > 0 && <span>{known.map(label).join("、")}和主料相同</span>}
    {uncertain.length > 0 && <span>{uncertain.map(label).join("、")}資料不足，無法確認</span>}
  </>;
}

export function LineChecks({ lines, winnerLine }: { lines: Finding[]; winnerLine?: number }) {
  const listing = { exact: "NV 有列", missing: "NV 沒列", maker: "廠牌不同", suffix: "尾碼不同", unknown: "待確認" };
  const primary = lines.find(({ item }) => item.main)?.item.ownSpec;
  return <section className="bom69-lines" aria-label="每顆料的比對結果">
    {lines.length > 1 && <p className="bom69-guide">1 筆主料、{lines.length - 1} 筆替代料。只要有一筆完整符合這個位號的 NV 要求，整組就 PASS。</p>}
    <div className="bom69-head" aria-hidden="true">
      <span>用料</span><span>PEGA 料號</span><span>廠牌與完整料號</span><span>69 表內規格</span><span>NV 清單</span><span>和 NV 比</span>
    </div>
    <ol>{lines.map(({ item, category, identity, differences, evidence, reasons, title, facts, pending }) => {
      const { line, nvSource, match } = item;
      const [diff, ...others] = item.differences;
      const detail = diff && `${diff.label} 69 寫 ${diff.own}，NV 寫 ${diff.nv}${others.length ? " 等 " + item.differences.length + " 項" : ""}`;
      const selected = winnerLine === line.line;
      const result = selected ? "PASS · 符合 NV"
        : category === "ok" ? (item.equal.some(s => !s.startsWith("安裝方式")) ? "已比項目相同" : "僅核對料號")
        : category === "unlisted" ? "已查項目相同"
        : category === "review" ? detail || (pending ? "查詢中" : winnerLine && match === "missing" && !item.uncertain.length && item.equal.some(s => !s.startsWith("安裝方式")) ? "已比規格相同" : "待核對")
        : title;
      return <li key={line.line} data-finding={category} data-winner={selected ? "" : undefined}>
        <details>
          <summary>
            <span className="bom69-role" data-main={item.main}>{lineRole(item)}</span>
            <strong>{line.partNumber || "缺料號"}</strong>
            <span className="bom69-mpn">{item.maker} <span>{item.mpn || "缺廠商料號"}</span></span>
            <span className="bom69-group"><span className="bom69-mobile-label">69 表</span>
              <span><GroupSpec item={item} primary={primary} /></span>
            </span>
            <span className="bom69-listed" data-match={match}>{listing[match]}</span>
            <span className="bom69-outcome">{result}
              {detail && category !== "review" && <span> · {detail}</span>}
            </span>
          </summary>
          <dl>
            <dt>69 第 {line.line} 列</dt>
            <dd>{line.name || "未填品名"}{line.description && " · " + line.description}{line.mount && " · " + line.mount} · {line.approval || "未填核准狀態"}</dd>
            <dt>{nvSource ? "NV 第 " + nvSource.row + " 列" : "NV 清單"}</dt>
            <dd>{identity}{nvSource && <div>{[nvSource.partNumber, nvSource.manufacturer, nvSource.mpn, nvSource.description, nvSource.mount].filter(Boolean).join(" · ")}</div>}</dd>
            {differences.length > 0 && <><dt>和 NV 不同</dt><dd>{differences.map(d => <div key={d}>{d}</div>)}</dd></>}
            {item.equal.length > 0 && <><dt>和 NV 相同</dt><dd>{item.equal.join("、")}</dd></>}
            {item.uncertain.length > 0 && <><dt>資料不足</dt><dd>{item.uncertain.map(note => <div key={note}>{note}</div>)}</dd></>}
            {evidence && <><dt>原廠規格</dt><dd>
              {facts.length > 0 && <div>{facts.join("、")}</div>}
              {evidence.note && <div>{evidence.note}</div>}
              {evidence.quote && <div>AI 搜尋摘錄，請核對原文 · {evidence.quote}</div>}
              <span>查詢日期 {evidence.checked}</span>
            </dd></>}
            {reasons.length > 0 && <><dt>判斷依據</dt><dd>{reasons.map(reason => <div key={reason}>{reason}</div>)}</dd></>}
          </dl>
        </details>
        {evidence && <a href={evidence.url} target="_blank" rel="noreferrer" aria-label={`開啟 ${item.maker} ${item.mpn} 原廠資料`}>原廠 ↗</a>}
      </li>;
    })}</ol>
  </section>;
}
