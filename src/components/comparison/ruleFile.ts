import type { Confirmations } from "./rulePool.ts";

export interface RuleFileEntry {
  version: string;
  file_sha256: string;
  rules: number;
}
export interface SavedRuleFile extends RuleFileEntry {
  raw: string;
  name: string;
}
export interface RuleFileHistory {
  revision: number;
  active: string | null;
  previous: string | null;
  versions: SavedRuleFile[];
  seen: Record<string, string>;
}
export interface FileChange { id: string; name: string; severity: string; was?: string }
export interface RuleFilePreview {
  entry: RuleFileEntry;
  can_apply: boolean;
  against: string;
  why_not: string;
  added: FileChange[];
  removed: FileChange[];
  changed: FileChange[];
  renamed: FileChange[];
  builtin: { tune: number; exceptions: number; replaces: number };
  tuneEffects?: { id: string; key: string; added: string[]; removed: string[]; present: string[]; absent: string[]; last?: string[] }[];
  not_applied: { why: string }[];
  not_running: { why: string }[];
  must_confirm: string[];
  confirmations?: Confirmations;
}
export const activeRuleFile = (history?: RuleFileHistory) => history?.versions.find(v => v.file_sha256 === history.active);

export function refusal(history: RuleFileHistory | undefined, preview: RuleFilePreview) {
  if (!preview.can_apply) return preview.why_not || "無法使用這份規則檔。";
  const seen = history?.seen[preview.entry.version];
  return seen && seen !== preview.entry.file_sha256 ? "這個版號曾匯入過不同內容。請確認檔案或改用新版號。" : "";
}

// Retain the five most recently imported versions plus the active and previous selections.
export function selectRuleFile(history: RuleFileHistory | undefined, file: SavedRuleFile | null): RuleFileHistory {
  const versions = history?.versions ?? [];
  const previous = history?.active ?? null;
  const active = file?.file_sha256 ?? null;
  const seen = { ...history?.seen };
  if (file) {
    if (seen[file.version] && seen[file.version] !== active) throw new Error("這個版號已經使用過，請確認內容。");
    seen[file.version] = file.file_sha256;
  }
  const next = file && !versions.some(v => v.file_sha256 === active) ? [file, ...versions] : versions;
  return { revision: (history?.revision ?? 0) + 1, previous, active, seen,
    versions: next.filter((v, i) => i < 5 || v.file_sha256 === active || v.file_sha256 === previous) };
}

export async function readRuleFile(file: File) {
  if (file.size > 8 * 1024 ** 2) throw new Error("規則檔超過 8 MiB，請選擇其他 JSON 檔案。");
  try {
    // The hash includes the original UTF-8 BOM, line endings and whitespace.
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
  } catch {
    throw new Error("讀不到檔案，請選擇以 UTF-8 儲存的 JSON 規則檔。");
  }
}
