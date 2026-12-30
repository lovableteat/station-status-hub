import type { InputFile, InputRole, RevisionInventory } from "./types.ts";
import type { EngineRuntime } from "./runtime.ts";
import { ENGINE_LIMITS, LIMIT_MESSAGE, MiB, fileSizeError, formatBytes, inputPrefix, readEngineFile } from "./inputBytes.ts";
export { formatBytes };

export const NETLIST_ROLES: InputRole[] = ["pstxnet", "pstxprt", "pstchip"];
export const INPUT_ROLES: InputRole[] = [...NETLIST_ROLES, "bom", "dsn", "pdf", "i2c_declared"];
export function revisionBasis(inventory: RevisionInventory, selected: RolePaths = {}): "netlist" | "dsn" | "none" {
  if (NETLIST_ROLES.every(role => chosenFile(inventory, role, selected))) return "netlist";
  if (!NETLIST_ROLES.some(role => inventory.roles[role].length) && chosenFile(inventory, "dsn", selected)) return "dsn";
  return "none";
}

export function requiredRoles(inventory: RevisionInventory, selected: RolePaths = {}): InputRole[] {
  return revisionBasis(inventory, selected) === "dsn" ? ["dsn"] : NETLIST_ROLES;
}
export const INPUT_ROLE_DETAILS: Record<InputRole, { label: string; hint: string }> = {
  pstxnet: { label: "Netlist 連線資料", hint: "pstxnet.dat" },
  pstxprt: { label: "Netlist 零件資料", hint: "pstxprt.dat" },
  pstchip: { label: "Netlist 接腳資料", hint: "pstchip.dat" },
  bom: { label: "零件用料表 BOM", hint: "Excel／CSV／HTML" },
  pdf: { label: "電路圖 PDF", hint: "電路圖 .pdf" },
  dsn: { label: "電路設計原檔 DSN", hint: "OrCAD .dsn" },
  i2c_declared: { label: "I²C 圖對照 CSV", hint: "i2c_map_declared*.csv" },
};
/** What the row picker of each slot offers in the file dialog. */
export const INPUT_ROLE_ACCEPT: Record<InputRole, string> = { pstxnet: ".dat", pstxprt: ".dat", pstchip: ".dat", bom: ".xls,.xlsx,.csv,.htm,.html,.bom,.txt", pdf: ".pdf", dsn: ".dsn", i2c_declared: ".csv" };
const ROLE_NEEDS: Record<InputRole, string> = {
  pstxnet: "檔名含 pstxnet 的 .dat 檔", pstxprt: "檔名含 pstxprt 的 .dat 檔", pstchip: "檔名含 pstchip 的 .dat 檔",
  bom: "BOM 用料表（.xlsx、.xls、.csv、.htm、.html、.bom、.txt）", pdf: "原始電路圖 PDF（檔名不以 AutoCheck 開頭）", dsn: "OrCAD .dsn 檔", i2c_declared: "檔名以 i2c_map_declared 開頭的 CSV",
};
/** One version's picked files plus the file chosen for each slot. */
type RolePaths = Partial<Record<InputRole, string>>;
export interface Classification { selected: RolePaths; reasons: RolePaths & { pdf_ask?: string }; bomParents: string[] }
export interface RevisionSelection {
  files: File[];
  selected: RolePaths;
  retained?: RolePaths;
  manual?: Partial<Record<InputRole, boolean>>;
  classification?: Classification;
  classifying?: boolean;
  classificationError?: string;
}
// Validation messages surface next to the run button, so name each role the way
// the input panel labels it (ComparisonInputs). Required netlists keep their
// filename because that is what people search their export folder for.
const roleName = (role: InputRole) => `${INPUT_ROLE_DETAILS[role].label}（${INPUT_ROLE_DETAILS[role].hint}）`;

export function filePath(file: File): string { return (file.webkitRelativePath || file.name).normalize("NFC"); }

export function isSafeRelativePath(path: unknown): path is string {
  return typeof path === "string" && path.length > 0 && path.length <= 1024
    && !/[\\:]/.test(path) && !Array.from(path).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
    && path.split("/").every(part => part !== "" && part !== "." && part !== ".." && part.trim() === part);
}

export function inspectRevision(files: File[]): RevisionInventory {
  const roles: Record<InputRole, File[]> = { pstxnet: [], pstxprt: [], pstchip: [], bom: [], dsn: [], pdf: [], i2c_declared: [] };
  let ignored = 0;
  for (const file of files) {
    const name = file.name.toLowerCase();
    let recognized = false;
    for (const role of NETLIST_ROLES) {
      if (name.includes(role) && name.endsWith(".dat")) { roles[role].push(file); recognized = true; }
    }
    if (name.startsWith("i2c_map_declared") && name.endsWith(".csv")) {
      roles.i2c_declared.push(file); recognized = true;
    } else if (/\.(xls|xlsx|htm|html|csv|bom|txt)$/.test(name)) {
      roles.bom.push(file); recognized = true;
    }
    if (name.endsWith(".dsn")) { roles.dsn.push(file); recognized = true; }
    if (name.endsWith(".pdf") && !name.startsWith("autocheck")) { roles.pdf.push(file); recognized = true; }
    if (!recognized) ignored++;
  }
  // files_in sorts path components before taking the first declared CSV.
  roles.i2c_declared.sort((a, b) => {
    const left = filePath(a).toLowerCase().split("/"), right = filePath(b).toLowerCase().split("/");
    for (let i = 0; i < Math.min(left.length, right.length); i++) {
      if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
    }
    return left.length - right.length;
  });
  return { files: [...files], roles, ignored, totalBytes: files.reduce((total, file) => total + file.size, 0) };
}

export function chosenFile(inventory: RevisionInventory, role: InputRole, selected: Partial<Record<InputRole, string>>): File | undefined {
  const candidates = inventory.roles[role];
  if (selected[role] !== undefined) return candidates.find(file => filePath(file) === selected[role]);
  return role === "i2c_declared" || candidates.length === 1 ? candidates[0] : undefined;
}

export function validateRevision(inventory: RevisionInventory, selected: Partial<Record<InputRole, string>> = {}, required?: InputRole[], awaitingClassification = false): string[] {
  const fresh = inspectRevision(inventory.files);
  required ??= requiredRoles(fresh, selected);
  const errors: string[] = [];
  // Only files that can fill a slot are checked. Everything else in a picked folder
  // (board files, datasheets, archives) is never read or sent, so it must not block the run.
  const paths = new Set<string>();
  for (const file of new Set(INPUT_ROLES.flatMap(role => fresh.roles[role]))) {
    const path = filePath(file);
    if (!isSafeRelativePath(path)) errors.push(`不安全的檔案路徑：${path}`);
    if (paths.has(path.toLowerCase())) errors.push(`重複的檔案路徑：${path}`);
    paths.add(path.toLowerCase());
  }
  const chosen = new Set<string>();
  let chosenBytes = 0;
  for (const role of INPUT_ROLES) {
    const candidates = fresh.roles[role];
    const selection = selected[role];
    if (selection !== undefined && typeof selection !== "string") { errors.push(`${roleName(role)}：檔案選擇無效`); continue; }
    if (selection === "" && !required.includes(role)) continue;
    if (selection && !candidates.some(file => filePath(file) === selection)) errors.push(`${roleName(role)}：選的檔案不存在`);
    if (!candidates.length && required.includes(role)) errors.push(`缺少 ${roleName(role)}`);
    if (!awaitingClassification && required.includes(role) && candidates.length > 1 && !selection) errors.push(`${roleName(role)} 有好幾份，從下拉選單挑一份`);
    if (selection === "" && required.includes(role)) errors.push(`${roleName(role)} 一定要選一份`);
    const file = chosenFile(fresh, role, selected);
    if (file && chosen.has(filePath(file))) errors.push(`不同輸入角色使用重複的檔案路徑：${filePath(file)}`);
    if (!file) continue;
    chosen.add(filePath(file));
    if (required.includes(role) && file.size === 0) {
      const kind = NETLIST_ROLES.includes(role) ? "Netlist" : role === "dsn" ? "DSN" : INPUT_ROLE_DETAILS[role].label;
      errors.push(`${filePath(file)} 是空檔，請重新匯出此份 ${kind}。`);
    }
    const sizeError = fileSizeError(file.size, filePath(file));
    if (sizeError) errors.push(sizeError);
    else chosenBytes += file.size;
  }
  if (chosenBytes > ENGINE_LIMITS.total) errors.push("每個版本實際使用的檔案合計不可超過 16 GiB");
  return errors;
}

/** How many of the required slots already have a file. */
export function revisionProgress(value: RevisionSelection, required?: InputRole[]): { ready: number; total: number } {
  const inventory = inspectRevision(value.files);
  const choices = revisionChoices(value);
  required ??= requiredRoles(inventory, choices);
  return { ready: required.filter(role => chosenFile(inventory, role, choices)).length, total: required.length };
}

/** Why a file cannot go into a slot, or "" when it fits. */
export function roleMismatch(role: InputRole, file: File): string {
  return inspectRevision([file]).roles[role].length ? "" : `「${file.name}」不能放在${INPUT_ROLE_DETAILS[role].label}，這一格要放${ROLE_NEEDS[role]}`;
}

/**
 * Adds loose files to a version without dropping what is already there, so
 * netlists, BOM and schematic kept in different folders can be picked one by one.
 * A slot that receives exactly one new file switches to it and lets go of the
 * file it used before; several new files for one slot are kept for the user to choose.
 */
export function addRevisionFiles(current: RevisionSelection, added: File[], slot?: InputRole): RevisionSelection {
  const key = (file: File) => filePath(file).toLowerCase();
  const incoming = [...new Map(added.map(file => [key(file), file])).values()];
  const incomingRoles = inspectRevision(incoming).roles;
  const before = inspectRevision(current.files);
  const replaced = new Set(incoming.map(key));
  const previousChoices = revisionChoices(current);
  const selected = { ...current.selected };
  const retained: RolePaths = { ...current.retained };
  for (const role of INPUT_ROLES) {
    if (incomingRoles[role].length) delete retained[role];
    else if (slot || current.classification) {
      const chosen = chosenFile(before, role, previousChoices);
      if (chosen && (NETLIST_ROLES.includes(role) || current.classification)) retained[role] = filePath(chosen);
    }
  }
  for (const role of INPUT_ROLES) {
    if (current.manual?.[role] && slot !== role) continue;
    if (incomingRoles[role].length > 1) delete selected[role];
    if (incomingRoles[role].length !== 1) continue;
    const previous = chosenFile(before, role, previousChoices);
    if (previous && (slot === role || (!current.classification && role !== "i2c_declared"))) replaced.add(key(previous));
    if (role === "i2c_declared" && !slot) delete selected[role];
    else selected[role] = filePath(incomingRoles[role][0]);
  }
  return { files: [...current.files.filter(file => !replaced.has(key(file))), ...incoming], selected, retained, manual: slot ? { ...current.manual, [slot]: true } : current.manual };
}

/** Takes one file out of a version and forgets any slot that pointed at it. */
export function removeRevisionFile(current: RevisionSelection, path: string): RevisionSelection {
  const selected = { ...current.selected }, manual = { ...current.manual }, retained = { ...current.retained };
  for (const role of INPUT_ROLES) if (retained[role] === path) delete retained[role];
  for (const role of INPUT_ROLES) if (selected[role] === path) {
    delete selected[role];
    delete manual[role];
  }
  return { files: current.files.filter(file => filePath(file) !== path), selected, manual, retained };
}

/** Compare the sources used by this run by name, size and modification time. */
export function sameRevisionSources(a: RevisionSelection, b: RevisionSelection): boolean {
  const sources = [a, b].map(value => ({ inventory: inspectRevision(value.files), choices: revisionChoices(value) }));
  const roles: InputRole[] = sources.some(({ inventory, choices }) => revisionBasis(inventory, choices) === "dsn") ? ["dsn"] : NETLIST_ROLES;
  const [left, right] = sources.map(({ inventory, choices }) => {
    return roles.map(role => chosenFile(inventory, role, choices));
  });
  return left.every((file, index) => { const other = right[index]; return Boolean(file && other && file.name === other.name && file.size === other.size && file.lastModified === other.lastModified); });
}

export function selectedRevisionFiles(inventory: RevisionInventory, selected: Partial<Record<InputRole, string>> = {}, required?: InputRole[]): File[] {
  const fresh = inspectRevision(inventory.files);
  const errors = validateRevision(fresh, selected, required);
  if (errors.length) throw new Error(errors.join("\n"));
  return INPUT_ROLES.map(role => chosenFile(fresh, role, selected)).filter((file): file is File => Boolean(file));
}

export async function readRevision(inventory: RevisionInventory, selected: Partial<Record<InputRole, string>> = {}, required?: InputRole[]): Promise<InputFile[]> {
  const result: InputFile[] = [];
  for (const file of selectedRevisionFiles(inventory, selected, required)) {
    result.push(await readEngineFile(file, filePath(file)));
  }
  return result;
}

/** Check the selected schematic before handing its bytes to either processing location. */
export async function checkSchematicPdf(files: InputFile[], side: string): Promise<void> {
  const pdf = files.find(file => /\.pdf$/i.test(file.path));
  if (pdf && new TextDecoder().decode(await inputPrefix(pdf.bytes, 5)) !== "%PDF-") {
    throw new Error(`${side}：${pdf.path} 的檔頭不是有效的 PDF。請從 OrCAD 重新匯出 PDF，或改選另一份電路圖。`);
  }
}

export function revisionChoices(value: RevisionSelection): RolePaths {
  if (!value.classification) return { ...value.retained, ...value.selected };
  const choices = { ...value.selected };
  for (const role of INPUT_ROLES) {
    if (!value.manual?.[role]) choices[role] = value.retained?.[role] ?? value.classification.selected[role] ?? "";
  }
  return choices;
}

export function selectRevisionRole(value: RevisionSelection, role: InputRole, path: string): RevisionSelection {
  return { ...value, selected: { ...value.selected, [role]: path }, manual: { ...value.manual, [role]: true } };
}

export function roleReason(value: RevisionSelection, role: InputRole, inventory = inspectRevision(value.files)): string {
  if (value.manual?.[role]) return value.selected[role] ? "已手動指定這份檔案。" : "已手動選擇不使用這份檔案。";
  if (value.retained?.[role] && value.classification && value.retained[role] !== value.classification.selected[role]) return `沿用原已選來源 ${value.retained[role]}`;
  if (role === "i2c_declared" && inventory.roles[role].length > 1) return `共有 ${inventory.roles[role].length} 份圖對照 CSV，依路徑排序取第一份。`;
  return value.classification?.reasons[role] ?? "";
}

export function revisionHints(value: RevisionSelection, inventory = inspectRevision(value.files)) {
  const choices = revisionChoices(value);
  const selected = (role: InputRole) => chosenFile(inventory, role, choices);
  const dirs = NETLIST_ROLES.map(role => selected(role)).filter((f): f is File => Boolean(f)).map(f => filePath(f).split("/").slice(0, -1).join("/"));
  let mixed = "";
  if (new Set(dirs.filter(Boolean)).size > 1) mixed = "目前選取的 netlist 來自不同資料夾。請確認這三份檔案屬於同一版，再開始比對。";
  // Files added one by one carry no folder path: nothing is known to differ, so no warning is shown for that normal way of picking.
  const parent = !mixed && dirs.length === 3 ? dirs[0].split("/").slice(0, -1).join("/") : "";
  const why = value.classification?.reasons.pstxnet ?? "";
  const pick = why.includes("請確認") ? "這個資料夾底下有不只一組 netlist，目前取零件數最多的那組：" + why + "。要比另一組就把路徑填到那一版的資料夾。" : "";
  let bom = "";
  if (value.files.length && !selected("bom")) {
    if (value.manual?.bom && choices.bom === "") bom = selected("dsn")
      ? "這一版已選擇不使用 BOM。上件改用 DSN 的零件屬性判斷（Optional、POP? 等通用欄位與 SKU 欄），BOM 相關檢查會略過。"
      : "這一版已選擇不使用 BOM。所有零件都會視為有上件，BOM 相關檢查會略過。";
    else if (parent && value.classification?.bomParents.includes(parent)) bom = `這個資料夾沒有 BOM。上一層 ${parent} 有完整的 netlist + BOM，是不是要填上一層？ 沒有 BOM 時 DNP 判斷會失效，所有零件都被當成有上件。`;
    else if (selected("dsn")) bom = "沒有找到 BOM：上件改用 DSN 的零件屬性判斷（Optional、POP? 等通用欄位與 SKU 欄），BOM 相關檢查會略過。";
    else bom = "沒有找到 BOM：DNP 判斷會失效 (所有零件都被當成有上件)，BOM 相關檢查會略過。";
  }
  const dsn = revisionBasis(inventory, choices) === "dsn"
    ? "這一版沒有 Netlist：只比 DSN 裡的零件與屬性，線路連接、Power Tree、I²C、控制訊號不會檢查。補上三份 Netlist 就會完整檢查。" : "";
  const ambiguous = value.classification?.reasons.pdf_ask;
  const pdf = ambiguous && !value.manual?.pdf && choices.pdf
    ? `有 ${ambiguous.split("\n").length} 份 PDF 都可能是線路圖，目前使用「${choices.pdf}」。請在「線路圖 PDF」那一列確認或換檔，以免標錯圖。` : "";
  return { bom, pick, mixed, dsn, pdf };
}

/** A known mix of complete netlist directories needs consent for the exact paths about to run. */
export function mixedCompletePaths(files: File[], selected: RolePaths): string[] {
  const inventory = inspectRevision(files);
  const dir = (path: string) => path.slice(0, path.lastIndexOf("/") + 1).toLowerCase();
  const paths = NETLIST_ROLES.map(role => chosenFile(inventory, role, selected)).filter((file): file is File => Boolean(file)).map(filePath);
  const folders = new Set(paths.map(dir).filter(Boolean));
  const complete = [...folders].filter(folder => NETLIST_ROLES.every(role => inventory.roles[role].some(file => dir(filePath(file)) === folder)));
  return paths.length === 3 && complete.length > 1 ? paths : [];
}

/** Match loader._PDF_SKIP. A single remaining PDF needs only its name. */
export function classificationPdfPaths(paths: string[]) {
  const pdfs = paths.filter(path => /\.pdf$/i.test(path) && !/^autocheck/i.test(path.split("/").at(-1)!));
  const preferred = pdfs.filter(path => !/assy|assembly|fab|artwork|drawing|dwg|stackup|gerber|datasheet/i.test(path.split("/").at(-1)!));
  const eligible = preferred.length ? preferred : pdfs;
  return new Set(eligible.length > 1 ? eligible : []);
}

export function classificationReadsContent(path: string, pdfPaths?: ReadonlySet<string>): boolean {
  const name = path.split("/").at(-1)!.toLowerCase();
  if (name.endsWith(".pdf")) return Boolean(pdfPaths?.has(path));
  if (name.endsWith(".dat")) return name.includes("pstxprt");
  return /\.(xls|xlsx|htm|html|csv|bom|txt)$/.test(name)
    && !/^(?:autocheck|rail_map|rail_domain|cap_table|i2c_map)[_.]|^i2c_map_declared/.test(name)
    && !/(?:^|\/)sch[^/]*\/page\d+\.csv$/i.test(path);
}

export async function readClassificationFiles(files: File[]) {
  const { roles } = inspectRevision(files);
  // PDF disambiguation needs the placement pages of a complete netlist.
  // DSN, declared CSV and other netlist files only need paths.
  const directory = (file: File) => filePath(file).split("/").slice(0, -1).join("/").toLowerCase();
  const nets = new Set(roles.pstxnet.map(directory));
  const chips = new Set(roles.pstchip.map(directory));
  const bom = roles.bom.filter(file => classificationReadsContent(filePath(file)));
  const contents = new Set([...bom, ...roles.pstxprt.filter(file => nets.has(directory(file)) && chips.has(directory(file)))]);
  const pdfPaths = classificationPdfPaths(roles.pdf.map(filePath));
  const pdfs = roles.pdf.filter(file => pdfPaths.has(filePath(file)));
  const candidates = new Set([...roles.pstxnet, ...roles.pstxprt, ...roles.pstchip, ...bom, ...roles.dsn, ...roles.pdf, ...roles.i2c_declared]);
  const paths = new Set<string>();
  let total = 0;
  for (const file of candidates) {
    const path = filePath(file);
    if (!isSafeRelativePath(path) || paths.has(path.toLowerCase())) throw new Error(`檔案路徑無效或重複：${path}`);
    paths.add(path.toLowerCase());
    const error = fileSizeError(file.size, path);
    if (error) throw new Error(error);
    // Path-only candidates cost no upload bytes. Recheck actual choices before running.
    if (contents.has(file)) total += file.size;
    if (total > ENGINE_LIMITS.total || candidates.size > ENGINE_LIMITS.count) throw new Error(LIMIT_MESSAGE);
  }

  // An oversized set of optional PDFs must not block the selected board. In that
  // case keep the path-based preselection and ask the user to check the choice.
  if (contents.size > bom.length && total + pdfs.reduce((sum, file) => sum + file.size, 0) <= ENGINE_LIMITS.total) {
    for (const file of pdfs) contents.add(file);
  }
  const result = [];
  for (const file of candidates) {
    const path = filePath(file);
    const bytes = contents.has(file) ? (await readEngineFile(file, path)).bytes : new ArrayBuffer(0);
    result.push({ path, size: file.size, bytes });
  }
  return result;
}

export async function classifyRevision(runtime: EngineRuntime, files: File[]): Promise<Classification> {
  const generation = runtime.generation;
  const candidates = await readClassificationFiles(files);
  if (runtime.generation !== generation) throw new Error("已取消選檔。");
  const report = await runtime.request<Classification>("classify", { files: candidates });
  if (runtime.generation !== generation) throw new Error("已取消選檔。");
  const { roles } = inspectRevision(files);
  if (!report?.selected || !report.reasons || !Array.isArray(report.bomParents)
    || Object.values(report.reasons).some(reason => typeof reason !== "string")
    || INPUT_ROLES.some(role => report.selected[role] !== undefined && !roles[role].some(file => filePath(file) === report.selected[role]))) {
    throw new Error("引擎傳回的選檔資料與這一版的候選檔不符。");
  }
  const pdfPaths = classificationPdfPaths(roles.pdf.map(filePath));
  if (report.selected.pstxprt && pdfPaths.size && candidates.some(f => pdfPaths.has(f.path) && f.size && f.bytes instanceof ArrayBuffer && !f.bytes.byteLength)) {
    return { ...report, reasons: { ...report.reasons, pdf: "候選檔合計超過 16 GiB，僅依檔名與資料夾選擇。", pdf_ask: [...pdfPaths].join("\n") } };
  }
  return report;
}

export function fileModifiedMinute(file: File): string {
  const d = new Date(file.lastModified);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fileMetadata(file: File): string {
  return `${fileModifiedMinute(file)} · ${file.size >= MiB ? formatBytes(file.size) : (file.size / 1024).toFixed(1) + " KB"}`;
}

export function singleBoardFolder(files: File[]) {
  const folder = files.find(file => file.webkitRelativePath?.includes("/"));
  return folder ? filePath(folder).split("/")[0] : "BOARD";
}

export function comparisonNames(mode: "compare" | "single", labelA: string, labelB: string, board: string, project: string, files: File[] = []) {
  const single = mode === "single";
  const a = single ? board.trim() || singleBoardFolder(files) : labelA.trim() || "A";
  const b = single ? a : labelB.trim() || "B";
  const suggested = single ? b : `${a} → ${b}`;
  const name = project.trim() || suggested;
  let error = "";
  const entered = single ? [board] : [labelA, labelB];
  if ([...entered, a, b].some(label => label.trim().length > 80 || /[<>:"/\\|?*[\]]/.test(label) || Array.from(label).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))) error = "版本名稱最多 80 字，請移除 Windows 檔名禁用字元、方括號或控制字元。";
  else if (entered.some(label => /[^ ]/.test(label) && /\s$/.test(label)) || [a, b].some(label => /[.\s]$/.test(label))) error = "版本名稱結尾不能有空白或句點，請修改後再執行。";
  else if (!single && a.toUpperCase() === b.toUpperCase()) error = "A、B 版本名稱必須不同，網站會用版本名稱分辨儲存的比對結果，英文大小寫視為相同。";
  else if (name !== suggested && name.length > 120) error = "自訂比對名稱最多可填 120 字。";
  return { a, b, name, suggested, error };
}
