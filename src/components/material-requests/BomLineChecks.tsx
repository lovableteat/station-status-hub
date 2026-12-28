import { lineRole, type Finding } from "./bomManufacturerEvidence";
import type { useLineChecks } from "./useLineChecks";

export function LookupControls({ checks }: { checks: ReturnType<typeof useLineChecks> }) {
  const { total, enabled, done, found, error } = checks;
  return <div className="bc-lookup">
    <label><input type="checkbox" checked={enabled} onChange={checks.toggle} />自動查原廠</label>
    <span role="status">{error || (total === 0 ? "已套用現有原廠資料" : enabled || done
      ? "已查 " + done + " / " + total + " 個料號，找到 " + found + " 筆" + (!enabled && done < total ? "（已暫停）" : "")
      : "另有 " + total + " 個料號可用 OpenAI 搜尋")}</span>
    {error && <button className="bc-link" type="button" onClick={checks.retry}>繼續查詢</button>}
  </div>;
}

export function LineChecks({ lines }: { lines: Finding[] }) {
  const alts = lines.filter(f => !f.item.main);
  return <section className="bc-checks" aria-label="每顆料的比對結果">
    <h4>主料和替代料逐顆比對 <small>共 {lines.length} 顆 · {alts.filter(f => f.item.match === "exact").length} / {alts.length} 顆替代料的廠牌和料號在 NV 清單裡</small></h4>
    <ol>{lines.map(({ item, category, identity, differences, evidence, reasons, title, facts }) =>
      <li key={item.line.line} data-finding={category}>
        <div>
          <strong>{lineRole(item)} · {item.line.partNumber || "缺 PEGA 料號"}</strong>
          <span>{item.maker} {item.mpn}</span>
          <small>69 第 {item.line.line} 列{item.nvSource && " · NV 第 " + item.nvSource.row + " 列"} · {item.line.approval || "未填核准狀態"}</small>
        </div>
        <div>
          <b>{title}</b>
          <span>{identity}</span>
          {differences.map(d => <span className="bc-line-diff" key={d}>{d}</span>)}
          {item.equal.length > 0 && <small>相同 · {item.equal.join("、")}</small>}
          {item.uncertain.map(note => <small key={note}>{note}</small>)}
        </div>
        <div>
          {reasons.map(reason => <span key={reason}>{reason}</span>)}
          {evidence && <>
            {!!facts.length && <small>原廠 · {facts.join("、")}</small>}
            <a href={evidence.url} target="_blank" rel="noreferrer">{item.maker} 原廠資料 ↗</a> <small>{evidence.checked}</small>
            {evidence.note && <small>{evidence.note}</small>}
            {evidence.quote && <small>AI 搜尋摘錄，請點原文核對 · {evidence.quote}</small>}
          </>}
        </div>
      </li>)}</ol>
  </section>;
}
