import { getMaterialSpecDocuments } from "./materialAttachments";
import type { MaterialSpecDocument, MaterialWorkbookRecord } from "./materialRequestUtils";

export interface MaterialDatasheetFile {
  document: MaterialSpecDocument;
  path: string;
  partNumber: string;
  recordIds: string[];
}

export interface MaterialDatasheetGroup {
  partNumber: string;
  folder: string;
  files: MaterialDatasheetFile[];
  mpns: string[];
  manufacturers: string[];
  references: string[];
}

export interface MaterialDatasheetPlan {
  groups: MaterialDatasheetGroup[];
  files: MaterialDatasheetFile[];
  recordCount: number;
  partCount: number;
  fileCount: number;
  missingPartNumberCount: number;
  missingSpecCount: number;
}

/** A filename component, shared by the folder, attachment and outer archive. */
export function datasheetFileSegment(value: string, fallback = "未命名") {
  let name = value.trim().replace(/[<>:"/\\|?*]/g, "_").replace(/\p{Cc}/gu, "_").replace(/[. ]+$/g, "");
  if (!name || /^\.+$/.test(name)) name = fallback;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = `_${name}`;
  // Leave room for suffixes and extensions on ordinary Windows file systems.
  return name.slice(0, 120);
}

function physicalPartNumber(value: string) {
  const number = value?.trim() ?? "";
  return /^(?:temp-|未提供$|未編料$|n\/?a$|null$|none$|[-—]+$)/i.test(number) ? "" : number;
}

function uniqueName(base: string, used: Set<string>, extension = "") {
  let name = `${base}${extension}`;
  let index = 2;
  while (used.has(name.toLocaleLowerCase())) name = `${base}_${String(index++).padStart(2, "0")}${extension}`;
  used.add(name.toLocaleLowerCase());
  return name;
}

function extensionOf(document: MaterialSpecDocument) {
  const name = document.name || document.path.split("/").pop() || "";
  const match = name.match(/\.([A-Za-z0-9]{1,16})$/);
  return match ? `.${match[1].toLowerCase()}` : "";
}

function appendUnique(list: string[], value: string) {
  const text = value?.trim();
  if (text && !list.includes(text)) list.push(text);
}

/** All raw BOM rows, including alternate vendors. Never pass the paged or filtered table. */
export function buildMaterialDatasheetPlan(records: readonly MaterialWorkbookRecord[]): MaterialDatasheetPlan {
  const groups = new Map<string, MaterialDatasheetGroup>();
  const folderNames = new Set(["未編料", "匯出清單.csv"]);
  const unnumberedNames = new Set<string>();
  const folderBases = new Map<MaterialDatasheetGroup, string>();
  const documentsByGroup = new Map<MaterialDatasheetGroup, Map<string, MaterialDatasheetFile>>();
  const namesByGroup = new Map<MaterialDatasheetGroup, Set<string>>();

  for (const record of records) {
    const partNumber = physicalPartNumber(record.partNumber);
    const missingKey = [record.manufacturer?.trim(), record.manufacturerPartNumber?.trim() || record.name?.trim() || record.id].join("\u0000");
    const key = partNumber ? `part:${partNumber.toLocaleUpperCase()}` : `missing:${missingKey}`;
    let group = groups.get(key);
    if (!group) {
      group = { partNumber, folder: "", files: [], mpns: [], manufacturers: [], references: [] };
      groups.set(key, group);
      folderBases.set(group, datasheetFileSegment(partNumber || record.manufacturerPartNumber || record.name || record.id));
      documentsByGroup.set(group, new Map());
      namesByGroup.set(group, new Set());
    }
    appendUnique(group.mpns, record.manufacturerPartNumber);
    appendUnique(group.manufacturers, record.manufacturer);
    appendUnique(group.references, record.refDes);
    for (const document of getMaterialSpecDocuments(record)) {
      const existing = documentsByGroup.get(group)!.get(document.path);
      if (existing) {
        if (!existing.recordIds.includes(record.id)) existing.recordIds.push(record.id);
        continue;
      }
      const base = datasheetFileSegment(group.partNumber || record.manufacturerPartNumber || record.name || record.id);
      const name = uniqueName(base, namesByGroup.get(group)!, extensionOf(document));
      const file = { document: { ...document }, path: name, partNumber: group.partNumber, recordIds: [record.id] };
      documentsByGroup.get(group)!.set(document.path, file);
      group.files.push(file);
    }
  }
  const allGroups = [...groups.values()];
  // Merge repeated Pega rows before deciding whether that material has a Datasheet.
  const result = allGroups.filter(group => group.files.length > 0);
  for (const group of result) {
    group.folder = group.partNumber
      ? uniqueName(folderBases.get(group)!, folderNames)
      : `未編料/${uniqueName(folderBases.get(group)!, unnumberedNames)}`;
    for (const file of group.files) file.path = `${group.folder}/${file.path}`;
  }
  const files = result.flatMap(group => group.files);
  return {
    groups: result, files, recordCount: new Set(files.flatMap(file => file.recordIds)).size, fileCount: files.length,
    partCount: result.filter(group => group.partNumber).length,
    missingPartNumberCount: result.filter(group => !group.partNumber).length,
    missingSpecCount: allGroups.length - result.length,
  };
}

export interface DatasheetExportFailure { path: string; message: string }

function csvCell(value: string) {
  const safe = /^[=+@-]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildDatasheetManifest(plan: MaterialDatasheetPlan, failures: readonly DatasheetExportFailure[] = []) {
  const failed = new Map(failures.map(item => [item.path, item.message]));
  const rows = [["Pega 實體料號", "料號狀態", "資料夾", "匯出檔案", "原始檔名", "廠商料號 MPN", "廠商", "Ref Des", "匯出結果", "說明"]];
  for (const group of plan.groups) {
    const common = [group.partNumber, group.partNumber ? "已編料" : "未編實體料號", group.folder];
    const details = [group.mpns.join(" / "), group.manufacturers.join(" / "), group.references.join(" / ")];
    for (const file of group.files) rows.push([
      ...common, file.path, file.document.name, ...details,
      failed.has(file.path) ? "讀取失敗" : "已匯出",
      failed.get(file.path) || (group.partNumber ? "" : "尚無 Pega 實體料號，暫依 MPN 命名"),
    ]);
  }
  return `\uFEFF${rows.map(row => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
