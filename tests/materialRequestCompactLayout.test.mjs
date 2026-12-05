import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { MATERIAL_CE_FIELDS } from "../src/components/material-requests/materialUploadContract.mjs";

const source = (await readFile(new URL("../src/components/material-requests/MaterialRequestPage.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const filterSource = (await readFile(new URL("../src/components/material-requests/materialExcelFilter.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const presentationSource = await readFile(new URL("../src/components/material-requests/materialRequestPresentation.ts", import.meta.url), "utf8");
const storageSource = (await readFile(new URL("../src/components/material-requests/materialBomStorage.ts", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const versionCenter = (await readFile(new URL("../src/components/material-requests/BomVersionCenter.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const uploadDialog = (await readFile(new URL("../src/components/material-requests/BomUploadDialog.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const settingsDialog = await readFile(new URL("../src/components/material-requests/MaterialTableSettingsDialog.tsx", import.meta.url), "utf8");
const styles = (await readFile(new URL("../src/index.css", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const pageTrackerStyles = (await readFile(new URL("../src/components/material-requests/bomPageTracker.css", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const pageTrackerDialog = (await readFile(new URL("../src/components/material-requests/BomPageTrackerDialog.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const transpiled = ts.transpileModule(presentationSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText.replace('"./materialTrackingStatus.ts"', JSON.stringify(new URL("../src/components/material-requests/materialTrackingStatus.ts", import.meta.url).href));
const presentation = await import(`data:text/javascript;base64,${Buffer.from(transpiled).toString("base64")}`);

const slice = (from, to) => {
  const start = source.indexOf(from);
  assert.ok(start >= 0, `missing marker ${from}`);
  const end = source.indexOf(to, start + from.length);
  assert.ok(end > start, `missing marker ${to}`);
  return source.slice(start, end);
};
const rowBlock = slice("const MaterialGroupRow = memo(", "function CompactAlternativeRows(");
const alternativeBlock = slice("function CompactAlternativeRows(", "function MaterialExportDialog(");
const desktopHeader = slice('data-material-zone="overview"', 'data-testid="material-table-card"');
const toolbar = slice('data-testid="material-table-toolbar"', 'data-testid="material-mobile-cards"');
const filterRow = slice("</ResizableHeader>", "</thead>");
const COLUMN_KEYS = [
  "item", "name", "qty", "refDes", "mpn", "manufacturer", "sourcingStatus", "virtual", "physical",
  "partName", "partSpec", "schematicPart", "footprint", "phaseOut", "partUsage", "actions", "note",
];
// Classifies a stylesheet's declarations by where their colour comes from. `themed` are painted with hsl(var(--token));
// `fixed` carry any other colour: a hex or colour-function literal in any property, anything but lengths, line styles
// and neutral keywords in a paint property, or a colour variable that is set to something other than another variable.
const PAINT_PROPERTY = /^(?:(?:[\w-]+-)?color|background|border(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?|outline|(?:box|text)-shadow|fill|stroke)$/;
function auditStylesheetColours(css) {
  const colourVariables = new Set([...css.matchAll(/hsl\(var\((--[\w-]+)\)/g)].map(([, name]) => name));
  const declarations = [...css.matchAll(/([\w-]+):\s*([^;{}]+)[;}]/g)].map(([, property, value]) => [property, value.trim()]);
  const isFixed = ([property, value]) => {
    const rest = value.replace(/hsl\(var\(--[\w-]+\)(?:\s*\/\s*[\d.]+%?)?\)/g, "");
    if (/#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i.test(rest)) return true;
    if (colourVariables.has(property)) return !/^var\(--[\w-]+\)$/.test(value);
    return PAINT_PROPERTY.test(property) && !/^(?:-?[\d.]+(?:px|rem|em|%)?|solid|dashed|dotted|double|none|inset|transparent|currentColor|inherit|!important|color-mix\(in [a-z-]+|[\s,)])*$/i.test(rest);
  };
  return { themed: declarations.filter(([, value]) => /hsl\(var\(--/.test(value)), fixed: declarations.filter(isFixed) };
}

test("the table mirrors the CE workbook and keeps the website-only Note column last", () => {
  assert.ok(!presentation.MATERIAL_TABLE_COLUMNS.some((column) => ["marked", "status", "tracking"].includes(column.key)));
  assert.equal(presentation.MATERIAL_TABLE_COLUMNS.at(-2).label, "狀態追蹤 / 編輯");
  assert.equal(presentation.MATERIAL_TABLE_COLUMNS.at(-1).label, "Note");
  assert.equal(presentation.MATERIAL_TABLE_COLUMNS.at(-1).ceHeader, "");
  assert.deepEqual(presentation.MATERIAL_TABLE_COLUMNS.map((column) => column.key), COLUMN_KEYS);
  const workbookHeaders = MATERIAL_CE_FIELDS.map((field) => field.header).filter((header) => header !== "Level");
  assert.deepEqual(presentation.MATERIAL_TABLE_COLUMNS.filter((column) => column.ceHeader).map((column) => column.ceHeader), workbookHeaders);
  presentation.MATERIAL_TABLE_COLUMNS.filter((column) => column.ceHeader).forEach((column) => assert.equal(column.label, column.ceHeader));
  assert.deepEqual(
    presentation.MATERIAL_TABLE_COLUMNS.filter((column) => column.locked).map((column) => column.key),
    ["name", "actions", "note"],
  );
});

test("hidden column preferences drop unknown, locked, and duplicate keys", () => {
  assert.deepEqual(presentation.normalizeHiddenMaterialColumns(["refDes", "name", "nope", "refDes", 7, "virtual", "symbol"]), ["refDes", "virtual"]);
  assert.deepEqual(presentation.normalizeHiddenMaterialColumns("refDes"), []);
  assert.deepEqual(presentation.normalizeHiddenMaterialColumns(null), []);
});

test("the table width only counts visible columns", () => {
  const widths = COLUMN_KEYS.map((_, index) => 100 + index);
  const total = widths.reduce((sum, width) => sum + width, 0);
  assert.equal(presentation.getMaterialTableWidth(widths, []), total);
  assert.equal(presentation.getMaterialTableWidth(widths, ["refDes", "virtual"]), total - widths[3] - widths[7]);
  assert.equal(presentation.getMaterialTableWidth(widths, ["unknown"]), total);
});

test("every main-row and alternative-row cell follows the column list and its visibility flag", () => {
  for (const key of COLUMN_KEYS) {
    assert.match(rowBlock, new RegExp(`\\{columns\\.${key} && \\($`, "m"), `cell ${key} must be toggleable`);
    assert.match(rowBlock, new RegExp(`data-material-cell="${key}"`));
    assert.match(alternativeBlock, new RegExp(`\\{columns\\.${key} && `), `alternative cell ${key} must be toggleable`);
  }
  assert.equal((rowBlock.match(/<td\b/g) ?? []).length, 18);
  assert.equal((alternativeBlock.match(/<td\b/g) ?? []).length, 18);
  assert.match(rowBlock, /aria-label=\{`個人標記/);
  assert.match(rowBlock, /data-material-cell="actions"[\s\S]*?data-material-cell="tracking"[\s\S]*?<TrackingHistoryCell/, "tracking lives inside the sticky update cell");
  assert.match(source, /data-testid="material-column-visibility"/);
  assert.match(source, /HIDDEN_COLUMNS_KEY = "station-status-hub:material-hidden-columns:v1"/);
  assert.match(source, /colSpan=\{visibleColumnCount\}/);
});

test("the second header row shows the workbook meaning, or the filter where one exists", () => {
  assert.match(filterRow, /MATERIAL_TABLE_COLUMN_MEANING\[column\.key\]/);
  assert.match(filterRow, /MATERIAL_COLUMN_FILTER_KEYS\[column\.key\]/);
  const filterKeys = slice("const MATERIAL_COLUMN_FILTER_KEYS", "};");
  for (const [key, filterKey] of [["name", "material"], ["qty", "qty"], ["refDes", "refDes"], ["mpn", "mpn"], ["manufacturer", "manufacturer"], ["sourcingStatus", "sourcingStatus"], ["virtual", "virtualAlternative"], ["physical", "internal"], ["partName", "partName"], ["partSpec", "partSpec"], ["schematicPart", "schematicPart"], ["footprint", "footprint"], ["phaseOut", "phaseOut"], ["partUsage", "partUsage"], ["actions", "trackingStatus"]]) {
    assert.match(filterKeys, new RegExp(`${key}: "${filterKey}"`));
  }
  assert.match(source, /MATERIAL_CE_HELP_BY_HEADER\.get\(column\.ceHeader\)\?\.meaning/);
});

test("main rows are memoised and keep every cell to one or two short lines", () => {
  assert.match(source, /const MaterialGroupRow = memo\(function MaterialGroupRow\(/);
  assert.match(source, /const rowActions = useMemo<MaterialRowActions>/);
  assert.match(source, /const MATERIAL_CELL_CLASS = "border-r border-white\/20 px-2 py-1\.5 align-middle"/);
  assert.doesNotMatch(rowBlock, /py-3|line-clamp|<br \/>|主料 Remark:|個 MPN/);
  const identityBlock = slice("function MaterialIdentityHover(", "function MaterialFieldLabel(");
  assert.match(identityBlock, /data-testid="material-primary-name"\s+className="block min-w-0 flex-1 whitespace-normal break-words/, "the Name column shows the whole name");
  assert.doesNotMatch(identityBlock, /line-clamp-2 text-\[15px\]/);
  assert.match(rowBlock, /<MaterialSourceText value=\{statusRecord\.manufacturer\} label="Manufacturer" \/>/);
  assert.match(rowBlock, /<MaterialSourceText value=\{partSpec\} label="Part Spec" \/>/);
  assert.match(rowBlock, /<PartUsageStatus record=\{statusRecord\} \/>/);
});

test("expanded alternative rows keep their own copyable virtual number without inline editors", () => {
  assert.doesNotMatch(alternativeBlock, /onToggleMarked|<Star\b/);
  assert.match(alternativeBlock, /<VirtualAlternativeValue value=\{record\.virtualAlternative/);
  assert.doesNotMatch(alternativeBlock, /InlineVirtualAlternativeEditor|onSaveVirtual/);
  assert.match(alternativeBlock, /<TrackingHistoryCell record=\{record\} onOpen=\{onOpenTracking\} onEdit=\{onOpenDetails\} embedded \/>/);
  assert.doesNotMatch(alternativeBlock, /primaryTrackingRecordId|onClick=\{\(\) => onEdit\(record\)\}|onClick=\{\(\) => onView\(record\)\}/);
  assert.match(rowBlock, /aria-expanded=\{hasAlternatives \? expanded : undefined\}/);
  assert.match(source, /adjacentIndex = MATERIAL_TABLE_COLUMNS\.findIndex\(/);
  assert.match(source, /const REF_COLLATOR = new Intl\.Collator\(undefined, \{ numeric: true \}\)/);
  assert.match(source, /const markedFilterSet = showMarkedOnly \? markedGroupKeySet : null/);
});

test("virtual numbers have no inline write or empty-value confirmation flow", () => {
  assert.doesNotMatch(source, /InlineVirtualAlternativeEditor|saveVirtualAlternative|saveVirtual:|虛擬料號尚未填入資訊/);
  assert.match(rowBlock, /<VirtualAlternativeValue/);
});

test("duplicate controls were merged: one clear, one page-progress entry, delete only inside BOM management", () => {
  assert.doesNotMatch(desktopHeader, /刪除 BOM|逐頁勾選|我的標記|頁數進度<\/Button>|收合頁數設定/);
  assert.equal((desktopHeader.match(/data-material-zone="page-progress"/g) ?? []).length, 1);
  assert.doesNotMatch(toolbar, /條件邏輯|尚未套用搜尋|aria-label=\{isSearchPending \? "搜尋中" : "搜尋"\}/);
  assert.match(toolbar, /\{activeFilterControls\}/);
  assert.doesNotMatch(filterRow, />清除</);
  assert.doesNotMatch(filterRow, /showMarkedOnly|column\.key === "marked"/);
  assert.doesNotMatch(toolbar, /columnVisibility\.marked|只看我的標記/);
  assert.doesNotMatch(source, /function AlternativeRows\(|function SummaryTile\(|saveQuickBomPageTracker|pageTrackerPanelCollapsed/);
  assert.doesNotMatch(source, /function BomManagerDialog\(/, "the flat BOM list was replaced by the version center");
  assert.match(versionCenter, /title=\{`永久刪除 \$\{item\.displayNumber\}（會先確認）`\} className="bom-version-menu-danger"><Trash2 aria-hidden="true" \/>刪除版本<\/DropdownMenuItem>/, "deleting a version stays inside BOM management, as a worded item in the row's 更多 menu");
  assert.match(versionCenter, /刪除系列/);
  assert.doesNotMatch(versionCenter, /BOM ID<\/p>|歷史 BOM 清單/);
});

test("dialogs and popovers use the page theme tokens instead of their own fixed colours", () => {
  const dialogBlocks = [
    slice("function CompactHoverValue(", "function MaterialFieldLabel("),
    pageTrackerDialog,
    slice("function MaterialRecordDialog(", "type MaterialColumnVisibility"),
    settingsDialog,
    slice("function MaterialExportDialog(", "export function MaterialRequestPage() {"),
    filterSource.slice(filterSource.indexOf("  return (\n    <Popover open={open}") >= 0 ? filterSource.indexOf("  return (\n    <Popover open={open}") : assert.fail("the column filter panel markup moved")),
  ].join("\n");
  assert.doesNotMatch(dialogBlocks, /#0[0-9a-f]{5}|bg-\[#|border-(?:cyan|sky|blue|teal|violet|fuchsia|emerald)-\d|bg-(?:cyan|sky|blue|teal|violet|fuchsia|emerald)-\d/);
  assert.match(dialogBlocks, /workspace-dialog-section/);
  assert.match(source, /const CHIP_TONES = \{/);
  // The page progress dialog lives in its own file; the page only renders it.
  assert.match(source, /^import \{ BomPageTrackerDialog \} from "\.\/BomPageTrackerDialog";$/m);
  assert.doesNotMatch(source, /function BomPageTrackerDialog\(/);
  const pageTracker = pageTrackerDialog;
  // The page list is a table painted by bomPageTracker.css, so its theme contract is checked in that stylesheet:
  // the dialog loads it and names its classes, and every colour in it comes from a theme variable.
  assert.match(pageTracker, /^import "\.\/bomPageTracker\.css";$/m);
  assert.match(pageTracker, /<div className="bom-tracker-table-scroll[" ][\s\S]{0,200}?<table className="bom-tracker-table[" ]/);
  assert.match(pageTrackerStyles, /\.bom-tracker-table-scroll \{[^}]*border: 1px solid hsl\(var\(--border\)\)/);
  assert.match(pageTrackerStyles, /\.bom-tracker-table tbody tr \{[^}]*--bom-page-row: var\(--[a-z-]+\);/);
  assert.match(pageTrackerStyles, /\.bom-tracker-table tbody :is\(th,td\) \{[^}]*background: hsl\(var\(--bom-page-row\)\)/);
  const pageTrackerColours = auditStylesheetColours(pageTrackerStyles);
  assert.ok(pageTrackerColours.themed.length >= 10, "the audit must see the table's borders, header, rows and inputs");
  assert.deepEqual(pageTrackerColours.fixed, [], `bomPageTracker.css must paint with hsl(var(--token)) only, found ${JSON.stringify(pageTrackerColours.fixed)}`);
  assert.match(pageTracker, /role="group" aria-label=\{`第 \$\{page\.pageNumber\} 頁狀態`\}/);
  assert.match(slice("function MaterialRecordDialog(", "const MaterialGroupRow = memo("), /CE Excel 欄位/);
  assert.match(source, /<AlertDialogContent data-dialog-tone="danger"/);
  assert.match(source, /px-3 py-2 lg:py-1\.5 lg:pr-28"/);
});

test("phase out stays an independent source value and the Symbol column is gone", () => {
  assert.deepEqual(presentation.MATERIAL_TABLE_COLUMNS.slice(13, 15).map((column) => [column.key, column.label]), [["phaseOut", "phase out"], ["partUsage", "零件狀態"]]);
  assert.deepEqual(presentation.normalizeHiddenMaterialColumns(["status", "symbol", "mpn"]), ["mpn"]);
  for (const raw of ["PHASEOUT", "ACTIVE", "UNDERREVIEW", "  ACTIVE  "]) assert.equal(presentation.getMaterialSourceValue(raw), raw);
  for (const empty of ["", "   ", undefined]) assert.equal(presentation.getMaterialSourceValue(empty), "未提供");
  const sourceColumns = slice("function PhaseOutStatus(", "function MaterialSourceText(");
  assert.match(sourceColumns, /getMaterialSourceValue\(record\.phaseOutStatus\)/);
  assert.doesNotMatch(sourceColumns, /symbolStatus|getMaterialBuildRequirements|getMaterialBuildRequirementLabel|symbolAvailability/);
});

test("the desktop empty state keeps the table skeleton and the standard wording", () => {
  const emptyBlock = slice("{visibleGroupRows.length === 0 && (", "</table>");
  assert.match(emptyBlock, /<tbody>/);
  assert.match(emptyBlock, />目前篩選條件沒有符合的料件</);
});

test("BOMs are grouped by project in BOM 管理 and in the header switcher", () => {
  assert.match(source, /import \{ useTestProject \} from "@\/components\/test-projects\/TestProjectProvider"/);
  assert.match(source, /const bomSeriesGroups = useMemo\(\s*\(\) => groupBomWorkspacesByProject\(activeSeriesList, \{ activeProjectId, activeProjectName: activeProject\?\.name, projectNames \}\)/);
  assert.match(versionCenter, /groupBomWorkspacesByProject\(liveSeries, \{ activeProjectId, activeProjectName, projectNames \}\)/);
  // Levels (2026-11-22): the whole window goes 全部專案 → one project's boards → one board's versions, joined by the path on top.
  assert.match(versionCenter, /className="bom-level-row bom-project-row" data-project-key=\{group\.key\} data-active-project=\{group\.isActive\}/);
  assert.match(versionCenter, /onClick=\{\(\) => goProject\(group\.key\)\}/);
  assert.match(versionCenter, /aria-label=\{`打開\$\{archive \? "" : "專案："\}\$\{group\.label\}/);
  assert.match(versionCenter, /\{ key: "projects", label: "全部專案"/);
  // 2026-11-23: 專案總料表 sits with the level's actions in the heading row instead of a band of its own.
  assert.match(versionCenter, /renderPartsEntry\(openGroup\),\s*\)\}/);
  assert.match(versionCenter, /<div className="bom-level-actions">\{extra\}\{nvCompareButton\}\{importButton\}<\/div>/);
  assert.match(versionCenter, /請有編輯權限的同事匯入 BOM 或指定專案/);
  assert.match(versionCenter, /group\.isActive && <span[^>]*>工作區專案<\/span>/);
  assert.doesNotMatch(versionCenter, /collapsedProjects|aria-expanded=\{expanded\}/, "levels replace the collapsible project groups");
  assert.match(versionCenter, /所屬：\$\{crumbProject\.label\}/, "the selected board's project is named in the path, apart from the workspace project");
  assert.match(versionCenter, /onAssignProject\(selectedSeries, value === UNASSIGNED_VALUE \? null : value\)/);
  assert.match(versionCenter, /還沒有 BOM/);
  assert.match(desktopHeader, /<SelectGroup key=\{group\.key\}>/);
  assert.match(desktopHeader, /<SelectLabel/);
  assert.doesNotMatch(desktopHeader, />非目前專案</);
  assert.match(desktopHeader, /value=\{series\.current\.workspace\.id\}/, "the switcher lists series by their current version");
  assert.match(source, /project: previous\?\.workspace\.project \?\? importProject,/);
  assert.match(source, /saveBomWorkspaceProject\(workspaceId, nextProject, \(\) => assertBomWriteCurrent\(writeScope\)\)/);
});

test("the project row has one writer and realtime keeps the bom: prefix of workspace ids", () => {
  const saveWorkspace = storageSource.slice(storageSource.indexOf("export async function saveBomWorkspace("), storageSource.indexOf("export async function saveBomWorkspaceRecord("));
  assert.doesNotMatch(saveWorkspace, /workspace\.project/);
  assert.match(storageSource, /column_order: project \?\? \{ projectId: "", projectName: "", updatedAt: new Date\(\)\.toISOString\(\) \}/);
  assert.match(storageSource, /getBomPreferenceWorkspaceId\(key, BOM_PREFERENCE_KEY_PREFIXES\)/);
  assert.doesNotMatch(storageSource, /key\.split\(":"\)\.pop\(\)/);
  assert.match(storageSource, /loadProjectMap\(\)\.catch\(\(\) => null\)/);
  assert.match(storageSource, /export async function loadBomWorkspaceProjects\(\)/);
  assert.match(storageSource, /export async function saveBomWorkspaceArchive\(/);
  assert.match(storageSource, /column_order: archive \?\? \{ archived: false, archivedAt: "", archivedBy: "" \}/);
  assert.match(source, /if \(workspace\.project\) \{\s*await saveBomWorkspaceProject\(workspaceId, workspace\.project,/);
  assert.match(source, /if \(!activeProjectId \|\| !workspaceListSettled\) return;/);
  assert.match(source, /change\.preferenceWorkspaceIds\?\.length\) void refreshBomPreferences\(\)/);
  assert.doesNotMatch(source, /不會自動刷新|recentLocalWorkspaceWritesRef/);
  const compactHeader = slice('data-testid="material-mobile-command-center"', 'data-material-zone="overview"');
  assert.match(compactHeader, /activeWorkspaceProjectLabel/);
  assert.doesNotMatch(compactHeader, />非目前專案</);
});

test("待處理料 opens from the header actions and groups pending parts by category", () => {
  const dialogSource = () => slice("function PendingMaterialsDialog(", "const MATERIAL_CE_EDITOR_FIELDS = [");
  const actions = slice('data-material-zone="actions"', '{collaborationStatus !== "remote" && (');
  assert.match(actions, /data-testid="pending-materials-button"[\s\S]*?待處理料[\s\S]*?新增料件[\s\S]*?問題收集[\s\S]*?BOM COMPARE[\s\S]*?上傳說明\s*<\/Button>\s*<\/div>/);
  assert.match(dialogSource(), /role="tablist" aria-label="待處理料分類"/);
  const dialog = slice("function PendingMaterialsDialog(", "const MATERIAL_CE_EDITOR_FIELDS = [");
  assert.match(dialog, /const locationApplications = useMemo\(\(\) => buildPendingApplications\(groups\), \[groups\]\);/);
  assert.match(dialog, /const vendorApplications = useMemo\(\(\) => buildPendingApplications\(groups, \{ includeAlternates: true \}\), \[groups\]\);/);
  assert.match(dialog, /const \[includeAlternates, setIncludeAlternates\] = useState\(false\);/, "the default view is unchanged");
  assert.match(dialog, /data-testid="pending-include-alternates"[\s\S]{0,120}?aria-pressed=\{includeAlternates\}/);
  assert.match(dialog, /groupPendingMaterials\(pending\)/);
  assert.match(dialog, /data-testid="pending-application"/);
  assert.match(dialog, />優先處理</);
  assert.match(dialog, /onOpenTracking\(record\)/);
  assert.doesNotMatch(dialog, />定位<|>更新料號<|>追蹤<|onLocate|onOpenCreate/);
  assert.match(source, /const pendingMaterialGroups = useMemo\(\(\) => dataset\.groups\.filter\(\(group\) => group\.records\.some\(\(record\) => record\.needsApplication \|\| isTrackedMaterialApplication\(record\)\)\)/);
  assert.match(source, /const requiredApplicationCount = useMemo\(\(\) => displayGroups\.filter/, "料號待補 counts the displayed main parts without matching alternative rows");
  assert.match(source, /<PendingMaterialsDialog/);
  const dialogTokens = dialog;
  assert.doesNotMatch(dialogTokens, /bg-\[#|border-(?:cyan|sky|blue|teal|violet|fuchsia|emerald)-\d/);
});

test("待處理料 keeps compact category controls and fills every toolbar action with its own colour", () => {
  const dialog = slice("function PendingMaterialsDialog(", "const MATERIAL_CE_EDITOR_FIELDS = [");
  assert.match(dialog, /role="tablist" aria-label="待處理料分類" className="flex flex-wrap gap-1\.5 rounded-lg border border-border bg-background\/40 p-1"/);
  assert.match(dialog, /inline-flex h-9 items-center gap-1\.5 rounded-md border px-4 text-sm font-bold/);
  assert.match(dialog, /rounded-full px-1\.5 font-mono text-xs leading-4/);
  assert.match(source, /pending-row-category h-9 gap-1 rounded-md px-2 text-xs font-bold/);
  assert.match(styles, /grid-template-columns: 28px 80px 80px minmax\(90px, 1fr\)/);
  for (const action of ['spec-fill', 'weekly', 'export', 'mail', 'suppliers']) {
    assert.ok(dialog.includes(`pending-action--${action}`));
    assert.ok(styles.includes(`.pending-action--${action} { --pending-action-color:`));
  }
  assert.match(styles, /background-color: hsl\(var\(--pending-action-color\)\)/);
  assert.match(dialog, /data-testid="pending-materials-list"/);
  const shortViewport = styles.slice(styles.indexOf('@media (max-width: 1023px) and (max-height: 500px)'));
  assert.match(shortViewport, /\[data-testid="pending-materials-dialog"\]\[role="dialog"\] \{\s*overflow-y: auto/);
  assert.match(shortViewport, /\[data-testid="pending-materials-list"\] \{\s*flex: none;\s*overflow: visible/);
});

test("column filters stage checkbox changes and expose Excel-style apply and cancel", () => {
  assert.ok(filterSource.indexOf("export function ExcelFilterPopover") >= 0, "the shared column filter must exist");
  const popover = filterSource.slice(filterSource.indexOf("export function ExcelFilterPopover"));
  assert.match(source, /import \{ ExcelFilterPopover \} from "\.\/materialExcelFilter";/);
  assert.match(popover, /const toggleValue = \(value: string, checked: boolean\) => \{\s*setDraftValues\(/);
  assert.match(popover, /onClick=\{commitSelection\}/);
  for (const text of ["（全選）", ">全不選<", ">確定<", ">取消<", "中的篩選"]) assert.ok(popover.includes(text), text);
  assert.match(popover, /onOpenAutoFocus=/);
});

test("editing an item from 待處理料 returns to the list with its tab, search and scroll kept", () => {
  assert.match(source, /onOpenTracking=\{\(record\) => \{ setPendingDialogOpen\(false\); setReturnToPending\(true\); openTrackingDialog\(record\); \}\}/);
  assert.match(source, /if \(!returnToPending \|\| editorOpen\) return;\s*setReturnToPending\(false\);\s*setPendingRestoreView\(true\);\s*setPendingDialogOpen\(true\);/);
  assert.match(source, /restoreView=\{pendingRestoreView\}/);
  const dialog = slice("function PendingMaterialsDialog(", "const MATERIAL_CE_EDITOR_FIELDS = [");
  assert.match(dialog, /if \(restoreView\) \{/);
  assert.match(dialog, /ref=\{listRef\} onScroll=/);
  assert.equal((source.match(/onClick=\{openPendingDialog\}/g) ?? []).length, 2, "the header buttons open a fresh list");
});

test("更新 on a table row or mobile list opens the existing record editor", () => {
  assert.match(rowBlock, /<TrackingHistoryCell record=\{statusRecord\} onOpen=\{actions\.openTracking\} onEdit=\{actions\.openDetails\} embedded \/>/);
  assert.doesNotMatch(rowBlock, /actions\.openCreate\(group\)/);
  assert.match(source, /onTracking=\{\(\) => openTrackingDialog\(mainRecord\)\}/);
  assert.match(source, /onClick=\{\(\) => openMobileRecord\(mainRecord, "edit"\)\}/);
  const dialog = slice("function MaterialRecordDialog(", "type MaterialColumnVisibility");
  assert.match(dialog, /data-testid="material-add-alternate"/);
  assert.match(dialog, /先儲存或取消目前的修改，再新增替代料/);
  // An earlier version's application opened from 舊版申請 is read-only: no alternate can be added to it.
  assert.match(source, /onAddAlternate=\{editorMode === "create" \|\| editorRetained \? undefined : \(\) => \{/);
});

test("匯出報表 and 上傳說明 carry their own colours and 上傳說明 blinks", () => {
  const actions = slice('data-material-zone="actions"', '{collaborationStatus !== "remote" && (');
  assert.match(actions, /bg-info px-3[^"]*text-info-foreground[^"]*">\s*<Download[^/]*\/>匯出報表/);
  assert.match(actions, /data-testid="material-guide-button"[\s\S]{0,120}?className="material-guide-attention[^"]*bg-\[hsl\(var\(--platform-violet\)\)\]/);
  assert.match(actions, /data-testid="bom-compare-button"[\s\S]{0,400}?className="[^"]*bg-\[hsl\(322_84%_62%\)\]/, "BOM COMPARE has its own colour");
});

test("待處理料 categories can be changed by hand and survive saves of other fields", () => {
  const dialog = slice("function PendingMaterialsDialog(", "const MATERIAL_CE_EDITOR_FIELDS = [");
  // A retained line (舊版申請) belongs to an earlier version and keeps its category as it was.
  assert.match(dialog, /<PendingCategoryPicker group=\{group\} record=\{record\} disabled=\{!canEdit \|\| Boolean\(retained\)\} onChange=\{\(next\) => onSetCategory\(group, next\)\} \/>/);
  assert.match(source, /data-testid="pending-category-picker"/);
  assert.match(source, /<SelectItem value="auto">依位號自動/);
  assert.match(source, /onSetCategory=\{setPendingCategory\}/);
  assert.match(source, /\.\.\.\(record\.pendingCategory \? \{ pendingCategory: record\.pendingCategory \} : \{\}\)/, "toWorkbookRecord keeps the hand-picked category");
  assert.match(source, /if \(category\) next\.pendingCategory = category;\s*else delete next\.pendingCategory;/);
});

test("the 實體料號 filter checks only the 實體料號", () => {
  const recordValues = source.slice(source.indexOf("function getRecordColumnValues("), source.indexOf("function getRecordColumnValues(") + 2400);
  assert.match(recordValues, /case "internal":\s*return \[record\.partNumber\];/);
  const groupValues = source.slice(source.indexOf("function getGroupColumnValues("), source.indexOf("function getRecordColumnValues("));
  assert.match(groupValues, /case "internal":\s*return group\.records\.map\(\(record\) => record\.partNumber\);/);
  assert.doesNotMatch(recordValues, /record\.partNumber, record\.schematicPart, record\.pcbFootprint/);
});

test("an import shows what it did not turn into parts", () => {
  assert.match(source, /const \{ importNotes, \.\.\.payload \} = await parseMaterialWorkbookFile\(file\);/, "the notes are never stored with the BOM");
  assert.match(source, /importNotes,\s*checks: checkBomUploadRows\(payload\.records\),\s*target: inferred\?\.id \?\? NEW_BOM_SERIES_TARGET,/, "the notes and the column checks travel with the staged upload");
  assert.match(uploadDialog, /upload\.importNotes\.map\(/, "the confirmation dialog lists them before anything is written");
  assert.match(source, /hasWarnings && "，有資料待確認"/, "the upload result distinguishes completion with warnings");
  assert.match(source, /report\.map\(\(warning, index\)/, "the upload result lists the warnings");
});

test("pending parts keep blinking until a part number arrives or data is refreshed", () => {
  assert.match(source, /const STALE_PENDING_MS = 3 \* 24 \* 60 \* 60 \* 1000;/);
  const dialog = slice("function PendingMaterialsDialog(", "const MATERIAL_CE_EDITOR_FIELDS = [");
  assert.match(dialog, /stale && <span className="material-blink [^"]*bg-destructive"/);
  assert.match(dialog, />逾 3 天未更新</);
  assert.match(source, /data-testid="pending-materials-button"[\s\S]{0,400}?pendingApplicationCount > 0 && "material-attention"/);
  assert.match(source, /key: "partNumber", id: "material-internal-pn"/);
  assert.match(source, /field\.key === "partNumber" && !hasValue && "material-pn-missing"/);
});

test("a SPEC document can be attached to a record and opened from the Part Spec cell", () => {
  const dialog = slice("function MaterialRecordDialog(", "type MaterialColumnVisibility");
  assert.match(dialog, /data-testid="material-spec-document"/);
  assert.match(dialog, /uploadMaterialSpecDocuments\(\{ workspaceId, recordId: form\.id, files, uploadedBy: uploaderName,/);
  assert.match(dialog, /accept=\{MATERIAL_SPEC_ACCEPT\}/);
  assert.match(dialog, /"新增 SPEC 檔案"/);
  assert.match(rowBlock, /getMaterialSpecDocuments\(statusRecord\)\.length > 0 && \(/);
  assert.match(source, /specDocument: record\.specDocument,/);
  assert.match(rowBlock, /<MaterialSourceText value=\{partSpec\} label="Part Spec" \/>/);
});

test("不建議料匯出 opens the Non PVL dialog with the SOP link, preview and both exports", async () => {
  const dialogSource = (await readFile(new URL("../src/components/material-requests/MaterialNonPvlDialog.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  assert.match(dialogSource, /NON_PVL_SOP_URL = "https:\/\/sp\.pegatroncorp\.com\/plm\/FAQ\/Part\/\[PART\]%20/);
  assert.match(dialogSource, /NON_PVL_SOP_TITLE = "\[PART\] 依專案解除不建議使用料申請說明"/);
  assert.match(dialogSource, /material-non-pvl\//);
  for (const text of ["step1.png", "step6.png", "匯出 PLM 申請清單", "匯出完整明細 (.xlsx)", "料號(必填)"]) assert.ok(dialogSource.includes(text), text);
  assert.match(source, /data-testid="discouraged-export-button" onClick=\{\(\) => setNonPvlDialogOpen\(true\)\}/);
  assert.match(source, /<MaterialNonPvlDialog/);
});

test("待處理料 can turn the pending parts into per-vendor mail content", () => {
  const dialog = slice("function PendingMailDialog(", "function PendingMaterialsDialog(");
  assert.match(dialog, /buildVendorMailSections\(groups, workspaceName, subjectFormat\)/);
  assert.match(dialog, /exportVendorMailHtml\(\{ sections, messageHtml, signatureHtml, workspaceName, exportedBy \}\)/);
  assert.match(dialog, /id="pending-mail-subject-format"/);
  assert.match(dialog, /<VendorMailEditor ref=\{contentRef\}/);
  assert.match(dialog, /contentRef\.current\?\.snapshot\(\)/);
  assert.match(dialog, /aria-label=\{`\$\{section.vendor\} 信件主旨`\}/);
  assert.match(dialog, /setSubjectOverrides/);
  assert.match(dialog, /useVendorContacts\(open\)/);
  assert.match(dialog, /<VendorContactsPanel/);
  assert.match(dialog, /getVendorRecipients/);
  const pending = slice("function PendingMaterialsDialog(", "const MATERIAL_CE_EDITOR_FIELDS = [");
  assert.match(pending, /data-testid="pending-mail-button"[\s\S]*?信件生成/);
  assert.match(pending, /<PendingMailDialog groups=\{mailGroups\}/);
  assert.match(pending, /getTrackingWorkflowStatus\(record\) !== "已完成" && \(record\.needsApplication \|\| isTrackedMaterialApplication\(record\)\)/, "completed records are retained for history, not for another application email");
});

test("BOM 管理 can archive a BOM and keeps archived BOMs out of the switcher and project groups", () => {
  assert.match(versionCenter, /"封存系列"/);
  assert.match(versionCenter, /"解除封存"/);
  assert.match(versionCenter, /"data-testid": "bom-archive-section"/);
  assert.match(source, /const activeSeriesList = useMemo\(\(\) => seriesList\.filter\(\(series\) => !series\.archive\)/);
  assert.match(source, /groupBomWorkspacesByProject\(activeSeriesList, /);
  assert.match(source, /!workspace\.archive && workspace\.project\?\.projectId === activeProjectId/);
  assert.match(source, /saveBomWorkspaceArchive\(workspaceId, nextArchive, \(\) => assertBomWriteCurrent\(writeScope\)\)/);
});
