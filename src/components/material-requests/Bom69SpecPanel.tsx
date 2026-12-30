import { useRef, useState } from "react";
import { CircleCheck, CircleHelp, TriangleAlert } from "lucide-react";
import type { BomCompareRow } from "./bomCompare";
import type { ComparedLine } from "./bomCompare69Lines";
import type { Finding } from "./bomManufacturerEvidence";
import { complete } from "./bom69Decision";
import { valid } from "./bomCompare69Audit";
import { BOM_SPEC_FIELDS, bomSpecFieldLabel, formatBomSpecField } from "./bomCompareSpec";
import "./bom69SpecPanel.css";

type Props = { row: BomCompareRow; findings: Finding[]; focusLine?: number };
type State = "same" | "different" | "population" | "unlisted" | "unknown" | "single" | "info";
type Field = { name: string; own: string; nv: string; state: State };

function Mark({ state }: { state: State }) {
  if (state === "info" || state === "single") return null;
  const mismatch = state === "different" || state === "population";
  const Icon = state === "same" ? CircleCheck : mismatch ? TriangleAlert : CircleHelp;
  return <Icon size={15} aria-label={state === "same" ? "相同" : mismatch ? "不同" : "無法確認"} role="img" />;
}

const fitted = (absent: boolean) => absent ? "不上件" : "上件";
const role = (i: number) => i === 0 ? "主料" : "替代料 " + i;

// Reuse the field decisions from this exact line. Missing values, ambiguous units, and
// fields excluded by the comparison rules must never get a checkmark just for looking alike.
function comparisons(row: BomCompareRow, item: ComparedLine): Field[] {
  const { ownSpec, nvSpec, equal, differences } = item;
  const source = item.match === "exact" ? item.nvSource : undefined;
  const values: Field[] = [];
  const add = (name: string, own: string, nv: string) => {
    const diff = differences.find(d => d.label === name);
    const same = equal.some(text => text.startsWith(name + " "));
    const state = item.sourceConflict ? "unknown" : diff ? "different" : same ? "same" : "unknown";
    if (own || nv || diff) values.push({
      name, own: diff?.own || own, nv: diff?.nv || nv, state,
    });
  };
  if (ownSpec.kind !== nvSpec.kind) add("種類", formatBomSpecField(ownSpec, "kind"), formatBomSpecField(nvSpec, "kind"));
  for (const field of BOM_SPEC_FIELDS) {
    const label = field === "value" && ownSpec.kind !== nvSpec.kind ? "數值" : bomSpecFieldLabel(field, ownSpec.kind || nvSpec.kind);
    add(label, formatBomSpecField(ownSpec, field), formatBomSpecField(nvSpec, field));
  }
  const own = fitted(!!row.own?.notFitted || differences.some(d => d.label === "上件" && d.own === "不上件"));
  const nv = fitted(!!row.nv?.notFitted);
  values.push({ name: "上件", own, nv, state: own === nv ? "same" : "population" });
  const mount = item.line.mount || row.own?.mount || "";
  add("安裝方式", mount, source?.mount || row.nv?.mount || "");
  return values;
}

function lineResult(row: BomCompareRow, finding?: Finding): { state: State; text: string } {
  if (!row.nv) return { state: "single", text: "NV 沒有這個位號" };
  if (!finding) return { state: "unknown", text: row.nvConflict ? "NV 資料不一致" : "尚未比對" };
  const { item, category, pending } = finding;
  if (row.own?.notFitted !== row.nv.notFitted || item.differences.some(d => d.label === "上件")) {
    return { state: "population", text: row.nv.notFitted ? "69 上件，NV 不上件" : "69 不上件，NV 上件" };
  }
  if (item.sourceConflict) return { state: "unknown", text: "NV 同一料號的資料不一致" };
  if (row.group69?.winner && complete(finding)) {
    return { state: "same", text: item.ownSpec.kind ? "符合 NV" : "廠牌、料號符合 NV" };
  }
  if (category === "name" || category === "nv") return { state: "unknown", text: finding.title };
  if (item.differences.length) {
    const text = item.differences.map(d => d.label).join("、") + "不同";
    if (item.differences.length === 1) {
      const { label } = item.differences[0];
      const field = BOM_SPEC_FIELDS.find(f => bomSpecFieldLabel(f, item.ownSpec.kind) === label);
      const own = field && item.ownSpec[field], nv = field && item.nvSpec[field];
      if (typeof own === "number" && typeof nv === "number") {
        return { state: "different", text: "69 " + label + (own < nv ? "較低" : "較高") };
      }
    }
    return { state: "different", text };
  }
  if (category === "mismatch") return { state: finding.evidence?.quote ? "unknown" : "different", text: finding.title };
  if (pending) return { state: "unknown", text: "正在查原廠" };
  if (!valid(item.line.partNumber)) return { state: "unknown", text: "缺 PEGA 料號" };
  if (item.match === "missing") return { state: "unlisted", text: "NV 在此位號沒列這顆料" };
  if (!row.nv.sources.some(s => valid(s.mpn))) return { state: "unknown", text: "NV 缺廠商料號" };
  return { state: "unknown", text: {
    maker: "料號相同，廠牌不同", suffix: "廠商料號尾碼不同",
    unknown: "廠牌或料號不明", exact: "規格待確認",
  }[item.match] };
}

function SelectedSpec({ row, findings, focusLine }: Props) {
  const group = row.companyA;
  const parts = group ? [group, ...group.alternates] : [];
  const [selected, setSelected] = useState(row.group69?.winner?.line.line ?? focusLine ?? group?.line);
  const table = useRef<HTMLTableElement>(null);
  const currentIndex = parts.findIndex(part => part.line === selected);
  const current = parts[currentIndex];
  const lookup = new Map(findings.map(f => [f.item.line.line, f]));
  const finding = current && lookup.get(current.line);
  const item = finding?.item;
  // A suffix or manufacturer mismatch may suggest a nearby ordering code. It is
  // not an exact match, so the electrical values still come from the placement row.
  const source = item?.match === "exact" ? item.nvSource : undefined;
  const nv = row.nv;
  const fields: Field[] = [{ name: "料號", own: current?.partNumber || row.own?.partNumber || "",
    nv: source?.partNumber || nv?.partNumber || "", state: "info" }];
  if (item && nv && row.own) {
    const measures = comparisons(row, item);
    if (!item.ownSpec.kind && !item.nvSpec.kind) {
      fields.push({ name: "品名", own: item.line.name, nv: source?.description || nv.description, state: "info" });
    }
    fields.push(...measures);
    if (item.match === "maker") {
      fields.push({ name: "廠牌", own: item.maker, nv: item.nvSource?.manufacturer || "", state: "unknown" });
    }
    const ref = !source && item.nvSource && item.nvSource.row !== nv.row ? "（第 " + item.nvSource.row + " 列）" : "";
    fields.push({ name: "廠商料號", own: item.mpn, nv: item.nvSource ? item.nvSource.mpn + ref :
      (item.match === "missing" ? "清單中沒有這顆料" : nv.sources.some(s => valid(s.mpn)) ? "無法確認對應料號" : ""),
      state: item.match === "exact" ? "same" : item.match === "missing" ? "unlisted" : "unknown" });
  } else {
    fields.push({ name: "品名", own: current?.name || row.own?.name || "", nv: nv?.description || "", state: "info" });
    if (!row.nvConflict) {
      fields.push({ name: "上件", own: row.own ? fitted(row.own.notFitted) : "",
        nv: nv ? fitted(nv.notFitted) : "", state: "info" });
      if (nv && !row.own) {
        const codes = [...new Set(nv.sources.filter(s => valid(s.mpn)).map(s => s.ambiguousMaker
          ? s.mpn : [s.manufacturer, s.mpn].filter(Boolean).join(" ")))];
        fields.push({ name: "廠商料號", own: "", nv: codes.join("\n"), state: "single" });
      }
    }
  }
  const nvRow = source?.row ?? nv?.row;
  return <section className="b69-spec-panel" aria-label="用料規格對照">
    <div aria-live="polite">
      <table ref={table} className="b69-spec-table" aria-label="選定料件與 NV 規格">
        <thead><tr><th scope="col">項目</th>
          <th scope="col">69 BOM{current && <small>{role(currentIndex)} · 第 {current.line} 列</small>}</th>
          <th scope="col">NV BOM{nvRow && <small>第 {nvRow} 列</small>}</th>
        </tr></thead>
        <tbody>{fields.map(field => <tr key={field.name} data-state={field.state}>
          <th scope="row"><span><Mark state={field.state} />{field.name}</span></th>
          <td>{field.own || (row.own ? "未讀到" : "—")}</td>
          <td>{field.nv || (nv ? "未讀到" : "—")}</td>
        </tr>)}</tbody>
      </table>
      {row.nvConflict && <p className="b69-spec-note">{row.nvConflict}</p>}
      {finding && <div className="b69-spec-note">
        {finding.item.match !== "exact" && finding.item.match !== "missing" && <p>{finding.identity}。</p>}
        {finding.item.uncertain.map(reason => <p key={reason}>{reason}</p>)}
        {(finding.evidence || finding.category === "ok") && finding.reasons.map(reason => <p key={reason}>{reason}</p>)}
      </div>}
    </div>
    {parts.length > 0 && <>
      <h4 className="b69-spec-title">{parts.length > 1 ? "主料與替代料" : "主料"}
        {parts.length > 1 && <small>選擇料件查看上方規格</small>}
      </h4>
      <div className="b69-spec-options">
        {parts.map((line, i) => {
          const result = lookup.get(line.line);
          const { state, text } = lineResult(row, result);
          const part = result?.item;
          return <button key={line.line} type="button" className="b69-spec-line" aria-pressed={selected === line.line}
            onClick={event => {
              setSelected(line.line);
              if (event.detail) table.current?.scrollIntoView({ block: "nearest" });
            }}>
            <span>{role(i)}</span>
            <span><b>{line.partNumber || "未填 PEGA 料號"}</b>
              <small>{part?.maker && part.mpn ? part.maker + " " + part.mpn : line.description || "未提供廠商料號"}</small>
            </span>
            <span data-state={state}><Mark state={state} />{text}</span>
          </button>;
        })}
      </div>
    </>}
  </section>;
}

export function Bom69SpecPanel(props: Props) {
  const { row } = props;
  return <SelectedSpec key={row.id + "/" + (row.group69?.winner?.line.line ?? props.focusLine ?? "")} {...props} />;
}
