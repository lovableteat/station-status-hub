import type { BomCompareRow, BomCompareVerdict } from "./bomCompare.ts";
import type { Finding } from "./bomManufacturerEvidence.ts";
import { classify69, type QueueResult69 } from "./bom69Queue.ts";

// The board shows a single decision per group. Only a primary-only audit can have an alt-only warning.
export const queueLabels = { all: "全部", main: "待確認", clear: "PASS" };
export type Queue = keyof typeof queueLabels;
export const topicLabels = {
  spec: "規格不同", typo: "品名可能寫錯", mismatch: "原廠規格與 NV 不同",
  identity: "廠牌或料號不同", position: "位號或上件不同", substitute: "NV 有列替代料", elsewhere: "其他位號有列",
};
export type Topic = keyof typeof topicLabels;
export type Overview = {
  queue: Exclude<Queue, "all"> | "alt"; topics: Topic[]; tone: BomCompareVerdict; label: string;
  text: string; detail?: string;
};

const isTypo = (line: Finding) => line.category === "name" || line.category === "nv";
const bySpec = (line: Finding) => line.differences.length > 0 || isTypo(line) || line.category === "mismatch";

function describe(line: Finding, row: BomCompareRow) {
  const { item } = line;
  const diffs = item.differences.length || !item.main ? item.differences : row.differences;
  if (diffs.length) {
    return diffs.map(d => d.label + "　69 " + d.own + " ／ NV " + d.nv).join("、");
  }
  if (line.category === "mismatch" || isTypo(line)) return line.reasons[0];
  if (item.match === "maker") return "廠牌　69 " + item.maker + " ／ NV " + item.nvSource?.manufacturer;
  if (item.match === "suffix") return "尾碼不同　" + item.mpn + " ／ " + item.nvSource?.mpn;
  if (item.match === "missing") return "NV 沒列 " + item.maker + " " + item.mpn;
  return item.uncertain[0] || (item.match === "unknown" ? line.identity : "");
}

export function overviewFor(row: BomCompareRow, lines: Finding[]): Overview {
  if (row.nvConflict) return { queue: "main", topics: ["position"], label: "NV 位號重複", text: row.nvConflict, tone: "unknown" };
  const { verdict, audit } = row;
  const main = lines.find(f => f.item.main);
  const subs = lines.filter(f => !f.item.main);
  const winner = row.group69?.winner;
  if (winner) {
    const topics: Topic[] = [];
    if (subs.some(f => f.item.match === "exact")) topics.push("substitute");
    if (audit?.candidates.length) topics.push("elsewhere");
    return { topics, queue: "clear", tone: "same", label: "PASS",
      text: (winner.main ? "主料 " : "替代料 ") + winner.line.partNumber + " 符合 NV",
      detail: [winner.maker, winner.mpn].join(" ") };
  }
  const caution = ({ item }: Finding) => {
    // Use the line's own matched NV source for specs, even when the primary has different requirements.
    if (!item.line.partNumber) return "未填 PEGA 料號";
    const approval = item.line.approval;
    return approval && !/^(?:完全承認|已承認|APPROVED)$/i.test(approval) ? "69 的承認狀態為「" + approval + "」" : "";
  };
  const needsReview = (line: Finding) => line.category !== "ok" || Boolean(caution(line)) || line.pending;
  const flagged = subs.filter(needsReview);
  const placement = verdict === "fitted" || verdict === "nvOnly" || verdict === "ownOnly";
  const topics: Topic[] = [];
  if (placement) topics.push("position");
  if (row.differences.length || lines.some(bySpec)) topics.push("spec");
  if (lines.some(isTypo)) topics.push("typo");
  if (lines.some(f => f.category === "mismatch")) topics.push("mismatch");
  if (verdict === "mpn" || lines.some(f => f.item.match !== "exact" && f.item.match !== "unknown")) topics.push("identity");
  const listed = subs.filter(f => f.item.match === "exact");
  if (listed.length) topics.push("substitute");
  if (audit?.candidates.length) topics.push("elsewhere");
  if (placement || !main) return {
    topics, queue: "main", tone: verdict, label: verdict === "fitted" ? "上件不同" : "缺位號",
    text: verdict === "ownOnly" ? "69 有這個位號，NV 沒有" : verdict === "nvOnly" ? "NV 有這個位號，69 沒有" :
      row.own?.notFitted ? "69 不上件，NV 上件" : "69 上件，NV 不上件",
  };
  const primary = verdict !== "same" || audit?.kind !== "main" || !!row.note || needsReview(main);
  if (!primary && !flagged.length) {
    return { topics, queue: "clear", label: "未見差異", tone: "same",
      text: subs.length ? "主料和 " + subs.length + " 筆替代料都在 NV 清單內" : "NV 有列這顆主料" };
  }
  const focus = primary ? main : flagged.find(bySpec) ?? flagged[0];
  const spec = bySpec(focus) || primary && !!row.differences.length;
  const identity = focus.item.match !== "exact" && focus.item.match !== "unknown";
  const reason = describe(focus, row) || caution(focus) || row.note || "請核對廠牌、料號及核准狀態";
  const text = (primary ? "主料" : "替代料 " + (focus.item.line.partNumber || "第 " + focus.item.line.line + " 列")) + " · " + reason;
  const alt = flagged.find(bySpec);
  const shared = main.item.differences.length && subs.length && subs.every(s => describe(s, row) === reason);
  let detail = "";
  if (!primary) {
    detail = "主料未見差異" + (flagged.length > 1 ? "，" + subs.length + " 筆替代料中有 " + flagged.length + " 筆待查" : "");
  } else if (main.item.match !== "exact" && listed.length) {
    const part = listed.find(f => !needsReview(f)) ?? listed[0];
    detail = "NV 有列替代料 " + (part.item.line.partNumber || part.item.mpn) + (shared ? "，也有相同差異" : needsReview(part) ? "，仍需核對" : "");
  } else if (shared) {
    detail = subs.length + " 筆替代料也有相同差異";
  } else if (audit?.kind === "elsewhere" && audit.candidates[0]) {
    const { line, parent } = audit.candidates[0];
    detail = "NV 指定的料列在 " + parent.refs[0] + "（PEGA " + (line.partNumber || "未填") + "）";
  } else if (!spec && alt) {
    detail = "替代料 " + alt.item.line.partNumber + " 的規格也有差異";
  }
  const label = isTypo(focus) ? (focus.category === "name" ? "69 品名待查" : "NV 描述待查") :
    spec ? "規格不同" : identity ? focus.item.match === "maker" ? "廠牌不同" : focus.item.match === "suffix" ? "尾碼不同" : "NV 沒列" : "待確認";
  return { topics, queue: primary ? "main" : "alt", label, text, detail,
    tone: isTypo(focus) ? "mpn" : spec ? "spec" : identity ? "mpn" : "unknown" };
}

export function summarize69(rows: BomCompareRow[], findings: ReadonlyMap<string, Finding[]>) {
  const summaries = new Map<string, Overview>();
  const counts = { all: rows.length, main: 0, alt: 0, clear: 0 };
  const topics = new Map<Topic, number>();
  const byId = new Map<string, QueueResult69>();
  const groups = { diff: 0, review: 0, single: 0, pass: 0 };
  const refs = { ...groups };
  for (const row of rows) {
    const lines = findings.get(row.id) ?? [];
    const entry = overviewFor(row, lines);
    const answer = classify69(row, lines, entry);
    byId.set(row.id, answer);
    groups[answer.bucket]++;
    refs[answer.bucket] += row.refs.length;
    // A primary spec difference may still be under review after checking alternates.
    if (row.group69) {
      entry.topics = entry.topics.filter(topic => topic !== "spec");
      if (answer.bucket === "diff" && answer.label === topicLabels.spec) entry.topics.push("spec");
    }
    summaries.set(row.id, entry);
    counts[entry.queue]++;
    for (const topic of entry.topics) topics.set(topic, (topics.get(topic) ?? 0) + 1);
  }
  return { summaries, counts, topics, analysis: { byId, counts: groups, refs } };
}
