import { validCircuitAudit } from "./circuitAudit.ts";
import { CONTROL_COLUMNS } from "./controlSignals.ts";
import { isSafeRelativePath } from "./files.ts";
import { byCheckTime, previousReplyContext, relinkReplies, validRunId } from "./reviewTools.ts";
import type { ComparisonSession } from "./types.ts";
import { variantRules } from "./liveVariants.ts";

const DATABASE = "work-platform:comparison:v1";
const STORE = "sessions";
const PREFERENCES = "preferences";
const MAX_ROWS = 100000;
const MAX_REPORT_BYTES = 256 * 1024 * 1024;
export const REPLY_FIELDS = ["disp", "owner", "target_rev", "note", "filled"] as const;
const ARTIFACT_MIMES: Record<string, string> = {
  pdf: "application/pdf", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  json: "application/json", csv: "text/csv", txt: "text/plain", html: "text/html", db: "application/vnd.sqlite3",
  drawio: "application/vnd.jgraph.mxfile",
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function text(value: unknown, required = false, limit = Infinity): value is string {
  return typeof value === "string" && value.length <= limit && (!required || value.trim().length > 0);
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= MAX_ROWS && value.every(item => text(item));
}

function keys(value: Record<string, unknown>, required: string[], optional: string[] = []): boolean {
  return required.every(key => Object.prototype.hasOwnProperty.call(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

function timestamp(value: unknown): boolean {
  return text(value, true, 40) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
}

function jsonRecord(value: unknown): value is Record<string, unknown> {
  if (!record(value)) return false;
  const pending: { value: unknown; depth: number }[] = [{ value, depth: 0 }];
  let count = 0;
  while (pending.length) {
    const item = pending.pop()!;
    if (++count > 1000000 || item.depth > 64) return false;
    if (item.value === null || typeof item.value === "boolean" || text(item.value)) continue;
    if (typeof item.value === "number" && Number.isFinite(item.value)) continue;
    if (!Array.isArray(item.value) && !record(item.value)) return false;
    if (Object.keys(item.value).some(key => ["__proto__", "constructor", "prototype"].includes(key))) return false;
    for (const value of Object.values(item.value)) pending.push({ value, depth: item.depth + 1 });
  }
  return true;
}

function records(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.length <= MAX_ROWS && value.every(jsonRecord);
}

function toolWording(value: unknown, finding = false): boolean {
  return record(value) && keys(value, finding ? ["index", "tag", "title", "detail"] : ["tag", "title", "detail"])
    && ["", "請修改", "請確認", "備查"].includes(value.tag as string)
    && text(value.title) && text(value.detail);
}

function sourcePath(value: unknown): boolean {
  return text(value) && (value === "" || value === "." || isSafeRelativePath(value));
}

function nonnegativeInt(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function validCoverage(value: unknown): boolean {
  return record(value) && nonnegativeInt(value.hit_nodes) && Object.entries(value).every(([key, item]) => {
    if (key === "connectors") return record(item) && Object.values(item).every(nonnegativeInt);
    if (key === "near_miss" || key === "rail_hits") return strings(item);
    return nonnegativeInt(item);
  });
}

function validCheck(value: unknown): boolean {
  if (!record(value)) return false;
  if (value.status === "skipped" || value.status === "failed") return keys(value, ["status", "reason"]) && text(value.reason, true);
  return keys(value, ["status"]) && (value.status === "ran" || value.status === "disabled");
}

function controlSignals(value: unknown, single: boolean): boolean {
  if (!jsonRecord(value) || !keys(value, ["label", "generated", "single", "summary", "coverage", "intro", "limits", "listTokens", "tables", "hasPdf", "annotated"], ["gpioComplete", "listTokensEmpty"])) return false;
  if (!text(value.label, true, 120) || !text(value.generated, false, 80) || value.single !== single || typeof value.hasPdf !== "boolean") return false;
  if (!text(value.summary, false, 4000) || !text(value.intro, false, 4000) || !strings(value.limits) || !strings(value.listTokens)) return false;
  if (value.gpioComplete !== undefined && typeof value.gpioComplete !== "boolean") return false;
  if (value.listTokensEmpty !== undefined && value.listTokensEmpty !== (value.listTokens.length === 0)) return false;
  if (!validCoverage(value.coverage) || !record(value.annotated) || !Object.values(value.annotated).every(nonnegativeInt)) return false;
  const tables = value.tables;
  if (!record(tables) || !keys(tables, ["warn", "unknown", "gpio", "all"])) return false;
  return Object.entries(CONTROL_COLUMNS).every(([view, columns]) => {
    const rows = tables[view];
    const required = [...columns, "_key", "_status"];
    return Array.isArray(rows) && rows.length <= MAX_ROWS && rows.every(row =>
      record(row) && keys(row, required) && Object.entries(row).every(([column, cell]) =>
        column === "頁" ? cell === "" || (typeof cell === "number" && Number.isSafeInteger(cell) && cell > 0) : text(cell)));
  });
}

export function parseSessionSnapshot(value: unknown): ComparisonSession {
  function require(condition: unknown, detail: string): asserts condition {
    if (!condition) throw new Error(`工作階段資料無效：${detail}`);
  }
  require(record(value) && keys(value, ["version", "projectName", "id", "result", "replies", "history", "savedAt"], ["libraryYaml", "lastReviewKey", "reviewState", "variantReplies"]), "缺少欄位或含有未知欄位");
  require(value.lastReviewKey === undefined || text(value.lastReviewKey, false, 1024), "上次審查位置");
  require(value.version === 1 && text(value.projectName, true, 163) && text(value.id, true, 1024) && timestamp(value.savedAt), "版本、比對名稱、識別碼或儲存時間");
  require(value.libraryYaml === undefined || (text(value.libraryYaml, false, 2 * 1024 * 1024) && new TextEncoder().encode(value.libraryYaml).byteLength <= 2 * 1024 * 1024), "位址庫 YAML 不可超過 2 MiB");
  const result = value.result;
  require(record(result) && keys(result, ["meta", "findings", "rows", "overview", "capRows", "railTodo", "railDomain", "powerTree", "powerTreeA", "i2cMap", "i2cMapA", "inputIssues", "warnings", "library", "artifacts"], ["circuitAudit", "engine051", "heldRows", "bomLookup", "rootcause", "mode", "bomCheck", "ctrlPull", "ruleNames", "engineNotes", "i2cMissing", "hasSchematicPdfB", "partial", "replyAliases", "replyEvidence", "wordingMode", "findingWording", "pdfWording", "pdfFont", "source", "scope"]), "比對結果結構");
  require(result.circuitAudit === undefined || (jsonRecord(result.circuitAudit) && validCircuitAudit(result.circuitAudit)), "線路與電阻功率分析");
  require(result.engine051 === undefined || validEngine(result.engine051), "比對設定與輸入摘要");
  require(result.bomLookup === undefined || (validLookup(result.bomLookup)
    && (!record(result.engine051) || result.bomLookup.run_id === result.engine051.runId)), "BOM 對照資料");
  require(result.wordingMode === undefined || result.wordingMode === "zh" || result.wordingMode === "raw", "說明語言設定");
  require(result.pdfWording === undefined || result.pdfWording === "zh" || result.pdfWording === "raw" || result.pdfWording === "no-cjk", "PDF 字型狀態");
  require(result.pdfFont === undefined || result.pdfFont === "embedded" || result.pdfFont === "cid" || result.pdfFont === "none", "PDF 字型來源");
  const source = result.source;
  require(source === undefined || (record(source) && keys(source, ["a", "b", "generated"])
    && sourcePath(source.a) && sourcePath(source.b) && text(source.generated, true, 80)), "圖表來源");
  require(result.partial === undefined || typeof result.partial === "boolean", "部分結果標記");
  require(result.hasSchematicPdfB === undefined || typeof result.hasSchematicPdfB === "boolean", "B 版線路圖來源");
  require(result.ruleNames === undefined || (record(result.ruleNames) && Object.keys(result.ruleNames).length <= 1000 && Object.entries(result.ruleNames).every(([rule, name]) => text(rule, true, 120) && !["__proto__", "constructor", "prototype"].includes(rule) && text(name, false, 400))), "規則名稱");
  require(result.ctrlPull === undefined || controlSignals(result.ctrlPull, result.mode === "single"), "控制訊號 PU／PD 資料");
  const scope = result.scope;
  if (scope !== undefined) {
    require(record(scope) && keys(scope, ["kind", "parts", "notChecked"]) && scope.kind === "dsn"
      && result.mode !== "single" && record(scope.parts) && keys(scope.parts, ["a", "b"])
      && [scope.parts.a, scope.parts.b].every(n => nonnegativeInt(n) && n !== 0)
      // The names are shown as written by the engine; only their shape is checked, so a later rewording still loads.
      && Array.isArray(scope.notChecked) && scope.notChecked.length >= 1 && scope.notChecked.length <= 40
      && scope.notChecked.every(name => text(name, true, 80))
      && Array.isArray(result.inputIssues) && result.inputIssues[0]?.[0] === "ERROR", "DSN 比對範圍");
  }
  const notes = result.engineNotes;
  require(notes === undefined || (record(notes) && keys(notes, ["ctrlPull", "i2c"]) && validCheck(notes.ctrlPull) && validCheck(notes.i2c)), "引擎執行狀態");
  if (scope !== undefined) {
    require(record(notes) && [notes.ctrlPull, notes.i2c].every(check => record(check) && check.status === "skipped")
      && result.ctrlPull === undefined, "DSN 未檢查狀態");
  }
  require(result.i2cMissing === undefined || (Array.isArray(result.i2cMissing) && result.i2cMissing.length <= MAX_ROWS
    && result.i2cMissing.every(row => record(row) && keys(row, ["bus", "refdes", "symbol", "bom", "states", "note"])
      && Object.values(row).every(value => text(value)))), "缺位址表清單");
  require(result.mode === undefined || result.mode === "single" || result.mode === "compare", "工作模式");
  require(result.bomCheck === undefined || jsonRecord(result.bomCheck), "BOM 一致性檢查");
  require(result.rootcause === undefined || jsonRecord(result.rootcause), "根因摘要");
  const meta = result.meta;
  require(record(meta) && (meta.input_gate === undefined || (record(meta.input_gate) && keys(meta.input_gate, ["apply_verdict"])
    && typeof meta.input_gate.apply_verdict === "boolean")), "輸入完整性設定");
  require(record(meta) && keys(meta, ["tool_version", "generated", "a", "b"], ["rules_version", "config_hash", "warnings", "input_gate"]), "報表中繼資料");
  require(text(meta.tool_version, true, 120) && text(meta.generated, true, 80), "工具版本或產生時間");
  require(["rules_version", "config_hash"].every(key => meta[key] === undefined || text(meta[key], false, 256)), "規則版本或設定雜湊");
  require(meta.warnings === undefined || strings(meta.warnings), "中繼資料警告");
  for (const side of ["a", "b"]) {
    const design = meta[side];
    require(record(design) && keys(design, ["label", "sources"]) && text(design.label, true, 120) && records(design.sources), `${side.toUpperCase()} 版本資料`);
  }
  const a = meta.a as { label: string };
  const b = meta.b as { label: string };
  require(value.projectName.length <= 120 || (a.label.length <= 80 && b.label.length <= 80 && value.projectName === `${a.label} → ${b.label}`), "比對名稱長度");
  require(validRunId(value.id, value.projectName, a.label, b.label), "識別碼與比對名稱／版本不一致");
  for (const field of ["findings", "overview", "capRows", "railTodo", "railDomain", "library"]) require(records(result[field]), `${field} 清單`);
  const findingWording = result.findingWording;
  if (findingWording !== undefined) {
    const indexes = new Set((result.findings as Record<string, unknown>[]).map((_, index) => index));
    require(Array.isArray(findingWording) && findingWording.length === indexes.size
      && findingWording.every(row => toolWording(row, true) && indexes.delete(row.index)), "檢查結果顯示文字");
  }
  for (const field of ["powerTree", "powerTreeA", "i2cMap", "i2cMapA"]) require(jsonRecord(result[field]), `${field} 圖表`);
  require(strings(result.warnings), "警告清單");
  require(Array.isArray(result.inputIssues) && result.inputIssues.length <= MAX_ROWS && result.inputIssues.every(item => Array.isArray(item) && item.length === 2 && item.every(value => text(value))), "輸入問題清單");
  require(Array.isArray(result.rows) && result.rows.length <= MAX_ROWS, "追蹤列數不可超過 100000");
  const rowKeys = new Map<string, string>();
  require(result.heldRows === undefined || (Array.isArray(result.heldRows) && result.heldRows.length + result.rows.length <= MAX_ROWS), "隱藏追蹤列");
  function checkRow(row: unknown): asserts row is Record<string, unknown> {
    // The 2026-10-27 engine adds evidence / parent / children; sessions saved by earlier engines have none of them.
    require(record(row) && keys(row, ["key", "gid", "category", "rule", "severity", "status", "page", "page_title", "refdes", "pins", "nets", "title", "detail", "related", "dest"], ["evidence", "parent", "children", "wording", "refdesAll", "fingerprint", "dgReason", "toolSeverity", "verdict", "verdict_reasons", "links"]), "追蹤列結構");
    require(row.links === undefined || (Array.isArray(row.links) && row.links.length === 2 && text(row.links[0]) && strings(row.links[1])), "原始關聯列");
    require(row.fingerprint === undefined || (text(row.fingerprint) && /^(?:v\d+|rf1):[a-f0-9]{64}$/.test(row.fingerprint)), "追蹤列指紋");
    require(row.refdesAll === undefined || strings(row.refdesAll), "完整位號清單");
    require(row.toolSeverity === undefined || (text(row.toolSeverity) && ["ERROR", "WARN", "INFO"].includes(row.toolSeverity)), "工具嚴重度");
    require(row.dgReason === undefined || ["", "TP", "Coupon", "Power"].includes(row.dgReason as string), "降級原因");
    require((row.verdict === undefined || text(row.verdict)) && (row.verdict_reasons === undefined || records(row.verdict_reasons)), "判定依據");
    require(row.wording === undefined || toolWording(row.wording), "追蹤列顯示文字");
    require(row.evidence === undefined || jsonRecord(row.evidence), "追蹤列證據");
    require(row.parent === undefined || text(row.parent, false, 1024), "追蹤列父項");
    require(row.children === undefined || strings(row.children), "追蹤列子項");
    require(["key", "gid", "category", "rule", "severity", "status", "page_title", "title", "detail", "dest"].every(field => text(row[field], field === "key")), "追蹤列文字欄位");
    require(["category", "status", "severity"].every(field => text(row[field], true, 120) && !["__proto__", "constructor", "prototype"].includes(row[field] as string)), "追蹤列分類、狀態或嚴重度");
    require(row.page === null || (Number.isSafeInteger(row.page) && (row.page as number) > 0), "追蹤列頁碼");
    require(["refdes", "pins", "nets", "related"].every(field => strings(row[field])), "追蹤列接腳／網路清單");
  }
  for (const row of [...result.rows, ...(Array.isArray(result.heldRows) ? result.heldRows : [])]) {
    checkRow(row);
    require(!rowKeys.has(row.key as string), "追蹤 Key 重複");
    rowKeys.set(row.key as string, row.rule as string);
  }
  const variants = record(result.engine051) && result.engine051.liveVariants;
  if (variants) {
    require(record(variants) && keys(variants, [], ["gp", "pc"]), "審查開關");
    for (const [sw, variant] of Object.entries(variants)) {
      require(record(variant) && typeof variant.on === "boolean" && typeof variant.ok === "boolean" && text(variant.why)
        && keys(variant, ["on", "ok", "why"], variant.ok ? ["rows", "findings", "findingWording"] : []), "審查開關狀態");
      if (!variant.ok) continue;
      const rules = variantRules[sw as keyof typeof variantRules];
      require(Array.isArray(variant.rows) && variant.rows.length <= MAX_ROWS && records(variant.findings)
        && (variant.findings as Record<string, unknown>[]).every(f => rules.includes(f.rule as string)), "審查開關檢查結果");
      const indexes = new Set((variant.findings as unknown[]).map((_, index) => index));
      require(Array.isArray(variant.findingWording) && variant.findingWording.length === indexes.size
        && variant.findingWording.every(row => toolWording(row, true) && indexes.delete(row.index)), "審查開關顯示文字");
      const seen = new Set();
      for (const row of variant.rows) {
        checkRow(row);
        require(rules.includes(row.rule as string) && row.fingerprint && !seen.has(row.key)
          && (!rowKeys.has(row.key as string) || rowKeys.get(row.key as string) === row.rule), "審查開關追蹤列");
        seen.add(row.key);
        rowKeys.set(row.key as string, row.rule as string);
      }
    }
    require(rowKeys.size <= MAX_ROWS, "審查開關追蹤列數不可超過 100000");
  }
  for (const [mapping, targetsRows] of [[result.replyAliases, true], [result.replyEvidence, false]] as const) {
    if (mapping === undefined) continue;
    require(record(mapping) && Object.entries(mapping).every(([key, target]) => {
      const rule = /^(BOM_ALT_ORPHAN|BOM_REF_UNRESOLVED)\|(?:#\d+)?$/.exec(key)?.[1];
      return rule && typeof target === "string" && ((!targetsRows && target === "") ||
        target.startsWith(rule + "|") && /^[a-f0-9]{24}(?:#\d+)?$/.test(target.slice(rule.length + 1)) && (!targetsRows || rowKeys.has(target)));
    }), "舊回覆的追蹤 Key 對照");
  }
  require(record(value.replies) && Object.keys(value.replies).length <= MAX_ROWS, "回覆清單");
  if (value.variantReplies !== undefined) {
    require(record(value.variantReplies) && Object.keys(value.variantReplies).length <= MAX_ROWS, "另一種設定的回覆");
    for (const [key, entry] of Object.entries(value.variantReplies)) {
      require(text(key, true) && !["__proto__", "constructor", "prototype"].includes(key)
        && record(entry) && keys(entry, ["fingerprint", "reply"]) && text(entry.fingerprint) && /^(?:v\d+|rf1):[a-f0-9]{64}$/.test(entry.fingerprint)
        && record(entry.reply) && keys(entry.reply, [...REPLY_FIELDS]) && REPLY_FIELDS.every(field => text((entry.reply as Record<string, unknown>)[field])), "另一種設定的回覆欄位");
    }
  }
  for (const [key, reply] of Object.entries(value.replies)) {
    require(text(key, true) && !["__proto__", "constructor", "prototype"].includes(key), "回覆 Key");
    require(record(reply) && keys(reply, [...REPLY_FIELDS]) && REPLY_FIELDS.every(field => text(reply[field])), "回覆欄位");
  }
  if (value.reviewState !== undefined) {
    const state = value.reviewState;
    require(record(state) && keys(state, ["baseName", "pending", "changed"], ["previous", "answered"]) && text(state.baseName, true, 163)
      && typeof state.pending === "boolean" && record(state.changed) && Object.keys(state.changed).length <= MAX_ROWS, "審查接續狀態");
    require(!state.pending || (!Object.keys(value.replies).length && !Object.keys(value.variantReplies ?? {}).length && !Object.keys(state.changed).length
      && Array.isArray(value.history) && !value.history.length), "待確認的審查不能含有回覆");
    for (const extra of [state.previous, state.answered]) {
      if (extra !== undefined) require(jsonRecord(extra) && Object.values(extra).every(v => jsonRecord(v)
        && text(v.severity) && (v.record === undefined || jsonRecord(v.record)))
        && Object.keys(extra).length <= (state.pending ? 0 : MAX_ROWS), "先前回覆與確認紀錄");
    }
    for (const [key, reply] of Object.entries(state.changed)) {
      require(text(key, true) && !["__proto__", "constructor", "prototype"].includes(key)
        && record(reply) && keys(reply, [...REPLY_FIELDS]) && REPLY_FIELDS.every(field => text(reply[field])), "變更前的回覆");
    }
  }
  require(Array.isArray(value.history) && value.history.length <= MAX_ROWS, "修改紀錄清單");
  for (const change of value.history) {
    require(record(change) && keys(change, ["key", "field", "old", "value", "at"], ["via", "host"]), "修改紀錄結構");
    require((change.via === undefined || text(change.via, true, 64)) && (change.host === undefined || text(change.host, true, 64)), "修改紀錄途徑或電腦");
    require(text(change.key, true) && REPLY_FIELDS.includes(change.field as typeof REPLY_FIELDS[number]) && text(change.old) && text(change.value) && timestamp(change.at), "修改紀錄欄位");
  }
  require(Array.isArray(result.artifacts) && result.artifacts.length <= 999, "報表清單");
  const artifactKeys = new Set<string>();
  const artifactNames = new Set<string>();
  let reportBytes = 0;
  for (const artifact of result.artifacts) {
    require(record(artifact) && keys(artifact, ["key", "name", "mime", "bytes"]), "報表結構");
    require(text(artifact.key, true, 120) && isSafeRelativePath(artifact.name) && !artifact.name.includes("/") && /\.(pdf|xlsx|json|csv|txt|html|db|drawio)$/i.test(artifact.name) && text(artifact.mime, true, 120), "報表檔名或型別");
    require(artifact.mime === ARTIFACT_MIMES[(artifact.name as string).split(".").at(-1)!.toLowerCase()], "報表 MIME 與檔名不一致");
    require(artifact.bytes instanceof ArrayBuffer, "報表缺少二進位資料");
    require(!["viewer", "bom_compare"].includes(artifact.key as string) || artifact.mime === "application/json", "比對資料必須是 JSON");
    require(!["schematic", "schematic_a", "schematic_clean_a", "schematic_clean_b"].includes(artifact.key as string) || artifact.mime === "application/pdf", "線路圖必須是 PDF");
    require(artifact.mime !== "application/pdf" || new TextDecoder().decode(new Uint8Array(artifact.bytes, 0, Math.min(5, artifact.bytes.byteLength))) === "%PDF-", "PDF 檔頭無效");
    require(!artifactKeys.has(artifact.key as string) && !artifactNames.has((artifact.name as string).toLowerCase()), "報表 Key 或檔名重複");
    artifactKeys.add(artifact.key as string);
    artifactNames.add((artifact.name as string).toLowerCase());
    reportBytes += artifact.bytes.byteLength;
    require(reportBytes <= MAX_REPORT_BYTES, "報表總量不可超過 256 MiB");
  }
  const session = value as unknown as ComparisonSession;
  const legacy = Object.keys(session.replies).filter(key => /^(BOM_ALT_ORPHAN|BOM_REF_UNRESOLVED)\|(?:#\d+)?$/.test(key) && !rowKeys.has(key));
  if (!legacy.length) return session;
  const { replyEvidence } = previousReplyContext(session);
  const aliases: Record<string, string> = {};
  for (const key of legacy) {
    const target = replyEvidence?.[key];
    if (!target || session.replies[target] || !rowKeys.has(target)) continue;
    if (session.result.rows.some(row => row.key.startsWith(target + "#"))) continue;
    if (legacy.filter(old => replyEvidence?.[old] === target).length === 1) aliases[key] = target;
  }
  if (!Object.keys(aliases).length) return session;
  return { ...session, replies: relinkReplies(session.replies, aliases),
    result: { ...session.result, replyAliases: { ...session.result.replyAliases, ...aliases },
      replyEvidence: { ...session.result.replyEvidence, ...aliases } } };
}

function account(value: string): void {
  if (!text(value, true, 256)) throw new Error("需要有效的登入帳號才能使用本機儲存");
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("瀏覽器不支援本機儲存，請先匯出備份")); return; }
    let request: IDBOpenDBRequest;
    try { request = indexedDB.open(DATABASE, 1); }
    catch { reject(new Error("無法開啟本機儲存，請先匯出備份")); return; }
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: ["accountId", "id"] });
      store.createIndex("accountId", "accountId");
      request.result.createObjectStore(PREFERENCES, { keyPath: "accountId" });
    };
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new Error("本機儲存被其他分頁占用，請關閉其他分頁後重試")); };
    request.onerror = () => reject(new Error(`無法開啟本機儲存：${request.error?.message || "請先匯出備份"}`));
    request.onsuccess = () => {
      if (blocked) { request.result.close(); return; }
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}

// Sync eligibility belongs to this account's local record, never to a portable
// backup. Only a freshly executed run can enroll, not an imported file.
const cloudOwners = new WeakMap<ComparisonSession["result"], string>();
export function syncEnabledFor(accountId: string, session: ComparisonSession) {
  return cloudOwners.get(session.result) === accountId;
}
function storedSession(value: unknown, accountId: string): ComparisonSession {
  if (!record(value) || value.accountId !== accountId) throw new Error("帳號資料不一致");
  const { accountId: _accountId, syncRun, ...snapshot } = value;
  const session = parseSessionSnapshot(snapshot);
  if (syncRun === true) cloudOwners.set(session.result, accountId);
  return session;
}

// The read and patch share one IndexedDB transaction, including when another tab edits the same run.
export async function saveSession(accountId: string, session: ComparisonSession, edit?: (latest: ComparisonSession, source?: ComparisonSession) => ComparisonSession, sourceId?: string | { newRun: true; syncRun?: boolean }): Promise<ComparisonSession> {
  account(accountId);
  const initial = parseSessionSnapshot(session);
  const db = await openDatabase();
  try {
    return await new Promise<ComparisonSession>((resolve, reject) => {
      let saved = initial;
      const transaction = db.transaction(STORE, "readwrite");
      const store = transaction.objectStore(STORE);
      transaction.oncomplete = () => resolve(saved);
      transaction.onerror = transaction.onabort = () => reject(new Error(transaction.error?.message || "儲存空間不足或瀏覽器拒絕寫入"));
      if (typeof sourceId === "object") {
        // New results and imports are append-only. Keep the latest review on the
        // same inputs, including a run saved by another tab during comparison.
        if (!edit) { store.add({ accountId, ...initial }); return; }
        const { a, b } = initial.result.meta;
        const legacy = JSON.stringify([initial.projectName, a.label, b.label]);
        const prefix = legacy.slice(0, -1) + ",";
        const range = IDBKeyRange.bound([accountId, prefix], [accountId, prefix + "\uffff"]);
        const runs = store.openCursor(range, "prev");
        const sameMode = (item: ComparisonSession) => (item.result.mode === "single") === (initial.result.mode === "single");
        const insert = (prior?: ComparisonSession) => {
          try {
            saved = edit(initial, prior);
            if (sourceId.syncRun) cloudOwners.set(saved.result, accountId);
            store.add({ accountId, ...(sourceId.syncRun && { syncRun: true }), ...parseSessionSnapshot(saved) });
          } catch (error) { transaction.abort(); reject(error); }
        };
        runs.onsuccess = () => {
          try {
            const cursor = runs.result;
            if (cursor) {
              const prior = storedSession(cursor.value, accountId);
              if (sameMode(prior)) insert(prior);
              else cursor.continue();
              return;
            }
            const old = store.get([accountId, legacy]);
            old.onsuccess = () => {
              try {
                const prior = old.result && storedSession(old.result, accountId);
                insert(prior && sameMode(prior) ? prior : undefined);
              } catch (error) { transaction.abort(); reject(error); }
            };
          } catch (error) { transaction.abort(); reject(error); }
        };
        return;
      }
      if (!edit) { store.put({ accountId, ...initial }); return; }
      // Read the continuation source and destination in the same write transaction.
      const source = sourceId ? store.get([accountId, sourceId]) : undefined;
      const read = store.get([accountId, initial.id]);
      read.onsuccess = () => {
        try {
          const latest = read.result ? storedSession(read.result, accountId) : initial;
          saved = edit(latest, source?.result ? storedSession(source.result, accountId) : undefined);
          if (saved !== latest || !read.result) {
            const syncRun = syncEnabledFor(accountId, latest);
            if (syncRun) cloudOwners.set(saved.result, accountId);
            const value = { accountId, ...(syncRun && { syncRun: true }), ...parseSessionSnapshot(saved) };
            if (saved.id === initial.id) store.put(value);
            else store.add(value);
          }
        } catch (error) { transaction.abort(); reject(error); }
      };
    });
  } catch (error) {
    throw new Error(`本機儲存失敗，請匯出備份：${error instanceof Error ? error.message : String(error)}`);
  } finally { db.close(); }
}

export async function readSession(accountId: string, id: string): Promise<ComparisonSession | undefined> {
  account(accountId);
  const db = await openDatabase();
  try {
    return await new Promise<ComparisonSession | undefined>((resolve, reject) => {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).get([accountId, id]);
      request.onerror = () => reject(new Error("無法讀取這份比對的回覆。"));
      request.onsuccess = () => {
        try { resolve(request.result && storedSession(request.result, accountId)); }
        catch (error) { reject(error); }
      };
    });
  } finally { db.close(); }
}

// A long history can contain gigabytes of reports. Keep the filenames needed
// for chart selection and review continuity, then load bytes for one run only.
export type RunListItem = ComparisonSession & { deferredReports?: true };
export function runListItem(session: ComparisonSession): RunListItem {
  if (!session.result.artifacts.some(file => file.bytes.byteLength >= 512 * 1024)) return session;
  const empty = new ArrayBuffer(0);
  const result = { ...session.result, artifacts: session.result.artifacts.map(file => ({ ...file, bytes: empty })) };
  const owner = cloudOwners.get(session.result);
  if (owner) cloudOwners.set(result, owner);
  return { ...session, result, deferredReports: true };
}

export async function listSessions(accountId: string, deferReports = false): Promise<RunListItem[]> {
  account(accountId);
  const db = await openDatabase();
  try {
    return await new Promise<RunListItem[]>((resolve, reject) => {
      const transaction = db.transaction(STORE, "readonly");
      const request = transaction.objectStore(STORE).index("accountId").openCursor(accountId);
      const sessions: RunListItem[] = [];
      request.onsuccess = () => {
        try {
          const cursor = request.result;
          if (!cursor) return;
          const item = storedSession(cursor.value, accountId);
          sessions.push(deferReports ? runListItem(item) : item);
          cursor.continue();
        } catch (error) { reject(new Error(`無法讀取本機儲存，原有資料已保留：${error instanceof Error ? error.message : String(error)}`)); }
      };
      transaction.oncomplete = () => resolve(sessions.sort(byCheckTime));
      transaction.onerror = transaction.onabort = () => reject(new Error(`本機儲存讀取失敗：${transaction.error?.message || "瀏覽器拒絕讀取"}`));
    });
  } finally { db.close(); }
}

export type LibraryWrite = { saved: true } | { saved: false; currentYaml: string };

export async function saveLibrary(accountId: string, yaml: string, expected?: string): Promise<LibraryWrite> {
  account(accountId);
  if (!text(yaml, false, 2 * 1024 * 1024) || new TextEncoder().encode(yaml).byteLength > 2 * 1024 * 1024) throw new Error("位址庫 YAML 必須是小於或等於 2 MiB 的文字");
  const db = await openDatabase();
  try {
    return await new Promise<LibraryWrite>((resolve, reject) => {
      const transaction = db.transaction(PREFERENCES, "readwrite");
      const store = transaction.objectStore(PREFERENCES);
      let outcome: LibraryWrite = { saved: true };
      transaction.oncomplete = () => resolve(outcome);
      transaction.onerror = transaction.onabort = () => reject(new Error(transaction.error?.message || "瀏覽器拒絕寫入"));
      const read = store.get(accountId);
      read.onsuccess = () => {
        const current = read.result?.yaml || "devices: []\n";
        if (expected !== undefined && expected !== current) outcome = { saved: false, currentYaml: current };
        else store.put({ accountId, yaml });
      };
    });
  } catch (error) {
    throw new Error(`本機位址庫儲存失敗，請另存 YAML：${error instanceof Error ? error.message : String(error)}`);
  } finally { db.close(); }
}

export async function readLibrary(accountId: string): Promise<string> {
  account(accountId);
  const db = await openDatabase();
  try {
    return await new Promise<string>((resolve, reject) => {
      const transaction = db.transaction(PREFERENCES, "readonly");
      const request = transaction.objectStore(PREFERENCES).get(accountId);
      let yaml = "";
      request.onsuccess = () => {
        const stored = request.result;
        if (stored === undefined) return;
        if (!record(stored) || !keys(stored, ["accountId", "yaml"]) || stored.accountId !== accountId || typeof stored.yaml !== "string") {
          reject(new Error("本機位址庫儲存資料無效，原有資料已保留")); return;
        }
        yaml = stored.yaml;
      };
      transaction.oncomplete = () => resolve(yaml);
      transaction.onerror = transaction.onabort = () => reject(new Error(`本機位址庫儲存讀取失敗：${transaction.error?.message || "瀏覽器拒絕讀取"}`));
    });
  } finally { db.close(); }
}

function validEngine(x: unknown): boolean {
  if (!jsonRecord(x) || !keys(x, ["runId", "manifest", "refdes", "inputNotes", "downgradeSnapshot", "gpSuffix", "rulePool", "settings", "powerParts"], ["ruleFile", "ruleFileSkip", "liveVariants"])
      || (x.liveVariants !== undefined && !record(x.liveVariants))
      || (x.ruleFileSkip !== undefined && typeof x.ruleFileSkip !== "boolean")
      || !text(x.runId) || !/^[a-f0-9]{32}$/.test(x.runId)) return false;
  if (x.ruleFile != null && (!jsonRecord(x.ruleFile)
    || (x.ruleFile.file != null && (!record(x.ruleFile.file) || !text(x.ruleFile.file.version)))
    || (x.ruleFile.catalog !== undefined && !records(x.ruleFile.catalog))
    || (x.ruleFile.tunes !== undefined && !records(x.ruleFile.tunes)))) return false;
  const { manifest, refdes, inputNotes: notes, downgradeSnapshot: snap, rulePool: pool, settings, powerParts } = x;
  if (!record(manifest) || !keys(manifest, ["a", "b"]) || !record(refdes) || !keys(refdes, ["a", "b"])) return false;
  for (const s of ["a", "b"]) {
    const side = manifest[s];
    if (!strings(refdes[s]) || !record(side) || !keys(side, ["files"]) || !record(side.files)) return false;
    if (!Object.values(side.files).every(f => record(f) && keys(f, ["name", "size", "sha256"]) && text(f.name, true)
      && !/[\\/:]/.test(f.name) && nonnegativeInt(f.size) && text(f.sha256) && /^[a-f0-9]{64}$/.test(f.sha256))) return false;
  }
  if (!record(notes) || !keys(notes, ["lines", "alerts", "skuAlert"]) || !strings(notes.lines)
      || !strings(notes.alerts) || !text(notes.skuAlert)) return false;
  if (!record(snap) || !keys(snap, [], ["tp", "coupon", "switches", "downgrade_version", "power", "not_listed"])) return false;
  if (snap.not_listed !== undefined && (!record(snap.not_listed) || !keys(snap.not_listed, [], ["TP", "Coupon"])
      || !Object.values(snap.not_listed).every(nonnegativeInt))) return false;
  if (snap.downgrade_version !== undefined && (snap.downgrade_version !== 1 || !record(snap.switches)
      || typeof snap.switches.tp_review !== "boolean" || typeof snap.switches.coupon_review !== "boolean"
      || !record(snap.tp) || !strings(snap.tp.refdes) || !text(snap.tp.regex))) return false;
  if (snap.coupon !== undefined && (!record(snap.coupon) || !strings(snap.coupon.excludable)
      || !strings(snap.coupon.a) || !strings(snap.coupon.b))) return false;
  // Engine 0.5.4: the Power block is optional; results saved by earlier engines have none.
  if (snap.power !== undefined && (!record(snap.power) || typeof snap.power.regex !== "string" || !strings(snap.power.part_rules)
      || (snap.power.keep !== undefined && !strings(snap.power.keep))
      || (snap.power.protected !== undefined && !(record(snap.power.protected) && Object.values(snap.power.protected).every(v => typeof v === "string"))))) return false;
  if (settings !== null && (!record(settings) || !text(settings.profile_id, true) || !text(settings.name, true)
      || !nonnegativeInt(settings.revision) || !strings(settings.disabled_rule_ids) || !record(settings.options)
      || ![1, 2].includes(settings.schema_version as number) || (settings.force_on !== undefined && !strings(settings.force_on)))) return false;
  return record(pool) && record(pool.profile) && text(pool.profile.sha256, true) && nonnegativeInt(pool.total)
    && records(pool.gaps) && records(pool.hidden_rules) && records(pool.yaml_off_rules)
    && (x.gpSuffix === null || record(x.gpSuffix)) && record(powerParts) && text(powerParts.refdes_regex) && strings(powerParts.rules);
}

function validLookup(x: unknown): x is Record<string, unknown> {
  if (!record(x) || !keys(x, ["schema", "run_id", "compare", "generated", "cross_design", "sides", "populations", "parts", "bom"])
    || x.schema !== 3 || !text(x.run_id, true) || !text(x.compare) || !text(x.generated)
    || typeof x.cross_design !== "boolean" || !jsonRecord(x.populations) || !nonnegativeInt(x.populations.U_bom)
    || !jsonRecord(x.sides) || !keys(x.sides, ["A", "B"]) || !record(x.bom) || !keys(x.bom, ["A", "B"])
    || !records(x.parts) || x.parts.length !== x.populations.U_all) return false;
  for (const s of ["A", "B"]) {
    const side = x.sides[s], raw = x.bom[s];
    if (!record(side) || !text(side.label) || !text(side.bom_file) || /[\\/:]/.test(side.bom_file)
      || !record(side.dnp) || !strings(side.dnp.props) || !strings(side.dnp.values) || !strings(side.dnp.install)
      // Engine 0.5.4: per-property value kinds, the install list of every property and the SKU column (all optional).
      || (side.dnp.by !== undefined && !(record(side.dnp.by) && Object.values(side.dnp.by).every(m => record(m) && Object.values(m).every(v => typeof v === "string"))))
      || (side.dnp.any !== undefined && !strings(side.dnp.any)) || (side.sku !== undefined && !text(side.sku))
      || !record(raw) || !keys(raw, ["header", "names", "rows"]) || !strings(raw.header) || !jsonRecord(raw.names)
      || !Object.values(raw.names).every(nonnegativeInt) || !record(raw.rows)
      || !Object.entries(raw.rows).every(([key, cells]) => /^\d+$/.test(key) && strings(cells))) return false;
    for (const p of x.parts) {
      if (!text(p.refdes, true) || !text(p.kind) || !strings(p.results) || !strings(p.row_keys) || !strings(p.dup_keys)
        || !record(p.in_netlist) || typeof p.in_netlist[s] !== "boolean" || !record(p.in_bom) || typeof p.in_bom[s] !== "boolean"
        || !record(p.company_pn) || !text(p.company_pn[s]) || !record(p.side) || !record(p.mpn)) return false;
      const d = p.side[s], mpn = p.mpn[s];
      if (!record(mpn) || !strings(mpn.weak) || !strings(mpn.strong) || !record(d) || !record(d.dsn)
        || !Object.values(d.dsn).every(v => text(v)) || !text(d.value) || !text(d.desc) || !Array.isArray(d.rows)
        || !d.rows.every(r => Array.isArray(r) && r.length === 3 && nonnegativeInt(r[0]) && text(r[1]) && nonnegativeInt(r[2]))
        || (d.reads !== undefined && !records(d.reads)) || (d.conflict_rec !== undefined && !records(d.conflict_rec))) return false;
    }
  }
  return true;
}
