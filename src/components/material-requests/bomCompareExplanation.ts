import { sources69 } from "./bom69Scope.ts";
import type { BomCompareRow } from "./bomCompare.ts";
import { type CompanyGroup, lineSignature } from "./bomCompare69.ts";
import { otherPartText, positionText } from "./bomCompare69Audit.ts";
import { individualNvSources } from "./bomCompareSources.ts";
import { BOM_SPEC_FIELDS, bomSpecFieldLabel, formatBomSpecField } from "./bomCompareSpec.ts";

interface Details { differences: string[]; matches: string[]; review: string[] }

// The saved review identity includes row.summary. Changing the displayed wording alone must not lose a review.
export function primaryDescription(row: BomCompareRow) {
  if (row.nvConflict) return row.nvConflict;
  if (row.mode === "69-69") return row.summary;
  const { own, nv, verdict, mpn, mpnMatch } = row;
  const a = row.mode === "69-nv" ? "69 BOM" : "OrCAD";
  if (!own) return `NV 列了這個位號，${a} 沒列。`;
  if (!nv) return `${a} 列了這個位號，NV 沒列。`;
  if (verdict === "fitted") return own.notFitted ? `${a} 說不用裝，NV 說要裝。` : `${a} 說要裝，NV 說不用裝。`;
  const code = own.mpn || own.name;
  const missing = `${a} 在 ${positionText(row.refs, true)}列的主料是 ${code}。NV 給${row.refs.length > 1 ? "這些" : "這個"}位置的清單裡沒有這顆。`;
  if (row.differences.length) {
    const values = row.differences.map(d => `${d.label}不同，${a} 寫 ${d.own}，NV 寫 ${d.nv}。`);
    if (mpn === "different") values.push(missing);
    if (mpn === "same") values.push("兩邊的廠商料號對得上，請確認規格有沒有寫錯。");
    return values.join("");
  }
  if (row.specs?.unsure.length) return "兩邊的阻值單位可能不同，請確認是毫歐姆（mΩ）還是百萬歐姆（MΩ）。";
  if (mpn === "different") {
    if (row.audit?.kind === "elsewhere" || row.audit?.kind === "alternate") return missing;
    const codes = [...new Set((row.mode === "69-nv" ? sources69 : individualNvSources)(nv.sources).map(s => s.mpn).filter(Boolean))];
    return missing + `NV 列了 ${codes.slice(0, 2).join("、")}${codes.length > 2 ? " 等 " + codes.length + " 個料號" : ""}。`;
  }
  if (mpn === "near") return `料號開頭相同，結尾不同。${a} 寫 ${code}，NV 寫 ${mpnMatch}。請確認完整料號。`;
  if (mpn === "same") return own.mpn && own.mpn.toUpperCase() !== mpnMatch?.toUpperCase()
    ? `料號寫法不同，${a} 寫 ${own.mpn}，NV 寫 ${mpnMatch}。請確認完整料號。`
    : `NV 清單裡有這顆主料的廠商料號 ${mpnMatch}。`;
  if (verdict === "same") return `兩邊都有寫的規格相同（${row.compared.join("、")}）。資料不足，沒比到廠商料號。`;
  return "兩邊沒有足夠的規格或廠商料號，還不能確定是不是同一顆料。";
}

const pair = (field: string, a: string, left: string, b: string, right: string) =>
  `${field}\u3000${a} ${left || "未提供"} ｜ ${b} ${right || "未提供"}`;

/** Report only fields the comparator actually checked. A missing value or an ambiguous unit is not a match. */
function nvDetails(row: BomCompareRow, { differences, matches, review }: Details) {
  const { own, nv, specs, audit } = row;
  if (!own || !nv) return;
  const a = row.mode === "69-nv" ? "69 BOM" : "我的 BOM";
  const field = (name: string, left: string, right: string) => pair(name, a, left, "NV", right);
  if (own.notFitted !== nv.notFitted) {
    const off = own.optional ? `不上件（${own.optional}）` : "不上件";
    differences.push(field("上件狀態", own.notFitted ? off : "上件", nv.notFitted ? "不上件" : "上件"));
  } else if (own.notFitted) matches.push("上件狀態\u3000雙方均不上件");

  const changed = new Set(row.differences.map(d => d.label));
  for (const d of row.differences) differences.push(field(d.label, d.own, d.nv));
  if (specs && !changed.has("種類")) {
    for (const key of BOM_SPEC_FIELDS) {
      const name = bomSpecFieldLabel(key, specs.own.kind ?? specs.nv.kind);
      if (changed.has(name)) continue;
      if (specs.unsure.includes(key)) {
        review.push(`${name}\u3000mΩ 與 MΩ 的寫法有歧義，請核對原始單位`);
        continue;
      }
      const left = formatBomSpecField(specs.own, key), right = formatBomSpecField(specs.nv, key);
      if (!left && !right) continue;
      if (row.compared.includes(name) && left && right) {
        if (key === "size" && row.note?.includes("兩種尺寸")) continue;
        matches.push(`${name}\u3000${left}`);
      } else if (!left || !right) {
        if (key === "tolerance" && specs.own.kind === "resistor" && specs.own.value === 0 && specs.nv.value === 0) continue;
        const unread = (text: string) => {
          const code = key === "size" && text.match(/\b\d{4,5}[A-Za-z]\b/)?.[0];
          return code ? `${code}（請確認尺寸）` : "未辨識";
        };
        review.push(field(name, left || unread(own.name), right || unread(nv.description)));
      }
    }
  }
  if (!changed.has("安裝方式") && row.compared.includes("安裝方式")) {
    matches.push(own.mount === nv.mount ? `安裝方式\u3000${own.mount}` : field("安裝方式", own.mount, nv.mount));
  }

  const codes = [...new Set((row.mode === "69-nv" ? sources69 : individualNvSources)(nv.sources).map(s => s.mpn).filter(Boolean))];
  const primary = [own.maker, own.mpn].filter(Boolean).join(" ");
  const nvList = codes.length <= 3 ? codes.join("、")
    : `${codes.slice(0, 2).join("、")} 等 ${codes.length} 筆\n  完整清單見「比對結果」的 NV 廠商料號欄`;
  if (row.mpn === "different") {
    differences.push(`廠商料號\u3000${a} ${primary} 未列入 NV 清單\n  NV\u3000${nvList}`);
  } else if (row.mpn === "same") {
    const mpn = row.mpnMatch || own.mpn;
    if (own.mpn && own.mpn.toUpperCase() !== mpn.toUpperCase()) {
      review.push(field("請確認兩種寫法是不是同一顆料", own.mpn, mpn));
    } else {
      matches.push(`廠商料號\u3000${mpn}（NV 已列入）`);
      if (row.differences.length) review.push("廠商料號相符，但規格或安裝方式不同，請核對兩份描述");
    }
  } else if (row.mpn === "near") {
    review.push(field("料號結尾不同，請確認完整料號", primary || own.name, row.mpnMatch ?? ""));
  } else {
    const missing = "未提供可比對的完整料號";
    const listed = codes.length > 2 ? `列有 ${codes.length} 筆，詳見「比對結果」的 NV 廠商料號欄` : nvList;
    review.push(field("廠商料號", own.mpn ? primary : missing, listed || missing));
  }
  const alternates = audit?.matches.filter(m => m.line.line !== m.parent.line) ?? [];
  if (alternates.length) {
    for (const m of alternates) matches.push(`替代料廠商料號\u3000PEGA ${m.line.partNumber || "未編號"} 對應 NV ${m.source.mpn}`);
  }
  if (audit?.candidates.length) {
    const where = audit.kind === "elsewhere" ? `${positionText(row.refs, true)}沒找到符合的料，只在其他位號找到。` : "其他位號也列了 NV 的料。";
    review.push(`${where}\n  ${otherPartText(audit.candidates)}。換料前請先確認規格和使用位置。`);
  }
  if (audit && ["approval", "maker", "incomplete", "altCheck"].includes(audit.kind)) review.push(audit.reason);
}

function companyDetails(a: CompanyGroup, b: CompanyGroup, { differences, matches, review }: Details) {
  const fields = [
    ["主件料號", a.partNumber, b.partNumber], ["上件狀態", a.notFitted ? "不上件" : "上件", b.notFitted ? "不上件" : "上件"],
    ["組成用量", a.qty, b.qty], ["品名", a.name, b.name], ["規格", a.description, b.description],
    ["打件方式", a.mount, b.mount], ["承認狀態", a.approval, b.approval],
  ];
  const key = (value: string) => value.trim().toUpperCase();
  const alternates = (group: CompanyGroup) => new Map(group.alternates.map(line => [key(line.partNumber), line]));
  const before = alternates(a), after = alternates(b);
  const swapped = key(a.partNumber) !== key(b.partNumber) && before.has(key(b.partNumber)) && after.has(key(a.partNumber));
  for (const [name, left, right] of fields) {
    if (name === "主件料號" && (!left || !right)) review.push(pair(name, "A", left, "B", right));
    else if (key(left) !== key(right)) differences.push(pair(swapped && name === "主件料號" ? "主替互換" : name, "A", left, "B", right));
    else if (left) matches.push(`${name}\u3000${left}`);
  }
  const common: string[] = [];
  for (const [pn, left] of before) {
    const right = after.get(pn);
    if (!right) {
      if (!swapped || pn !== key(b.partNumber)) differences.push(`B 移除替代料\u3000${pn}`);
    } else if (lineSignature(left) === lineSignature(right)) common.push(pn);
    else {
      for (const [name, x, y] of [["品名", left.name, right.name], ["規格", left.description, right.description],
        ["打件方式", left.mount, right.mount], ["承認狀態", left.approval, right.approval]]) {
        if (key(x) !== key(y)) differences.push(pair(`替代料 ${pn} ${name}`, "A", x, "B", y));
      }
    }
  }
  for (const pn of after.keys()) {
    if (!before.has(pn) && (!swapped || pn !== key(a.partNumber))) differences.push(`B 新增替代料\u3000${pn}`);
  }
  if (common.length) matches.push(`替代料\u3000${common.join("、")}`);
}

/** Keep the compact on-screen summary and the saved review identity independent of the report layout. */
export function differenceText(row: BomCompareRow): string {
  if (row.nvConflict) return "【待確認】" + row.nvConflict;
  const details: Details = { differences: [], matches: [], review: [] };
  const { differences, matches, review } = details;
  if (!row.own || !row.nv) {
    const left = row.mode === "69-69" ? "A" : row.mode === "69-nv" ? "69 BOM" : "我的 BOM";
    const right = row.mode === "69-69" ? "B" : "NV";
    const placement = (side?: { partNumber: string }) => !side ? "無此位號" : side.partNumber ? `有此位號（${side.partNumber}）` : "有此位號";
    differences.push(pair("位號", left, placement(row.own), right, placement(row.nv)));
  } else if (row.companyA && row.companyB) companyDetails(row.companyA, row.companyB, details);
  else nvDetails(row, details);
  if (row.note) review.push(row.note);
  const section = (title: string, items: string[]) => `【${title}】\n${items.map(item => "• " + item).join("\n")}`;
  return [
    differences.length ? section("差異", differences) : row.mpn === "near" && row.verdict === "same" ? "【差異】料號結尾不同，依比對規則列為相同" :
      row.verdict === "unknown" || !matches.length ? "【差異】資料不足，無法判定" : "【差異】已比對項目無差異",
    matches.length ? section("相同", matches) : "【相同】無可確認項目",
    review.length ? section("待確認", review) : "",
  ].filter(Boolean).join("\n");
}
