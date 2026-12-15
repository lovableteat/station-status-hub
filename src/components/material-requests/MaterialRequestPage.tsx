import { recoverableLazy } from "@/components/common/recoverableLazy";
import {
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  memo,
  Suspense,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import type { CSSProperties } from "react";
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  CircleHelp,
  CircleCheck,
  Copy,
  Download,
  Eye,
  EyeOff,
  Factory,
  FileArchive,
  FileCode2,
  FileSpreadsheet,
  FileText,
  History,
  Layers3,
  ListFilter,
  Loader2,
  MessageSquareText,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ScanText,
  Star,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer";
import { Label } from "@/components/ui/label";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { useIsCompactLayout } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { replaceWorkspaceHistory } from "@/lib/workspaceHistory";
import { useUser } from "@/components/auth/UserContext";
import { useMaterialPersonalMarks } from "./useMaterialPersonalMarks";
import { MaterialTableScroll } from "./MaterialTableScroll";
import { MaterialMobileListRow } from "./MaterialMobileListRow";
import { BomPageTrackerDialog } from "./BomPageTrackerDialog";
import { combineBomPageTrackers, getBomPageTrackerSummary, sameBomPageTracker } from "./bomPageTracker";
import { MaterialMobileBomPicker } from "./MaterialMobileBomPicker";
import "./materialMobilePage.css";
import "./materialMobileEditor.css";
import "./materialPersonalMarks.css";
import { buildMaterialMainGroups, filterMaterialMainGroup, searchMaterialMainGroup, getMaterialMarkKeys, sortMaterialAlternatives as getSortedAlternatives, type MaterialMainGroup } from "./materialMainRows";
import { usePermissions } from "@/hooks/usePermissions";
import { useTestProject } from "@/components/test-projects/TestProjectProvider";
import { useWorkspaceMutationScope, WorkspaceMutationScopeChangedError } from "@/hooks/useWorkspaceMutationScope";

import {
  type MaterialDataset,
  type MaterialGroup,
  type MaterialRecord,
  type MaterialTrackingHistoryEntry,
  type MaterialWorkbookRecord,
  type MaterialWorkbookPayload,
  buildMaterialDataset,
  getActionLabel,
  getLatestTrackingEntry,
  isPreferredInternalPartNumber,
  normalizeMaterialSearchText,
  hasMaterialPartNumber,
  hasSwappedVendorColumns,
  swapVendorColumns,
  isMeManufacturedRecord,
  ME_APPLICATION_EXEMPTION_LABEL,
  parseMaterialWorkbookFile,
} from "./materialRequestUtils";
import {
  type BomPageTracker,
  type BomNoteSnapshot,
  type BomRecordSyncMeta,
  type BomStorageMode,
  type BomWorkspace,
  type BomWorkspaceChange,
  type BomWorkspaceLoadResult,
  BomRecordConflictError,
  loadCachedBomWorkspacesDetailed,
  loadBomWorkspaceNoteRecord,
  loadBomWorkspaceRecordChanges,
  loadPageTrackerMap,
  loadTableColorThemeMap,
  loadBomWorkspacesDetailed,
  removeBomWorkspace,
  saveBomWorkspace,
  saveBomWorkspacePageTracker,
  saveBomWorkspaceRecord,
  saveBomWorkspaceNote,
  subscribeBomWorkspaceChanges,
} from "./materialBomStorage";
import { applyBomNoteSnapshot, applyRealtimeBomRecords, mergeBomWorkspaceRecords } from "./materialBomNoteSync";
import type { BomTableColorTheme, BomWorkspaceArchive, BomWorkspaceProject } from "./materialBomStorage";
import { loadBomWorkspaceArchives, loadBomWorkspaceProjects, saveBomWorkspaceArchive, saveBomWorkspaceProject, saveBomWorkspaceTableColorTheme } from "./materialBomStorage";
import { loadBomVersionRecords, loadBomWorkspaceForWrite, loadBomWorkspaceRecords, loadBomWorkspaceVersions, saveBomWorkspaceVersion } from "./materialBomStorage";
import { BomVersionCenter, type BomDiffLocateTarget, type BomDiffRequest } from "./BomVersionCenter";
import { buildNvBomTableIndex, matchNvBomTableChange, type NvBomTableCandidate } from "./nvBomTableMatch";
import type { NvBomChange } from "./nvBomCompare";
import { BomUploadDialog, NEW_BOM_SERIES_TARGET, type BomUploadMeta, type PendingBomUpload } from "./BomUploadDialog";
import { checkBomUploadRows } from "./bomUploadChecks";
import type { BomUploadReview } from "./BomUploadDialog";
import { carryBomTracking, classifyRetainedApplications, createBomVersionLinker, describeBomLineHistories, diffBomRecords, fillForwardBomTracking, recarryBomTracking, type BomLineHistory, type BomVersionLink } from "./bomDiff";
import {
  BOM_SERIES_NAME_LIMIT, BOM_VERSION_LABEL_LIMIT, BOM_VERSION_NOTE_LIMIT, bomFileBaseName, buildBomSeriesList, createBomSeriesId,
  bomVersionComparePair, createBomVersionWorkspaceId, findBomSeriesByWorkspace, inferBomSeriesForFile, nextBomCurrentStamp, nextBomVersionNumber, planBomCurrentVersionWrites, readBomDiffLocation, readBomLocateLocation, withStoredBomVersions, writeBomLocateLocation,
  type BomSeries, type BomSeriesVersion, type BomWorkspaceVersion,
} from "./bomVersioning";
import { createBomSourceUrl, uploadBomSourceFile } from "./materialBomSources";
import { UploadGuideDialog } from "./MaterialUploadGuideDialog";
import { MaterialTrackingEditor } from "./MaterialTrackingEditor";
import { addMaterialToPending, applyMaterialTrackingDraft, createMaterialTrackingDraft } from "./materialTrackingDraft";
import { MATERIAL_SPEC_ACCEPT, MATERIAL_SPEC_MAX_BYTES, createMaterialSpecUrl, formatMaterialSpecSize, uploadMaterialSpecDocuments } from "./materialSpecDocuments";
import { getMaterialSpecDocuments, withMaterialSpecDocuments } from "./materialAttachments";
import { getMaterialTrackingStatusMeaning, isTrackedMaterialApplication, MATERIAL_TRACKING_STATUS_OPTIONS, materialTrackingStatusTone, materialTrackingStatusPresentation, normalizeMaterialTrackingStatus } from "./materialTrackingStatus";
import { MaterialWeeklyProgressDialog } from "./MaterialWeeklyProgressDialog";
import { useSpecFillNavigation } from "./useSpecFillNavigation";
const MaterialSpecFillDialog = recoverableLazy(() => import("./MaterialSpecFillDialog").then(module => ({ default: module.MaterialSpecFillDialog })));
const MaterialDatasheetExportDialog = recoverableLazy(() => import("./MaterialDatasheetExportDialog"));
const CircuitChangesWorkspace = recoverableLazy(() => import("../circuit-changes/CircuitChangesWorkspace"));
const MaterialQuestionsDialog = recoverableLazy(() => import("./MaterialQuestionsDialog"));
const BomCompareDialog = recoverableLazy(() => import("./BomCompareDialog"));
/** A part shown in the table from a comparison; a version comparison keeps the pair so 返回比對 can reopen it. */
type BomTableLocation = NvBomTableCandidate & { returnDiff?: Omit<BomDiffRequest, "token"> };
import { restoreMaterialColumnSort, sortMaterialTableRows, type MaterialColumnSort } from "./materialTableSort";
import { ExcelFilterPopover } from "./materialExcelFilter";
import type { SetProjectPartCategory } from "./ProjectPartsView";
import { planProjectPartCategory } from "./projectParts";
import { matchesExcelFilter, normalizeColumnFilterSelection, parseSearchTokens, uniqueNormalizedValues, type ColumnFilterSelection, type ExcelFilterTone } from "./materialExcelFilterValues";
import { MaterialRequestOwnerPicker, type MaterialRequestOwner } from "./MaterialRequestOwnerPicker";
import { useMaterialRequestOwners } from "./useMaterialRequestOwners";
import { materialQuestionsWaitingFor, MATERIAL_QUESTION_QUERY, readMaterialQuestionLink } from "./materialQuestions";
import { materialQuestionStore } from "./materialQuestionStorage";
import { exportPendingMaterialsExcel } from "./pendingMaterialsExport";
import { describeMaterialApplicationTiming, formatMaterialApplicationDays, getMaterialApplicationTiming } from "./materialApplicationTiming";
import { MATERIAL_CE_FIELDS } from "./materialUploadContract.mjs";
import { isMaterialReferenceQuery, matchesMaterialReference } from "./materialSearch";
import { clearMaterialCrosshair, markMaterialCrosshair } from "./materialTableCrosshair";
import { MaterialTableSettingsDialog, type MaterialTableSettings } from "./MaterialTableSettingsDialog";
import { DEFAULT_BOM_TABLE_COLOR_THEME, normalizeBomTableColorTheme, blendWithSurface, withAlpha, buildTableRowStyle, buildMaterialCrosshairStyle } from "./materialTableTheme";
import type {
  MaterialExportProgress,
  MaterialReportRow,
  MaterialReportSnapshot,
} from "./materialRequestExport";
import { withoutResistorsAndCapacitors } from "./rlcPriority";
import { buildVendorMailSections, collectDiscouragedMaterialRows, collectNonPvlPartNumbers, countExcludedDiscouragedRows, DEFAULT_VENDOR_MAIL_SUBJECT, exportDiscouragedMaterialsExcel, exportNonPvlApplyList, exportVendorMailHtml, mailHtmlToText, renderVendorMailText, splitVendorMailTemplate, VENDOR_MAIL_ITEMS_TOKEN } from "./materialRequestExport";
import { VendorMailEditor, type VendorMailEditorHandle } from './VendorMailEditor';
import { RlcPriorityDialog } from './RlcPriorityDialog';
import { useRlcPriority } from './useRlcPriority';
import { MaterialNonPvlDialog } from "./MaterialNonPvlDialog";
import { getVendorRecipients } from "./vendorContacts";
import { useVendorContacts } from "./useVendorContacts";
import { VendorContactsPanel } from "./VendorContactsPanel";
import { SupplierDirectoryDialog } from "./SupplierDirectoryDialog";
import { useCompanySuppliers } from "./useCompanySuppliers";
import { emptySupplierData, getCompanyRecipients, supplierEmails, validateSupplierData } from "./supplierDirectory";
import {
  MATERIAL_TABLE_COLUMNS,
  type BomProjectGroup,
  type MaterialTableColumnKey,
  type PendingMaterialCategory,
  createCompactValueSummary,
  getMaterialExportScopeLabel,
  getMaterialSourceValue,
  getMaterialTableWidth,
  groupBomWorkspacesByProject,
  buildPendingApplications,
  groupPendingMaterials,
  getPendingMaterialCategory,
  PENDING_MATERIAL_CATEGORIES,
  resolvePendingMaterialCategory,
  normalizeHiddenMaterialColumns,
  resizeMaterialColumnWidths,
  shouldApplyBomWorkspaceCache,
  describeRetainedSource,
  describePendingLineHistory,
  explainRetainedSource,
} from "./materialRequestPresentation";
import { useMaterialBomPresence } from "./useMaterialBomPresence";
import { canReuseBomPayloadReference } from "./materialBomPerformance";
import { isLatestBomWorkspaceLoad } from "./materialBomSyncPolicy";
import {
  logMaterialRecordChange,
  logMaterialReportExport,
  logMaterialWorkspaceAction,
} from "./materialRequestAudit";

type AvailabilityFilter = "all" | "usable" | "required" | "pending" | "risk" | "single";
type SortMode = "reference" | "alternatives" | "approved" | "pending" | "single-source";
type EditorMode = "create" | "edit" | "view";
type MaterialEditorTab = "details" | "tracking";
type CollaborationStatus = BomStorageMode | "checking" | "reconnecting" | "error";

const SORT_MODE_LABELS: Record<SortMode, string> = {
  reference: "Ref 由小到大",
  "single-source": "無替代料優先",
  alternatives: "替代料數由多到少",
  approved: "Approved 數由多到少",
  pending: "待申請數由多到少",
};

const AVAILABILITY_FILTER_LABELS: Record<AvailabilityFilter, string> = {
  all: "全部狀態",
  usable: "已提供料號",
  required: "未提供虛擬／實體料號",
  pending: "有待申請明細",
  risk: "有風險",
  single: "單一來源",
};

interface SavedMaterialChanges {
  added: MaterialWorkbookRecord[];
  updated: Record<string, MaterialWorkbookRecord>;
}

interface MaterialColumnFilters {
  material: ColumnFilterSelection;
  qty: ColumnFilterSelection;
  refDes: ColumnFilterSelection;
  mpn: ColumnFilterSelection;
  manufacturer: ColumnFilterSelection;
  sourcingStatus: ColumnFilterSelection;
  virtualAlternative: ColumnFilterSelection;
  internal: ColumnFilterSelection;
  partName: ColumnFilterSelection;
  partSpec: ColumnFilterSelection;
  schematicPart: ColumnFilterSelection;
  footprint: ColumnFilterSelection;
  phaseOut: ColumnFilterSelection;
  partUsage: ColumnFilterSelection;
  trackingStatus: ColumnFilterSelection;
}

type ColumnFilterKey = keyof MaterialColumnFilters;

const COLUMN_FILTER_LABELS: Record<ColumnFilterKey, string> = {
  material: "料件",
  qty: "Qty",
  refDes: "REF DES",
  mpn: "MPN",
  manufacturer: "Manufacturer",
  sourcingStatus: "Sourcing Status",
  virtualAlternative: "虛擬料號",
  internal: "實體料號",
  partName: "Part Name",
  partSpec: "Part Spec",
  schematicPart: "Schematic_Part",
  footprint: "PCB_Footprint",
  phaseOut: "phase out",
  partUsage: "零件狀態",
  trackingStatus: "狀態追蹤",
};

interface CachedColumnValues {
  raw: string[];
  searchable: string;
}

type CachedRecordColumnValues = Record<ColumnFilterKey, CachedColumnValues>;

const EMPTY_COLUMN_FILTERS: MaterialColumnFilters = {
  material: null,
  qty: null,
  refDes: null,
  mpn: null,
  manufacturer: null,
  sourcingStatus: null,
  virtualAlternative: null,
  internal: null,
  partName: null,
  partSpec: null,
  schematicPart: null,
  footprint: null,
  phaseOut: null,
  partUsage: null,
  trackingStatus: null,
};

const FILTER_KEYS = Object.keys(EMPTY_COLUMN_FILTERS) as ColumnFilterKey[];
const COLUMN_SORT_OPTIONS = FILTER_KEYS.flatMap(key => (["asc", "desc"] as const).map(direction => ({
  value: `column:${key}:${direction}`,
  label: `${COLUMN_FILTER_LABELS[key]} ${direction === "asc" ? "A → Z" : "Z → A"}`,
})));

const DEFAULT_BOM_ID = "bom:申請carrier料.xlsx";
const ACTIVE_BOM_KEY = "station-status-hub:active-material-bom:v1";
const ACTIVE_BOM_PROJECT_KEY = "station-status-hub:active-material-bom-project:v1";

const PAGE_SIZE_OPTIONS = [25, 50, 100, 200];
const LOCAL_CHANGES_KEY = "station-status-hub:material-changes:v1";
const VIEW_STATE_KEY_PREFIX = "station-status-hub:material-view:v1:";
const COLUMN_WIDTHS_SESSION_KEY = "station-status-hub:material-column-widths:v15";
const HIDDEN_COLUMNS_KEY = "station-status-hub:material-hidden-columns:v1";
const DEFAULT_COLUMN_WIDTHS = [56, 240, 56, 130, 200, 150, 130, 160, 150, 150, 180, 130, 130, 110, 170, 150, 220];
const MIN_COLUMN_WIDTHS = [48, 180, 48, 100, 150, 110, 100, 130, 120, 110, 120, 100, 100, 90, 120, 130, 160];
const MAX_COLUMN_WIDTHS = [96, 520, 96, 360, 520, 360, 300, 400, 360, 360, 480, 300, 300, 260, 400, 360, 520];
const MATERIAL_NOTE_MAX_LENGTH = 4_000;
// One collator for the Ref sort; localeCompare with options builds one per comparison.
const REF_COLLATOR = new Intl.Collator(undefined, { numeric: true });
// Status chips share one shape and the page's semantic tones.
const CHIP_BASE = "inline-flex min-w-0 max-w-full items-center truncate rounded-md border px-1.5 text-[11px] font-semibold leading-5";
const CHIP_TONES = {
  neutral: "border-border bg-secondary text-secondary-foreground",
  primary: "border-primary/35 bg-primary/15 text-primary",
  success: "border-success/35 bg-success/15 text-success",
  warning: "border-warning/35 bg-warning/15 text-warning",
  danger: "border-destructive/35 bg-destructive/15 text-destructive",
} as const;

const MATERIAL_CE_HELP_BY_HEADER = new Map<string, { header: string; meaning: string; requirement: string; example: string }>(
  MATERIAL_CE_FIELDS.map((field) => [field.header, field]),
);

function getMaterialCeFieldHelp(header: string) {
  const field = MATERIAL_CE_HELP_BY_HEADER.get(header);
  if (!field) throw new Error(`Unknown CE field: ${header}`);
  return {
    header: field.header,
    description: `${field.meaning}。${field.requirement}`,
    example: field.example,
  };
}

const MATERIAL_FIELD_HELP = {
  level: getMaterialCeFieldHelp("Level"),
  refGroup: { description: "網站內部分組參考，不是 CE Excel 欄位。新格式以 Ref Des 填寫位號，不需額外準備代碼；相同虛擬料號不會合併不同位號。", example: "C101" },
  refDes: getMaterialCeFieldHelp("Ref Des"),
  name: getMaterialCeFieldHelp("Name"),
  qty: getMaterialCeFieldHelp("Qty"),
  assemblyName: { description: "Level 1 模組列所代表的模組名稱；網站保留作分類，料件列不需另填這一欄。", example: "C2 Carrier Board" },
  schematicPart: getMaterialCeFieldHelp("Schematic_Part"),
  pcbFootprint: getMaterialCeFieldHelp("PCB_Footprint"),
  partSpec: getMaterialCeFieldHelp("Part Spec"),
  manufacturer: getMaterialCeFieldHelp("Manufacturer"),
  manufacturerPartNumber: getMaterialCeFieldHelp("Manufacturer Part Number"),
  manufacturerPartNumberAlt: { description: "舊檔保留的第二個廠商料號，新 CE Excel 沒有這一欄。新資料請拆成另一列，每列對應一個廠商及一個 MPN。", example: "舊檔的第二 MPN 原值" },
  virtualAlternative: getMaterialCeFieldHelp("虛擬料號"),
  requestTicket: { description: "網站維護的申請單或工單編號，不是 CE Excel 欄位，供回查申請進度。", example: "REQ-20260713-001" },
  requestUrl: { description: "網站維護的申請單完整網址，不是 CE Excel 欄位；沒有可留白。", example: "https://..." },
  tracking: { description: "網站維護的最新追蹤內容，不是 CE Excel 欄位。新增歷史、圖片與狀態請從表格的「狀態追蹤」進入。", example: "新增追蹤、處理中、已完成" },
  sourcingStatus: getMaterialCeFieldHelp("Sourcing Status"),
  partUsageStatus: getMaterialCeFieldHelp("零件狀態"),
  phaseOutStatus: getMaterialCeFieldHelp("phase out"),
  partNumber: getMaterialCeFieldHelp("實體料號"),
  partName: getMaterialCeFieldHelp("Part Name"),
  remark: { description: "網站維護的人工申請狀態或備註，不是 CE Excel 欄位，不會由零件狀態自動建立申請。", example: "待確認實體料號、待核對原理圖符號" },
  specDocument: { description: "這顆料的 SPEC／datasheet 檔案，存在網站的檔案空間，不是 CE Excel 欄位。表格的 Part Spec 欄會出現迴紋針，點了直接開啟。", example: "PDF、Word、Excel、圖片或 zip，單檔 25 MB 以內" },
  note: { description: "網站內部的自由紀錄，不屬於 CE Excel。上傳或重新匯入 BOM 時一律保持空白；網站匯出時才會包含。", example: "已與 RD 確認，待 11/03 回覆" },
} as const;

// Plain-language version of each field's help for the record dialog. The CE
// contract text stays the source of truth for meanings and exports; this only
// explains the same thing in everyday words.
const MATERIAL_FIELD_PLAIN: Record<keyof typeof MATERIAL_FIELD_HELP, string> = {
  level: "這裡新增或修改的是料件列，階層固定為 2。",
  refGroup: "網站用來把同一個位號的主料和替代料放在一起的分組代碼，通常直接填位號，例如 C101。這不是 CE Excel 的欄位，CE 不用填。",
  refDes: "這顆料在電路圖上的位號，例如 C101、R1。同一顆料用在好幾個位置，就用逗號分開，例如 C101, C102。",
  name: "設計 BOM 上的料件名稱，照原本的寫法填，例如 CAP CER 0.1UF 16V X7R。",
  qty: "一台產品要用幾顆，填數字就好。",
  assemblyName: "這顆料屬於哪個模組（Level 1 的模組名稱），網站拿來分類；一般料件列不用特別填。",
  schematicPart: "OrCAD 要叫得出來的原理圖符號名稱，例如 CAP。由 CE 核對後填。",
  pcbFootprint: "PCB 上的零件封裝（footprint）名稱，例如 C_0402。",
  partSpec: "料件規格，照原本的內容填，例如 0.1uF / 16V / X7R。同一顆料有多個廠商時，規格要一致，不一致請交給 RD 確認。",
  manufacturer: "這一列 MPN 的製造商（原廠）名稱，一列只填一家。",
  manufacturerPartNumber: "原廠料號（MPN），一列只填一個。同一顆料還有別的廠商或料號，就另外開一列。",
  manufacturerPartNumberAlt: "舊檔留下來的第二個廠商料號。新的 CE Excel 已經沒有這一欄，新資料請拆成另一列。",
  virtualAlternative: "虛擬料號：可以共用好幾個實體料的上層料號，同一個虛擬料號底下可以對應多列實體料。",
  partNumber: "實體料號：公司系統裡已經申請好的料號，對應單一廠商、單一 MPN。還沒申請就留白，網站會把這顆料列在「待處理料」。",
  partName: "實體料號在公司系統裡對應的料名。",
  sourcingStatus: "公司／原廠的供應與核准狀態，照原文填，例如 Approved、NRND、Obsolete。不要拿它來填 phase out 或零件狀態。",
  phaseOutStatus: "公司系統裡這顆料的 phase out 狀態，照原文填，例如 ACTIVE、PHASEOUT、UNDERREVIEW。它和右邊的「零件狀態」是兩回事，各填各的。",
  partUsageStatus: "新設計能不能用這顆料的限制，照公司原文填，例如「新設計產品不建議使用－ODM 不建議用料」；不清楚就填「待確認」。",
  requestTicket: "申請單或工單的編號，方便之後回查進度。這是網站自己維護的欄位，CE Excel 沒有。",
  requestUrl: "申請單的完整網址，貼上去就能從網站直接開；沒有可以留白。",
  tracking: "這顆料最新的追蹤進度。要新增紀錄、貼圖片或改狀態，請用表格最右邊的「狀態追蹤」。",
  remark: "人工備註，例如「待確認實體料號」。只給網站上的人看，不會自動建立申請。",
  specDocument: "這顆料的規格書／datasheet 檔案。上傳後存在網站上，表格的 Part Spec 欄會多一個迴紋針，點了直接開。",
  note: "網站內部自由紀錄。Excel 匯入不會讀取這欄，只有網站儲存與匯出會保留。",
};

function CompactHoverValue({
  label,
  maxItems = 3,
  onCopy,
  previewClassName,
  values,
}: {
  label: string;
  maxItems?: number;
  onCopy?: (value: string) => void;
  previewClassName?: string;
  values: string | string[];
}) {
  const summary = createCompactValueSummary(values, { maxItems });
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filteredValues = normalizedQuery
    ? summary.values.filter((value) => value.toLocaleLowerCase().includes(normalizedQuery))
    : summary.values;
  const canSearch = summary.values.length > 10;

  return (
    <HoverCard
      openDelay={160}
      closeDelay={140}
      onOpenChange={(open) => {
        if (!open) setQuery("");
      }}
    >
      <HoverCardTrigger asChild>
        <button
          type="button"
          data-testid="compact-hover-trigger"
          aria-label={`查看${label}完整內容`}
          onClick={(event) => {
            event.stopPropagation();
            if (onCopy && summary.fullText !== "-") onCopy(summary.fullText);
          }}
          className="group inline-flex w-full min-w-0 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span
            data-testid="compact-hover-preview"
            className={cn("block min-w-0 flex-1 truncate whitespace-nowrap", previewClassName)}
          >
            {summary.preview}
          </span>
          {summary.remainingCount > 0 && (
            <span className="inline-flex flex-none rounded border border-border bg-secondary px-1.5 text-[11px] font-semibold leading-4 text-muted-foreground">
              +{summary.remainingCount}
            </span>
          )}
        </button>
      </HoverCardTrigger>
      <HoverCardContent
        data-testid="compact-hover-content"
        align="start"
        side="top"
        sideOffset={8}
        collisionPadding={16}
        className={cn("w-auto min-w-[14rem] max-w-[min(820px,calc(100vw-24px))] rounded-xl border-border bg-popover p-3 text-popover-foreground shadow-lg", summary.values.length > 8 && "w-[min(820px,calc(100vw-24px))]")}
      >
        <div className="mb-2 flex items-center gap-2">
          <p className="text-xs font-semibold text-foreground">{label}</p>
          <span className="font-mono text-[11px] text-muted-foreground">{filteredValues.length}/{summary.values.length}</span>
          {onCopy && summary.fullText !== "-" ? (
            <button
              type="button"
              data-testid="compact-hover-copy-all"
              aria-label={`複製全部${label}`}
              title="複製全部"
              onClick={(event) => {
                event.stopPropagation();
                onCopy(summary.fullText);
              }}
              className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        {canSearch ? (
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              data-testid="compact-hover-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`搜尋${label}`}
              className="h-7 w-full rounded-md border border-input bg-secondary pl-8 pr-7 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-primary/60 focus:ring-2 focus:ring-ring/30"
            />
            {query ? (
              <button
                type="button"
                aria-label="清除搜尋"
                onClick={() => setQuery("")}
                className="absolute right-1 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            ) : null}
          </div>
        ) : null}

        <ul className="grid max-h-[min(360px,55vh)] grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-x-3 overflow-y-auto rounded-md border border-border bg-background/40 px-1">
          {filteredValues.length > 0 ? filteredValues.map((value, index) => (
            <li key={`${value}-${index}`} className="truncate border-b border-border/40 px-1 font-mono text-xs leading-6 text-foreground" title={value}>
              {value}
            </li>
          )) : (
            <li className="w-full py-3 text-center text-xs text-muted-foreground">找不到符合「{query}」的內容</li>
          )}
        </ul>
      </HoverCardContent>
    </HoverCard>
  );
}

function MaterialIdentityHover({
  assemblyName,
  manufacturer,
  mpnValues,
  name,
  qty,
  refValues,
}: {
  assemblyName: string;
  manufacturer: string;
  mpnValues: string[];
  name: string;
  qty: MaterialGroup["qty"];
  refValues: string[];
}) {
  const cleanValues = (values: string[]) => Array.from(new Set(
    values.map((value) => value.trim()).filter((value) => value && value !== "-"),
  ));
  const refs = cleanValues(refValues);
  const mpns = cleanValues(mpnValues);

  return (
    <HoverCard openDelay={160} closeDelay={120}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          data-testid="material-identity-trigger"
          aria-label={`查看${name}的 REF DES 與 MPN`}
          onClick={(event) => event.stopPropagation()}
          className="group/identity flex w-full min-w-0 items-start gap-2 rounded-md px-1 py-0.5 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring"
        >
          {/* Long names remain complete and scroll inside the fixed-height table row. */}
          <span
            data-testid="material-primary-name"
            className="block min-w-0 flex-1 whitespace-normal break-words text-[13px] font-semibold leading-5 text-foreground"
            title={name || "未命名料件"}
          >
            {name || "未命名料件"}
          </span>
          <CircleHelp className="material-help-icon mt-0.5 h-3.5 w-3.5 flex-none text-muted-foreground opacity-60 transition-opacity group-hover/identity:opacity-100" />
        </button>
      </HoverCardTrigger>
      <HoverCardContent
        align="start"
        side="top"
        sideOffset={8}
        collisionPadding={16}
        className={cn("w-auto min-w-[16rem] max-w-[min(820px,calc(100vw-24px))] rounded-xl border-border bg-popover p-3 text-popover-foreground shadow-lg", refs.length + mpns.length > 8 && "w-[min(820px,calc(100vw-24px))]")}
      >
        <p data-testid="material-full-name" className="max-h-40 overflow-y-auto whitespace-normal break-words text-sm font-semibold leading-5 text-foreground">{name || "未命名料件"}</p>
        <p data-testid="material-primary-vendor" className="truncate text-xs text-muted-foreground">
          {manufacturer || "未填廠商"} · 模組：<span className="text-foreground">{assemblyName || "未指定"}</span>
        </p>
        <p data-testid="material-identity-metrics" className="mt-1 font-mono text-[11px] text-muted-foreground">
          REF DES {refs.length} · MPN {mpns.length} · 數量 {qty}
        </p>

        {[
          ["REF DES", refs, "尚未設定 REF DES", "material-identity-ref-list"],
          ["MPN", mpns, "尚未設定 MPN", "material-identity-mpn-list"],
        ].map(([sectionLabel, values, emptyText, testId]) => (
          <section key={sectionLabel as string} data-testid={testId as string} className="mt-2 min-w-0 border-t border-border pt-2">
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{sectionLabel as string}</p>
            <ScrollArea className={cn((values as string[]).length > 30 && "h-56")}>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-x-3 rounded-md border border-border bg-background/40 px-1">
                {(values as string[]).length > 0 ? (values as string[]).map((value) => (
                  <li key={value} className="truncate border-b border-border/40 px-1 font-mono text-xs leading-6 text-foreground" title={value}>
                    {value}
                  </li>
                )) : (
                  <li className="px-2 text-xs leading-6 text-muted-foreground">{emptyText as string}</li>
                )}
              </ul>
            </ScrollArea>
          </section>
        ))}
      </HoverCardContent>
    </HoverCard>
  );
}

function MaterialFieldLabel({
  field,
  htmlFor,
  label,
  required = false,
}: {
  field: keyof typeof MATERIAL_FIELD_HELP;
  htmlFor?: string;
  label: string;
  required?: boolean;
}) {
  const help = MATERIAL_FIELD_HELP[field];

  return (
    <div className="flex items-center gap-1.5">
      <Label htmlFor={htmlFor} className="text-sm font-semibold text-foreground">
        {label}{required ? <span className="ml-0.5 text-destructive">*</span> : null}
      </Label>
      {/* HoverCard portals to the body, so the help never gets clipped by a scrolling dialog. */}
      <HoverCard openDelay={120} closeDelay={150}>
        <HoverCardTrigger asChild>
          <button
            type="button"
            aria-label={`${label}填寫說明`}
            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <CircleHelp className="h-4 w-4" />
          </button>
        </HoverCardTrigger>
        <HoverCardContent
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={16}
          className="z-[60] w-[24rem] max-w-[calc(100vw-24px)] rounded-xl border-border bg-popover px-4 py-3 text-popover-foreground shadow-lg"
        >
          <p className="text-base font-semibold text-foreground">{label}</p>
          <p className="mt-1.5 whitespace-normal text-sm leading-6 text-foreground/90">{MATERIAL_FIELD_PLAIN[field] ?? help.description}</p>
          <p className="mt-2 text-sm text-foreground/70">範例：{help.example}</p>
          {"header" in help && <p className="mt-1 text-sm text-foreground/70">Excel 欄名：{help.header}</p>}
        </HoverCardContent>
      </HoverCard>
    </div>
  );
}

const MATERIAL_COLUMN_FILTER_KEYS: Partial<Record<MaterialTableColumnKey, ColumnFilterKey>> = {
  name: "material", qty: "qty", refDes: "refDes", mpn: "mpn", manufacturer: "manufacturer", sourcingStatus: "sourcingStatus", virtual: "virtualAlternative", physical: "internal",
  partName: "partName", partSpec: "partSpec", schematicPart: "schematicPart", footprint: "footprint", phaseOut: "phaseOut", partUsage: "partUsage", actions: "trackingStatus",
};

// Row 5 of the CE workbook (the Chinese meaning) shown under each workbook column header.
const MATERIAL_TABLE_COLUMN_MEANING: Partial<Record<MaterialTableColumnKey, string>> = {
  ...Object.fromEntries(
    MATERIAL_TABLE_COLUMNS
      .filter((column) => column.ceHeader)
      .map((column) => [column.key, MATERIAL_CE_HELP_BY_HEADER.get(column.ceHeader)?.meaning ?? ""]),
  ),
  note: "共用紀錄 · 停打自動儲存",
};

const MATERIAL_TABLE_COLUMN_HELP: Partial<Record<MaterialTableColumnKey, string>> = {
  ...Object.fromEntries(
    MATERIAL_TABLE_COLUMNS
      .filter((column) => column.ceHeader)
      .map((column) => [column.key, `Excel 欄名：${column.ceHeader}\n${getMaterialCeFieldHelp(column.ceHeader).description}`]),
  ),
  item: "網站列號，依目前排序與分頁編號。",
  actions: "網站人工維護的狀態追蹤與資料更新，與 CE Excel 的供應／核准狀態、phase out 及零件狀態分開。",
  note: "網站內部自由紀錄；匯入 BOM 時不讀取，匯出時包含。",
};

function loadColumnWidths() {
  if (typeof window === "undefined") return DEFAULT_COLUMN_WIDTHS;

  try {
    // Older layouts had different column sets; anything that is not the current 19-column shape starts from defaults.
    const parsed = JSON.parse(window.sessionStorage.getItem(COLUMN_WIDTHS_SESSION_KEY) ?? "null");
    if (!Array.isArray(parsed) || parsed.length !== DEFAULT_COLUMN_WIDTHS.length) {
      return DEFAULT_COLUMN_WIDTHS;
    }

    return parsed.map((width, index) => Number.isFinite(width)
      ? Math.min(MAX_COLUMN_WIDTHS[index], Math.max(MIN_COLUMN_WIDTHS[index], Number(width)))
      : DEFAULT_COLUMN_WIDTHS[index]);
  } catch {
    return DEFAULT_COLUMN_WIDTHS;
  }
}

function toWorkbookRecord(record: MaterialWorkbookRecord): MaterialWorkbookRecord {
  return {
    id: record.id,
    sourceGroupKey: record.sourceGroupKey,
    sourceRow: record.sourceRow,
    isGroupStart: record.isGroupStart,
    sectionName: record.sectionName,
    assemblyName: record.assemblyName,
    level: record.level,
    name: record.name,
    qty: record.qty,
    refDes: record.refDes,
    manufacturerPartNumber: record.manufacturerPartNumber,
    manufacturerPartNumberAlt: record.manufacturerPartNumberAlt,
    virtualAlternative: record.virtualAlternative ?? "",
    trackingStatus: record.trackingStatus ?? "",
    trackingHistory: record.trackingHistory ?? [],
    trackingNote: record.trackingNote ?? "",
    requestTicket: record.requestTicket ?? "",
    requestUrl: record.requestUrl ?? "",
    ...(typeof record.applicationRequired === "boolean" ? { applicationRequired: record.applicationRequired } : {}),
    manufacturer: record.manufacturer,
    sourcingStatus: record.sourcingStatus,
    partUsageStatus: record.partUsageStatus ?? "",
    specDocument: record.specDocument,
    specDocuments: record.specDocuments,
    requestOwnerId: record.requestOwnerId,
    requestOwnerName: record.requestOwnerName,
    note: record.note ?? "",
    ...(record.pendingCategory ? { pendingCategory: record.pendingCategory } : {}),
    ...(Object.prototype.hasOwnProperty.call(record, "phaseOutStatus") ? { phaseOutStatus: record.phaseOutStatus ?? "" } : {}),
    ...(Object.prototype.hasOwnProperty.call(record, "symbolStatus") ? { symbolStatus: record.symbolStatus ?? "" } : {}),
    refGroup: record.refGroup,
    lv: record.lv,
    remark: record.remark,
    partNumber: record.partNumber,
    partName: record.partName,
    partSpec: record.partSpec,
    schematicPart: record.schematicPart,
    pcbFootprint: record.pcbFootprint,
  };
}

function createRecordTemplate(group?: MaterialGroup): MaterialWorkbookRecord {
  const id = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    id,
    sourceGroupKey: group?.primaryRecord.sourceGroupKey ?? id,
    isGroupStart: !group,
    sectionName: group?.sectionName ?? "",
    assemblyName: group?.assemblyName ?? "",
    level: 2,
    name: group?.name ?? "",
    qty: group?.qty ?? 1,
    refDes: group?.primaryRecord.refDes ?? "",
    manufacturerPartNumber: "",
    manufacturerPartNumberAlt: "",
    virtualAlternative: "",
    trackingStatus: "",
    trackingHistory: [],
    trackingNote: "",
    requestTicket: "",
    requestUrl: "",
    manufacturer: "",
    sourcingStatus: "",
    partUsageStatus: "",
    phaseOutStatus: "",
    refGroup: group?.displayRef ?? "",
    lv: "",
    remark: "",
    partNumber: "",
    partName: group?.partName ?? "",
    partSpec: group?.partSpec ?? "",
    schematicPart: group?.schematicPart ?? "",
    pcbFootprint: group?.footprint ?? "",
    note: "",
  };
}

function loadSavedChanges(): SavedMaterialChanges {
  if (typeof window === "undefined") return { added: [], updated: {} };

  try {
    const stored = window.localStorage.getItem(LOCAL_CHANGES_KEY);
    if (!stored) return { added: [], updated: {} };
    const parsed = JSON.parse(stored) as SavedMaterialChanges;
    return {
      added: Array.isArray(parsed.added) ? parsed.added : [],
      updated: parsed.updated && typeof parsed.updated === "object" ? parsed.updated : {},
    };
  } catch {
    return { added: [], updated: {} };
  }
}

function createDefaultBomWorkspace(): BomWorkspace {
  // The former bundled BOM was real business data. An empty directory must not
  // import it or persist a replacement over shared work. Keep legacy local
  // additions/edits recoverable in the UI without changing their stored copy.
  const savedChanges = loadSavedChanges();
  const records = [...new Map([
    ...savedChanges.added,
    ...Object.values(savedChanges.updated),
  ].filter((record) => record && typeof record === "object" && typeof record.id === "string" && record.id)
    .map((record) => [record.id, record])).values()];
  const payload: MaterialWorkbookPayload = {
    sourceFile: records.length > 0 ? "本機保留的 BOM 修改" : "尚未匯入 BOM",
    sheetName: "",
    generatedAt: new Date(0).toISOString(),
    recordCount: records.length,
    records,
  };

  return {
    id: DEFAULT_BOM_ID,
    name: payload.sourceFile,
    payload,
    tableColorTheme: DEFAULT_BOM_TABLE_COLOR_THEME,
    updatedAt: payload.generatedAt,
  };
}

function createBomId(fileName: string) {
  const normalizedFileName = fileName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "bom";

  return `bom:${normalizedFileName}`;
}

function isImportedTrackingEntry(entry: MaterialTrackingHistoryEntry) {
  return entry.id.startsWith("imported-tracking-");
}

function mergeTrackingHistories(
  existingHistory: MaterialTrackingHistoryEntry[] = [],
  importedHistory: MaterialTrackingHistoryEntry[] = []
) {
  const existingById = new Map(existingHistory.map((entry) => [entry.id, entry]));
  const importedIds = new Set(importedHistory.map((entry) => entry.id));
  const importedEntries = importedHistory.map((entry) => {
    const existingEntry = existingById.get(entry.id) as (MaterialTrackingHistoryEntry & { virtualPartNumber?: string }) | undefined;
    const { virtualPartNumber: _legacyVirtualPartNumber, ...safeExistingEntry } = existingEntry ?? {};
    return { ...safeExistingEntry, ...entry };
  });
  const preservedExistingEntries = existingHistory.filter((entry) =>
    !importedIds.has(entry.id) && !isImportedTrackingEntry(entry)
  );

  return [...importedEntries, ...preservedExistingEntries];
}

function hasTrackingContent(entry: MaterialTrackingHistoryEntry) {
  return [
    entry.status,
    entry.note,
    entry.requestInfo,
    entry.requestTicket,
    entry.requestUrl,
  ].some((value) => String(value ?? "").trim().length > 0);
}

function hasImportedTrackingData(record: Pick<MaterialWorkbookRecord, "trackingStatus" | "trackingHistory">) {
  return Boolean(
    record.trackingStatus?.trim()
      || (record.trackingHistory ?? []).some(hasTrackingContent)
  );
}

function getBestTrackingRecord(records: MaterialRecord[], fallback: MaterialRecord) {
  return records.find((record) =>
    record.trackingStatus?.trim()
      || (record.trackingHistory ?? []).some(hasTrackingContent)
  ) ?? fallback;
}

function loadActiveBomId() {
  if (typeof window === "undefined") return DEFAULT_BOM_ID;
  return window.localStorage.getItem(ACTIVE_BOM_KEY) || DEFAULT_BOM_ID;
}

/**
 * Whether the BOM this browser shows was its board's current version when it was picked (so it follows a change of
 * current version made on another computer), or an older version opened on purpose with 檢視 (it stays). Absent: follows.
 */
const ACTIVE_BOM_FOLLOWS_CURRENT_KEY = "station-status-hub:active-material-bom-follows-current:v1";
function loadActiveBomFollowsCurrent() {
  try { return typeof window === "undefined" || window.localStorage.getItem(ACTIVE_BOM_FOLLOWS_CURRENT_KEY) !== "0"; } catch { return true; }
}
function saveActiveBomFollowsCurrent(follows: boolean) {
  try { window.localStorage.setItem(ACTIVE_BOM_FOLLOWS_CURRENT_KEY, follows ? "1" : "0"); } catch { /* storage unavailable */ }
}

function loadHiddenColumns(): MaterialTableColumnKey[] {
  if (typeof window === "undefined") return [];
  try {
    return normalizeHiddenMaterialColumns(JSON.parse(window.localStorage.getItem(HIDDEN_COLUMNS_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

function getBomWorkspaceRecordRangeKey(workspaces: BomWorkspace[], workspaceId: string) {
  const workspace = workspaces.find((candidate) => candidate.id === workspaceId);
  if (!workspace) return "";

  const hasAllRecords = workspace.isLoaded !== false
    && workspace.payload.records.length >= workspace.payload.recordCount;
  if (hasAllRecords) return `${workspaceId}:full`;
  return workspace.payload.records.length > 0 ? `${workspaceId}:preview` : "";
}

function getGroupItemValue(group: MaterialGroup, fallbackIndex: number) {
  void group;
  return fallbackIndex;
}

function mergeImportedWorkspace(existingWorkspace: BomWorkspace | undefined, workspaceId: string, payload: MaterialWorkbookPayload): BomWorkspace {
  const existingRecords = new Map((existingWorkspace?.payload.records ?? []).map((record) => [record.id, record]));
  const importedRecordIds = new Set<string>();
  const mergedRecords: MaterialWorkbookRecord[] = payload.records.map((record) => {
    importedRecordIds.add(record.id);
    const existingRecord = existingRecords.get(record.id);
    const importedHasTrackingData = hasImportedTrackingData(record);
    const existingHadImportedTracking = (existingRecord?.trackingHistory ?? []).some(isImportedTrackingEntry);
    const mergedTrackingHistory = mergeTrackingHistories(existingRecord?.trackingHistory, record.trackingHistory);
    const latestMergedTrackingEntry = getLatestTrackingEntry({
      trackingHistory: mergedTrackingHistory,
      trackingStatus: "",
      trackingNote: "",
      requestTicket: "",
      requestUrl: "",
    });

    return {
      ...existingRecord,
      ...record,
      // For same-file uploads, TX should reflect the latest Excel exactly, including clearing old values.
      virtualAlternative: record.virtualAlternative?.trim() ?? "",
      trackingStatus: importedHasTrackingData
        ? (record.trackingStatus?.trim() || "新增追蹤")
        : latestMergedTrackingEntry?.status?.trim()
          || (existingHadImportedTracking ? "" : existingRecord?.trackingStatus?.trim() || "")
          || "",
      trackingHistory: mergedTrackingHistory,
      trackingNote: record.trackingNote?.trim()
        ? record.trackingNote
        : latestMergedTrackingEntry?.note?.trim()
          || (existingHadImportedTracking ? "" : existingRecord?.trackingNote ?? ""),
      requestTicket: record.requestTicket?.trim()
        ? record.requestTicket
        : latestMergedTrackingEntry?.requestTicket?.trim()
          || (existingHadImportedTracking ? "" : existingRecord?.requestTicket ?? ""),
      requestUrl: record.requestUrl?.trim()
        ? record.requestUrl
        : latestMergedTrackingEntry?.requestUrl?.trim()
          || (existingHadImportedTracking ? "" : existingRecord?.requestUrl ?? ""),
      remark: record.remark?.trim()
        ? record.remark
        : existingRecord?.remark ?? "",
    };
  });
  const preservedManualRecords = (existingWorkspace?.payload.records ?? []).filter((record) =>
    record.id.startsWith("manual-") && !importedRecordIds.has(record.id)
  );
  const records = mergedRecords.concat(preservedManualRecords);

  return {
    id: workspaceId,
    name: payload.sourceFile,
    payload: {
      ...payload,
      records,
      recordCount: records.length,
    },
    pageTracker: existingWorkspace?.pageTracker,
    tableColorTheme: existingWorkspace?.tableColorTheme,
    updatedAt: new Date().toISOString(),
  };
}

function isPrimaryInternalPart(record: MaterialRecord) {
  return isPreferredInternalPartNumber(record.partNumber);
}

function getUniqueMpnCountForRecords(records: MaterialRecord[]) {
  return new Set(
    records
      .flatMap((record) => record.mpnCandidates)
      .map((mpn) => mpn.trim().toLowerCase())
      .filter(Boolean),
  ).size;
}

function getUniqueMpnCount(group: MaterialGroup) {
  return getUniqueMpnCountForRecords(group.records);
}

function getBestVirtualAlternativeRecord(records: MaterialRecord[], fallback: MaterialRecord | null) {
  return records.find((record) => record.virtualAlternative?.trim()) ?? fallback;
}

function splitRefDesignators(...values: string[]) {
  return Array.from(new Set(
    values
      .flatMap((value) => String(value ?? "")
        .split(/[\s,，、;；\n\r\t]+/g)
        .map((item) => item.trim())
        .filter(Boolean))
  ));
}

function hasNoAlternative(group: MaterialGroup) {
  return getUniqueMpnCount(group) <= 1;
}

function requiresApplication(group: MaterialGroup) {
  return group.requiresApplication;
}

function getDisplayMpn(record: MaterialRecord) {
  return record.manufacturerPartNumber || record.manufacturerPartNumberAlt || "";
}

function getGroupColumnValues(group: MaterialGroup, key: ColumnFilterKey) {
  switch (key) {
    case "material":
      return [
        group.displayRef,
        group.name,
        group.assemblyName,
        ...group.manufacturers,
      ];
    case "refDes":
      return group.records.flatMap((record) => {
        const splitRefs = splitRefDesignators(record.refDes);
        return splitRefs.length > 0
          ? splitRefs
          : splitRefDesignators(record.refGroup, group.displayRef);
      });
    case "mpn":
      return group.records.flatMap((record) => [record.manufacturerPartNumber, record.manufacturerPartNumberAlt]);
    case "internal":
      return group.records.map((record) => record.partNumber);
    case "virtualAlternative":
      return group.records.map((record) => record.virtualAlternative ?? "");
    case "trackingStatus": {
      return group.records.flatMap((record) => {
        const latestEntry = getLatestTrackingEntry(record);
        return [
          getTrackingWorkflowStatus(record),
          latestEntry?.note ?? "",
          latestEntry?.createdBy ?? "",
          latestEntry?.requestInfo ?? "",
        ];
      });
    }
    default:
      return [];
  }
}

function getRecordColumnValues(record: MaterialRecord, group: MaterialGroup, key: ColumnFilterKey) {
  switch (key) {
    case "material":
      return [
        group.displayRef,
        group.name,
        group.assemblyName,
        record.manufacturer,
        record.refDes,
        record.refGroup,
      ];
    case "refDes":
      return splitRefDesignators(record.refDes).length > 0
        ? splitRefDesignators(record.refDes)
        : splitRefDesignators(record.refGroup, group.displayRef);
    case "mpn":
      return [record.manufacturerPartNumber, record.manufacturerPartNumberAlt];
    // 實體料號 only: Schematic_Part and PCB_Footprint have their own filters, and mixing them in made
    // a blank footprint match "實體料號 is blank" on rows that do have a PEGA P/N.
    case "internal":
      return [record.partNumber];
    case "virtualAlternative":
      return [record.virtualAlternative ?? ""];
    case "qty":
      return [String(group.qty ?? "")];
    case "manufacturer":
      return [record.manufacturer];
    case "sourcingStatus":
      return [record.sourcingStatus];
    case "partName":
      return [record.partName];
    case "partSpec":
      return [record.partSpec];
    case "schematicPart":
      return [record.schematicPart];
    case "footprint":
      return [record.pcbFootprint];
    case "phaseOut":
      return [record.phaseOutStatus ?? ""];
    case "partUsage":
      return [record.partUsageStatus ?? ""];
    case "trackingStatus": {
      const latestTrackingEntry = getLatestTrackingEntry(record);
      const values = [
        getTrackingWorkflowStatus(record),
        latestTrackingEntry?.note ?? "",
        latestTrackingEntry?.createdBy ?? "",
        latestTrackingEntry?.requestInfo ?? "",
      ];

      return values;
    }
    default:
      return [];
  }
}

function formatTimestamp(value: string) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;

  return parsed.toLocaleString("zh-TW", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function isExternalUrl(value: string) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function formatRelativeTimestamp(value: string) {
  const parsed = new Date(value).getTime();
  if (!Number.isFinite(parsed)) return value;

  const diffMs = Date.now() - parsed;
  const diffMinutes = Math.max(0, Math.floor(diffMs / 60000));

  if (diffMinutes < 1) return "剛剛更新";
  if (diffMinutes < 60) return `${diffMinutes} 分鐘前`;

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours} 小時前`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays} 天前`;

  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `${diffMonths} 個月前`;

  const diffYears = Math.floor(diffMonths / 12);
  return `${diffYears} 年前`;
}

function getCollaborationStatusMeta(status: CollaborationStatus) {
  switch (status) {
    case "remote":
      return {
        label: "多人共享已啟用",
        description: "目前正在使用共用雲端 BOM，其他電腦新增的 BOM 也會同步出現。",
        badgeClassName: "border-emerald-400/30 bg-emerald-400/10 text-emerald-100",
        dotClassName: "bg-emerald-300",
        bannerClassName: "",
        bannerText: "",
      };
    case "recovery":
      return {
        label: "唯讀恢復模式",
        description: "目前不是多人同步，只能查看恢復資料；上傳與編輯會被鎖住。",
        badgeClassName: "border-amber-400/30 bg-amber-400/10 text-amber-100",
        dotClassName: "bg-amber-300",
        bannerClassName: "border-amber-400/30 bg-amber-400/10 text-amber-100",
        bannerText: "目前是唯讀恢復模式，還不是多人同步。請先把 Supabase migration `20260702094500_4a79e28e-90e1-48d2-9487-f78e49b0d90a.sql` 套到正式資料庫。",
      };
    case "reconnecting":
      return {
        label: "重新連線中",
        description: "正在背景重新連接共用雲端 BOM，畫面不會重新整理。",
        badgeClassName: "border-sky-400/30 bg-sky-400/10 text-sky-100",
        dotClassName: "bg-sky-300",
        bannerClassName: "border-sky-400/30 bg-sky-500/10 text-sky-100",
        bannerText: "正在重新讀取共用 BOM；目前畫面與已載入資料會保留，不會重新整理整頁。",
      };
    case "error":
      return {
        label: "雲端同步暫時中斷",
        description: "共用 BOM 暫時無法連線；已載入資料會保留，系統會背景重試。",
        badgeClassName: "border-rose-400/30 bg-rose-400/10 text-rose-100",
        dotClassName: "bg-rose-300",
        bannerClassName: "border-rose-400/30 bg-rose-400/10 text-rose-100",
        bannerText: "目前已載入的 BOM 仍會保留；系統會在背景重試，也可按「重新連線」，不需要重新整理頁面。",
      };
    default:
      return {
        label: "檢查共享狀態中",
        description: "系統正在確認是否連上共用雲端 BOM，完成前先不要判斷是否可多人共享。",
        badgeClassName: "border-sky-400/30 bg-sky-400/10 text-sky-100",
        dotClassName: "bg-sky-300",
        bannerClassName: "border-sky-400/30 bg-sky-400/10 text-sky-100",
        bannerText: "系統正在檢查共用 BOM 是否可用，確認完成前會暫時鎖住需要多人同步的操作。",
      };
  }
}

function getTrackingStatusTone(status: string) {
  return materialTrackingStatusTone(status);
}

function getTrackingStatusCardTone(status: string) {
  const tone = materialTrackingStatusPresentation(status);
  return { wrapper: tone.surface, icon: tone.text };
}


function createCachedColumnValues(values: string[]): CachedColumnValues {
  const raw = uniqueNormalizedValues(values);

  return {
    raw,
    searchable: raw.map(normalizeMaterialSearchText).join(" "),
  };
}

function inferFilterOptionTone(value: string): ExcelFilterTone {
  const normalized = value.trim().toLowerCase();

  if (!normalized) return "slate";
  if (["完成", "已完成", "ok", "approved", "結案", "可用", "已建"].some((keyword) => normalized.includes(keyword.toLowerCase()))) {
    return "emerald";
  }
  if (["風險", "缺料", "阻塞", "blocked", "失敗"].some((keyword) => normalized.includes(keyword.toLowerCase()))) {
    return "rose";
  }
  if (["無狀態", "新增追蹤", "待", "申請", "確認", "追蹤", "pending"].some((keyword) => normalized.includes(keyword.toLowerCase()))) {
    return "slate";
  }
  if (["處理中", "追蹤", "進行", "progress"].some((keyword) => normalized.includes(keyword.toLowerCase()))) {
    return "amber";
  }

  return "slate";
}

function getTrackingStatusDisplayLabel(status: string) {
  return normalizeMaterialTrackingStatus(status);
}

function buildExcelFilterOptions(valueGroups: string[][]) {
  const counter = new Map<string, number>();

  valueGroups.forEach((values) => {
    uniqueNormalizedValues(values).forEach((value) => {
      counter.set(value, (counter.get(value) ?? 0) + 1);
    });
  });

  return Array.from(counter.entries())
    .sort((left, right) => left[0].localeCompare(right[0], undefined, { numeric: true }))
    .map(([value, count]) => ({
      label: value,
      value,
      count,
      keywords: value,
      tone: inferFilterOptionTone(value),
    }));
}

function normalizeTrackingWorkflowStatus(status: string) {
  return normalizeMaterialTrackingStatus(status);
}

function getTrackingWorkflowStatus(record: MaterialRecord) {
  const latestEntry = getLatestTrackingEntry(record);
  const workflowStatus = normalizeTrackingWorkflowStatus(latestEntry?.status || record.trackingStatus || "");
  const hasImportedStatusContent = Boolean(
    latestEntry?.note?.trim()
      || latestEntry?.createdBy?.trim()
      || latestEntry?.requestInfo?.trim()
  );

  return !(latestEntry?.status || record.trackingStatus)?.trim() && hasImportedStatusContent ? "處理中" : workflowStatus;
}

function normalizeRequestUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";

  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[\w.-]+\.[a-z]{2,}(?:[/?#].*)?$/i.test(trimmed)) return `https://${trimmed}`;

  return "";
}

function getTrackingRequestMeta(record: Pick<MaterialWorkbookRecord, "trackingHistory" | "trackingStatus" | "trackingNote" | "requestTicket" | "requestUrl">) {
  const latestEntry = getLatestTrackingEntry(record);
  const importedRequestInfo = latestEntry?.requestInfo?.trim() || "";
  const rawUrl = latestEntry?.requestUrl?.trim()
    || record.requestUrl?.trim()
    || (isExternalUrl(importedRequestInfo) ? importedRequestInfo : "");
  const ticket = latestEntry?.requestTicket?.trim()
    || record.requestTicket?.trim()
    || (isExternalUrl(importedRequestInfo) ? rawUrl : importedRequestInfo);
  const url = normalizeRequestUrl(rawUrl || (isExternalUrl(importedRequestInfo) ? importedRequestInfo : ""));

  return {
    ticket,
    url,
  };
}

function hasTrackingActivity(record: Pick<MaterialWorkbookRecord, "trackingHistory" | "trackingStatus" | "trackingNote" | "requestTicket" | "requestUrl">) {
  const latestEntry = getLatestTrackingEntry(record);
  return Boolean(
    (record.trackingHistory?.length ?? 0) > 0
    || record.trackingStatus?.trim()
    || record.trackingNote?.trim()
    || record.requestTicket?.trim()
    || record.requestUrl?.trim()
    || latestEntry?.note?.trim()
    || latestEntry?.requestInfo?.trim()
  );
}

function toBomWorkspaceProject(project: { id: string; name: string } | null | undefined): BomWorkspaceProject | undefined {
  if (!project?.id) return undefined;
  return { projectId: project.id, projectName: project.name, updatedAt: new Date().toISOString() };
}

function workspaceHasTrackingActivity(workspace: BomWorkspace) {
  return workspace.payload.records.some((record) => hasTrackingActivity(record));
}

function buildTrackingStatusFilterOptions(valueGroups: string[][]) {
  const counter = new Map<string, number>(MATERIAL_TRACKING_STATUS_OPTIONS.map((status) => [status, 0]));

  valueGroups.forEach((values) => {
    const status = normalizeTrackingWorkflowStatus(values[0] ?? "");
    counter.set(status, (counter.get(status) ?? 0) + 1);
  });

  return [...counter.keys()]
    .filter((status) => (counter.get(status) ?? 0) > 0)
    .map((status) => ({
      label: getTrackingStatusDisplayLabel(status),
      value: status,
      count: counter.get(status) ?? 0,
      keywords: `${status} ${getTrackingStatusDisplayLabel(status)}`,
      tone: inferFilterOptionTone(status),
    }));
}

function matchesRecordColumnFilters(
  record: MaterialRecord,
  group: MaterialGroup,
  filters: MaterialColumnFilters,
  ignoredKey?: ColumnFilterKey,
) {
  const keys = Object.keys(filters) as ColumnFilterKey[];

  return keys.every((key) => {
    if (key === ignoredKey) return true;
    const candidateValues = getRecordColumnValues(record, group, key);

    return matchesExcelFilter(filters[key], candidateValues);
  });
}

function matchesColumnFilters(
  group: MaterialGroup,
  filters: MaterialColumnFilters,
  ignoredKey?: ColumnFilterKey,
) {
  return group.records.some((record) =>
    matchesRecordColumnFilters(record, group, filters, ignoredKey)
  );
}

function ResizableHeader({
  children,
  columnLabel,
  width,
  minWidth,
  maxWidth,
  resizable = true,
  onResize,
  className,
  sortDirection,
  onHide,
  onOpenColumnSettings,
  columnKey,
}: {
  children: ReactNode;
  columnLabel: string;
  columnKey?: string;
  width: number;
  minWidth: number;
  maxWidth: number;
  resizable?: boolean;
  onResize: (width: number) => void;
  className?: string;
  sortDirection?: "asc" | "desc";
  onHide?: () => void;
  onOpenColumnSettings: () => void;
}) {
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startX: event.clientX, startWidth: width };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current) return;
    const nextWidth = dragRef.current.startWidth + event.clientX - dragRef.current.startX;
    onResize(Math.min(maxWidth, Math.max(minWidth, nextWidth)));
  };

  const stopDragging = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <th
          scope="col"
          tabIndex={0}
          aria-sort={sortDirection ? sortDirection === "asc" ? "ascending" : "descending" : undefined}
          data-material-column={columnKey}
          className={cn("relative border-r border-blue-300/20 px-2 py-2", className)}
          style={{ width, minWidth, maxWidth: width }}
        >
          {children}
          {resizable && <button
            type="button"
            aria-label="拖曳調整欄寬"
            title="拖曳調整欄寬"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={stopDragging}
            onPointerCancel={stopDragging}
            className="absolute inset-y-0 right-0 z-30 w-2 touch-none cursor-col-resize border-r-2 border-transparent hover:border-cyan-300 active:border-cyan-200"
          />}
        </th>
      </ContextMenuTrigger>
      <ContextMenuContent aria-label={`${columnLabel} 欄位操作`} className="w-56">
        <ContextMenuLabel className="truncate text-primary">{columnLabel}</ContextMenuLabel>
        <ContextMenuItem disabled={!onHide} onSelect={onHide}>
          <EyeOff className="mr-2 h-4 w-4" aria-hidden="true" />隱藏此欄位{!onHide && <span className="ml-auto text-xs">固定欄位</span>}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={onOpenColumnSettings}><Columns3 className="mr-2 h-4 w-4" aria-hidden="true" />欄位設定</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function VirtualAlternativeValue({ value, onCopy }: { value: string; onCopy: (value: string) => void }) {
  if (!value.trim()) return <span className="block text-[13px] text-muted-foreground/70" title="虛擬料號：未提供">未提供</span>;
  return (
    <button type="button" onClick={() => onCopy(value)} aria-label={`複製虛擬料號：${value}`} title={`複製虛擬料號：${value}`} className="group flex w-full min-w-0 items-center gap-1.5 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="min-w-0 truncate font-mono text-[13px] font-semibold leading-5 text-primary">{value}</span>
      <Copy className="material-copy-icon h-3.5 w-3.5 flex-none text-primary opacity-60 group-hover:opacity-100" aria-hidden="true" />
    </button>
  );
}

function TrackingHistoryCell({
  record,
  onOpen,
  onEdit,
  embedded = false,
}: {
  record: MaterialRecord;
  onOpen: (record: MaterialRecord) => void;
  onEdit?: (record: MaterialRecord) => void;
  /** Compact table controls keep status/history and editing as separate buttons. */
  embedded?: boolean;
}) {
  const latestEntry = getLatestTrackingEntry(record);
  const requestMeta = getTrackingRequestMeta(record);
  const workflowStatus = getTrackingWorkflowStatus(record);
  const cardTone = getTrackingStatusCardTone(workflowStatus);
  const historyCount = record.trackingHistory?.length
    ? record.trackingHistory.length
    : latestEntry
      ? 1
      : 0;
  const statusLabel = getTrackingStatusDisplayLabel(workflowStatus);
  const summary = latestEntry?.note || (latestEntry ? `${historyCount} 筆紀錄` : "建立第一筆追蹤");
  const tooltip = [
    `${statusLabel} · ${historyCount} 筆${latestEntry?.createdAt ? ` · ${formatTimestamp(latestEntry.createdAt)}` : ""}`,
    latestEntry?.note ?? (embedded && !latestEntry ? summary : ""),
    embedded && requestMeta.ticket ? `單號 ${requestMeta.ticket}` : "",
  ].filter(Boolean).join("\n");

  if (embedded) return (
    <div data-testid="tracking-history-cell" className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-stretch gap-1.5">
      <Button type="button" variant="outline" data-testid="material-status-button" onClick={() => onOpen(record)}
        aria-label={`${record.manufacturerPartNumber || record.name}，${statusLabel}，查看追蹤紀錄（${historyCount} 筆）`}
        title={tooltip} className={cn("h-9 min-h-[36px] min-w-0 rounded-md px-2 text-xs font-semibold", materialTrackingStatusTone(workflowStatus))}>
        <span className="truncate">{statusLabel}</span>
      </Button>
      <Button type="button" data-testid="material-edit-button" onClick={() => (onEdit ?? onOpen)(record)}
        aria-label={`編輯料件 ${record.manufacturerPartNumber || record.name}`} className="material-row-edit h-9 min-h-[36px] rounded-md px-2.5 text-xs font-semibold">
        <Pencil aria-hidden="true" className="size-3.5" />編輯
      </Button>
    </div>
  );

  return (
    <button
      type="button"
      data-testid="tracking-history-cell"
      onClick={() => onOpen(record)}
      className={cn(
        "group flex min-h-[40px] w-full items-center gap-2 px-2 py-1 text-left transition-colors",
        embedded ? "rounded-none border-0" : "rounded-lg border",
        cardTone.wrapper,
      )}
      title={tooltip}
      aria-label={embedded ? `${record.manufacturerPartNumber || record.name}，${statusLabel}，追蹤與更新料件（${historyCount} 筆）` : undefined}
    >
      <span className={cn(CHIP_BASE, embedded ? "min-w-0 max-w-full truncate" : "flex-none", getTrackingStatusTone(workflowStatus))}>
        {statusLabel}
      </span>

      {!embedded && (
        <span className={cn("min-w-0 flex-1 truncate text-xs", latestEntry?.note ? "text-foreground" : "text-muted-foreground")}>
          {summary}
        </span>
      )}
      {requestMeta.ticket && !embedded && (
        requestMeta.url ? (
          <a
            href={requestMeta.url}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => event.stopPropagation()}
            className={cn(CHIP_BASE, "max-w-20 flex-none hover:bg-warning/25", CHIP_TONES.warning)}
            title={`${requestMeta.ticket} · ${requestMeta.url}`}
          >
            {requestMeta.ticket}
          </a>
        ) : (
          <span className={cn(CHIP_BASE, "max-w-20 flex-none", CHIP_TONES.warning)} title={requestMeta.ticket}>
            {requestMeta.ticket}
          </span>
        )
      )}
      {!embedded && <History className={cn("h-3.5 w-3.5 flex-none opacity-70 transition-opacity group-hover:opacity-100", cardTone.icon)} />}
    </button>
  );
}


function PhaseOutStatus({ record }: { record: MaterialRecord }) {
  const value = getMaterialSourceValue(record.phaseOutStatus);
  return <span data-testid="material-phase-out-status" className={cn("block truncate leading-5", value === "未提供" ? "text-[13px] text-muted-foreground/70" : "text-xs font-semibold text-foreground")} title={`phase out（零件狀態）：${value}`}>{value}</span>;
}

function MaterialSourceText({ value, label, mono = false, chip = false }: { value: string | number | null | undefined; label: string; mono?: boolean; chip?: boolean }) {
  const text = getMaterialSourceValue(value == null ? "" : String(value));
  const missing = text === "未提供";
  if (chip && !missing && !/^approved$/i.test(text)) {
    return <span className={cn(CHIP_BASE, CHIP_TONES.neutral)} title={`${label}：${text}`}>{text}</span>;
  }
  return (
    <span
      className={cn("block truncate text-[13px] leading-5", mono && "font-mono", missing ? "text-muted-foreground/70" : "text-foreground")}
      title={`${label}：${text}`}
    >
      {text}
    </span>
  );
}

function PartUsageStatus({ record }: { record: MaterialRecord }) {
  const text = getMaterialSourceValue(record.partUsageStatus);
  if (text === "未提供") return <span className="block truncate text-[13px] leading-5 text-muted-foreground/70" title="零件狀態：未提供">未提供</span>;
  return (
    <span
      className={cn(CHIP_BASE, record.isRisk ? CHIP_TONES.danger : CHIP_TONES.neutral)}
      title={record.partUsageStatusSource === "legacy-tracking" ? `零件狀態（由舊格式的料號追蹤欄帶入）：${text}` : `零件狀態：${text}`}
    >
      {text}
    </span>
  );
}

function PartUsageSummary({ records }: { records: MaterialRecord[] }) {
  const statuses = [...new Set(records.map(record => record.partUsageStatus?.trim()).filter(Boolean))];
  if (!statuses.length) return null;
  const risk = records.some(record => record.isRisk);
  return (
    <span
      data-testid="material-part-usage-summary"
      className={cn(CHIP_BASE, "max-w-[9rem] flex-none", risk ? CHIP_TONES.danger : CHIP_TONES.neutral)}
      title={`零件狀態：${statuses.join("；")}`}
    >
      {statuses.join("；")}
    </span>
  );
}

function ActionPill({ record }: { record: MaterialRecord }) {
  const tone = record.isReady ? CHIP_TONES.success : record.isPending ? CHIP_TONES.warning : CHIP_TONES.neutral;
  return (
    <span className={cn(CHIP_BASE, tone)} title={getActionLabel(record.actionKind)}>
      {getActionLabel(record.actionKind)}
    </span>
  );
}

const STALE_PENDING_MS = 3 * 24 * 60 * 60 * 1000;

/** Latest change on any record of the group: a saved edit or a tracking entry. Zero when nothing is dated. */
function getPendingGroupUpdatedAt(group: MaterialGroup, recordMeta?: Record<string, BomRecordSyncMeta>) {
  let latest = 0;
  for (const record of group.records) {
    for (const value of [recordMeta?.[record.id]?.updatedAt, ...(record.trackingHistory ?? []).map((entry) => entry.createdAt)]) {
      const time = value ? new Date(value).getTime() : 0;
      if (Number.isFinite(time) && time > latest) latest = time;
    }
  }
  return latest;
}

const DEFAULT_VENDOR_MAIL_MESSAGE = "<p>您好，以下料件需要申請料號／取得建料資料（規格書、Symbol、Footprint），再麻煩協助提供，謝謝。</p>";
const VENDOR_MAIL_SIGNATURE_KEY = "station-status-hub:material-mail-signature:v1";
const VENDOR_MAIL_MESSAGE_KEY = "station-status-hub:material-mail-message:v1";
const VENDOR_MAIL_CONTENT_KEY = 'station-status-hub:material-mail-content:v2';
const VENDOR_MAIL_SUBJECT_KEY = 'station-status-hub:material-mail-subject:v2';

function loadStoredHtml(key: string, fallback: string) {
  if (typeof window === "undefined") return fallback;
  try {
    return window.localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function storeHtml(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch { /* storage unavailable */ }
}


export function PendingMailDialog({
  groups,
  open,
  workspaceName,
  exportedBy,
  onOpenChange,
}: {
  groups: MaterialGroup[];
  open: boolean;
  workspaceName: string;
  exportedBy: string;
  onOpenChange: (open: boolean) => void;
}) {
  const [contentHtml, setContentHtml] = useState(() => loadStoredHtml(VENDOR_MAIL_CONTENT_KEY, `${loadStoredHtml(VENDOR_MAIL_MESSAGE_KEY, DEFAULT_VENDOR_MAIL_MESSAGE)}<p>${VENDOR_MAIL_ITEMS_TOKEN}</p>${loadStoredHtml(VENDOR_MAIL_SIGNATURE_KEY, '')}`));
  const [subjectFormat, setSubjectFormat] = useState(() => loadStoredHtml(VENDOR_MAIL_SUBJECT_KEY, DEFAULT_VENDOR_MAIL_SUBJECT));
  const contentRef = useRef<VendorMailEditorHandle>(null);
  const [editorBusy, setEditorBusy] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [contactsOpen, setContactsOpen] = useState(false);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [subjectOverrides, setSubjectOverrides] = useState<Record<string, string>>({});
  const [recipientOverrides, setRecipientOverrides] = useState<Record<string, { to: string; cc: string }>>({});
  const { toast } = useToast();
  const book = useVendorContacts(open);
  const companyBook = useCompanySuppliers(open);
  const generatedSections = useMemo(() => buildVendorMailSections(groups, workspaceName, subjectFormat), [groups, workspaceName, subjectFormat]);
  const subjectKey = (vendor: string) => `${book.ownerId ?? "signed-out"}\0${workspaceName}\0${vendor}`;
  const sections = generatedSections.map((section) => {
    const recipients = getVendorRecipients(book.contacts, section.vendor);
    const companyRecipients = getCompanyRecipients(companyBook.contacts, section.vendor);
    const overrides = recipientOverrides[subjectKey(section.vendor)];
    const to = overrides?.to ?? [...new Set(supplierEmails(`${companyRecipients.to}; ${recipients.to}`))].join('; ');
    const cc = overrides?.cc ?? [...new Set(supplierEmails(`${companyRecipients.cc}; ${recipients.cc}`))].filter(email => !supplierEmails(to).includes(email)).join('; ');
    return {
      ...section,
      subject: subjectOverrides[subjectKey(section.vendor)] ?? section.subject,
      to: to.split(/[;,\n]+/).map(value => value.trim()).filter(Boolean),
      cc: cc.split(/[;,\n]+/).map(value => value.trim()).filter(Boolean),
      toText: to,
      ccText: cc,
      companyMatches: companyRecipients.matched,
      recipientErrors: validateSupplierData({ ...emptySupplierData(), company: section.vendor, email: to, cc }),
    };
  });
  const itemCount = sections.reduce((sum, section) => sum + section.items.length, 0);
  const template = useMemo(() => {
    try { return { ...splitVendorMailTemplate(contentHtml), error: '' }; }
    catch (cause) { return { messageHtml: contentHtml, signatureHtml: '', error: cause instanceof Error ? cause.message : '請檢查料件位置標記' }; }
  }, [contentHtml]);
  const message = mailHtmlToText(template.messageHtml), signature = mailHtmlToText(template.signatureHtml);
  useEffect(() => { storeHtml(VENDOR_MAIL_CONTENT_KEY, contentHtml); }, [contentHtml]);
  useEffect(() => { storeHtml(VENDOR_MAIL_SUBJECT_KEY, subjectFormat); }, [subjectFormat]);
  useEffect(() => { if (!open) setEditorBusy(false); }, [open]);

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const snapshot = contentRef.current?.snapshot() ?? contentHtml;
      const { messageHtml, signatureHtml } = splitVendorMailTemplate(snapshot);
      setContentHtml(snapshot);
      const fileName = await exportVendorMailHtml({ sections, messageHtml, signatureHtml, workspaceName, exportedBy });
      toast({ title: "信件 HTML 已產生", description: `${sections.length} 家廠商 · ${itemCount} 項 · ${fileName}，開啟後每家按「複製」即可貼到郵件群發。` });
    } catch (error) {
      toast({ title: "信件生成失敗", description: error instanceof Error ? error.message : "請稍後再試。", variant: "destructive" });
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="pending-mail-dialog" className="flex max-h-[94vh] w-[min(92vw,1400px)] max-w-[min(92vw,1400px)] flex-col gap-4 overflow-hidden p-5 text-base sm:p-7">
        <DialogHeader>
          <DialogTitle className="text-xl">信件生成</DialogTitle>
          <DialogDescription>把目前 {groups.length.toLocaleString()} 筆待處理料整理成每家廠商一封信（共 {sections.length} 家、{itemCount.toLocaleString()} 項），匯出 HTML 後逐家複製貼到郵件即可群發。</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">主旨可逐封修改。收件人依公司、別名與明列代理品牌帶入，請核對窗口後匯出。</p>
            <Button type="button" variant="outline" className="h-11 gap-2" onClick={() => setDirectoryOpen(true)}><Factory className="h-4 w-4" />供應商聯絡資料</Button>
            <Button type="button" variant="outline" className="h-11 shrink-0 gap-2" aria-expanded={contactsOpen} onClick={() => setContactsOpen((value) => !value)}>
              <Factory className="h-4 w-4" />個人聯絡簿（{book.contacts.length}）
            </Button>
          </div>
          {book.loading ? <p role="status" className="text-sm text-muted-foreground">正在載入個人聯絡簿…</p> : null}
          {companyBook.loading ? <p role="status" className="text-sm text-muted-foreground">正在載入公司聯絡資料…</p> : null}
          {companyBook.error ? <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">公司聯絡資料讀取失敗：{companyBook.error}<Button variant="outline" onClick={() => void companyBook.reload().catch(() => {})}>重新載入公司聯絡資料</Button></div> : null}
          {book.error ? (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
              <span>{book.error}</span>
              <Button type="button" variant="outline" className="h-11" disabled={book.loading || book.busy} onClick={() => void book.reload().catch(() => undefined)}>重新載入聯絡簿</Button>
            </div>
          ) : null}
          {contactsOpen ? <VendorContactsPanel key={book.ownerId ?? "signed-out"} book={book} /> : null}
          <section className="workspace-dialog-section space-y-4 rounded-2xl p-4">
            <div className="space-y-2">
              <Label htmlFor="pending-mail-subject-format">預設主旨格式</Label>
              <Input id="pending-mail-subject-format" value={subjectFormat} onChange={event => setSubjectFormat(event.target.value)} maxLength={500} className="h-11" />
              <p className="text-sm text-muted-foreground">{'{廠商} 會帶入廠商名稱，{BOM} 可帶入目前 BOM。VERA_GPU 與其他文字可直接修改；逐封修改的主旨會保留。'}</p>
            </div>
            <VendorMailEditor ref={contentRef} value={contentHtml} onChange={setContentHtml} onBusyChange={setEditorBusy} />
            {template.error ? <p role="alert" className="text-sm text-destructive">{template.error}</p> : null}
          </section>
          <section className="workspace-dialog-section rounded-2xl p-4">
            <h3 className="text-base font-semibold text-foreground">廠商分組預覽</h3>
            {sections.length === 0 ? (
              <p className="mt-2 text-sm text-foreground/75">目前沒有待處理料，無法產生信件。</p>
            ) : (
              <ul className="mt-2 divide-y divide-border/60 rounded-xl border border-border">
                {sections.map((section, index) => (
                  <li key={section.vendor} className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <strong className="min-w-0 flex-1 truncate text-base text-foreground">{section.vendor}</strong>
                      <span className={cn(CHIP_BASE, "flex-none", CHIP_TONES.primary)}>{section.items.length} 項</span>
                    </div>
                    <div className="mt-3 space-y-2">
                      <Label htmlFor={`pending-mail-subject-${index}`} className="text-sm">信件主旨</Label>
                      <div className="flex flex-wrap gap-2">
                        <Input
                          id={`pending-mail-subject-${index}`}
                          aria-label={`${section.vendor} 信件主旨`}
                          value={section.subject}
                          maxLength={500}
                          onChange={(event) => setSubjectOverrides((current) => ({ ...current, [subjectKey(section.vendor)]: event.target.value }))}
                          className="h-11 min-w-0 flex-1 basis-64 text-sm"
                        />
                        <Button type="button" variant="outline" className="h-11 shrink-0" aria-label={`重新產生 ${section.vendor} 主旨`} onClick={() => setSubjectOverrides((current) => ({ ...current, [subjectKey(section.vendor)]: generatedSections[index].subject }))}>自動產生</Button>
                      </div>
                      {!section.subject.trim() ? <p className="text-sm text-destructive">請填寫主旨後再匯出。</p> : null}
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div><Label htmlFor={`pending-mail-to-${index}`}>收件人</Label><Input id={`pending-mail-to-${index}`} aria-label={`${section.vendor} 收件人`} value={section.toText} placeholder="Email，多位以分號分隔" maxLength={6000} onChange={event => setRecipientOverrides(prior => ({ ...prior, [subjectKey(section.vendor)]: { to: event.target.value, cc: section.ccText } }))} /></div>
                        <div><Label htmlFor={`pending-mail-cc-${index}`}>副本</Label><Input id={`pending-mail-cc-${index}`} aria-label={`${section.vendor} 副本`} value={section.ccText} maxLength={6000} onChange={event => setRecipientOverrides(prior => ({ ...prior, [subjectKey(section.vendor)]: { to: section.toText, cc: event.target.value } }))} /></div>
                      </div>
                      {section.recipientErrors.length ? <p role="alert" className="text-sm text-destructive">{section.recipientErrors.join('；')}</p> : null}
                      {section.companyMatches.length ? <details className="rounded-lg border border-primary/20 p-2 text-sm"><summary className="cursor-pointer text-primary">公司資料匹配 {section.companyMatches.length} 位窗口，展開選擇</summary><div className="mt-2 space-y-2">{section.companyMatches.map(contact => <label key={contact.id} className="flex items-start gap-2"><input type="checkbox" className="mt-1" disabled={!contact.data.email} checked={!!contact.data.email && supplierEmails(contact.data.email).every(email => supplierEmails(section.to.join('; ')).includes(email))} onChange={event => {
                        const emails = supplierEmails(contact.data.email), current = supplierEmails(section.to.join('; '));
                        const to = event.target.checked ? [...new Set([...current, ...emails])] : current.filter(email => !emails.includes(email));
                        setRecipientOverrides(prior => ({ ...prior, [subjectKey(section.vendor)]: { to: to.join('; '), cc: section.cc.join('; ') } }));
                      }} /><span className="break-words">{contact.data.company} · {contact.data.name || '未填姓名'} · {contact.data.title}<br /><span className="text-muted-foreground">{contact.data.email || '無有效 Email'} · {contact.source.group} / {contact.source.sheet}</span></span></label>)}</div></details> : <p className="text-sm text-muted-foreground">公司資料沒有精確匹配的窗口，可手動填寫收件人。</p>}
                    </div>
                    <pre className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-background/40 p-2 font-sans text-sm text-foreground/80">{renderVendorMailText(section, message, signature)}</pre>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="h-10 px-4 text-sm">關閉</Button>
          <Button type="button" data-testid="pending-mail-export" disabled={isExporting || editorBusy || !!template.error || companyBook.loading || !!companyBook.error || sections.length === 0 || sections.some((section) => !section.subject.trim() || section.recipientErrors.length > 0)} onClick={() => void handleExport()} className="h-10 px-4 text-sm font-bold">
            <FileCode2 className="mr-1.5 h-4 w-4" />{isExporting ? "產生中…" : "匯出信件 HTML"}
          </Button>
        </DialogFooter>
        <SupplierDirectoryDialog open={directoryOpen} onOpenChange={setDirectoryOpen} />
      </DialogContent>
    </Dialog>
  );
}

function MaterialApplicationExemptionBadge({ record }: { record: Pick<MaterialWorkbookRecord, 'refDes' | 'refGroup'> }) {
  return isMeManufacturedRecord(record) ? <span data-testid="me-application-exempt" title={ME_APPLICATION_EXEMPTION_LABEL} aria-label={ME_APPLICATION_EXEMPTION_LABEL} className="shrink-0 rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">ME 免申請</span> : null;
}

// Ref Des prefixes decide the category by default; companies that name parts differently can override it per part.
function PendingCategoryPicker({ group, record, disabled, onChange }: { group: MaterialGroup; record: MaterialRecord; disabled: boolean; onChange: (category: PendingMaterialCategory | null) => void }) {
  const { category, manual } = resolvePendingMaterialCategory({ ...group, record });
  const automatic = PENDING_MATERIAL_CATEGORIES.find((item) => item.key === getPendingMaterialCategory(group.displayRef));
  const label = PENDING_MATERIAL_CATEGORIES.find((item) => item.key === category)?.label ?? category;
  return (
    <Select value={manual ? category : "auto"} disabled={disabled} onValueChange={(value) => onChange(value === "auto" ? null : value as PendingMaterialCategory)}>
      <SelectTrigger
        data-testid="pending-category-picker"
        aria-label={`調整 ${group.displayRef} 的分類，目前 ${label}${manual ? "（手動）" : "（依位號）"}`}
        title={manual ? `手動分類為 ${label}；可改回依位號自動分類` : `依位號自動分類為 ${label}；分錯可在這裡改`}
        className={cn("pending-row-category h-9 gap-1 rounded-md px-2 text-xs font-bold", manual ? "border-primary/60 bg-primary/15 text-primary" : "border-border bg-secondary/60 text-foreground/80")}
      >
        <SelectValue>{manual ? `${label} · 手動` : label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="auto">依位號自動（{automatic?.label ?? "其他"}）</SelectItem>
        {PENDING_MATERIAL_CATEGORIES.map((item) => <SelectItem key={item.key} value={item.key}>{item.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export function PendingMaterialsDialog({
  canEdit,
  canEditNote = false,
  onSaveNote,
  groups,
  retainedGroups = [],
  onOpenRetained,
  otherVersions,
  open,
  addedRecordId,
  restoreView = false,
  recordMeta,
  workspaceName,
  exportedBy,
  onOpenChange,
  onOpenTracking,
  onCopy,
  onOpenWeeklyProgress,
  onOpenSpecFill,
  onSetCategory,
  accountId,
  onSetOwner,
  markedGroupKeys,
  onToggleMarked,
  marksReady = true,
  lineHistories,
  versionLabel,
}: {
  canEdit: boolean;
  canEditNote?: boolean;
  onSaveNote: SaveMaterialNote;
  groups: MaterialGroup[];
  /** Applications made on earlier versions that this version does not hold; listed read-only at the bottom, one group per version. */
  retainedGroups?: MaterialGroup[];
  onOpenRetained?: (record: MaterialRecord) => void;
  /**
   * Reading the board's other versions: still loading, the ones that could not be read, and rows 帶入舊版資料 fills
   * (`recarryFields` of them get 料號, Schematic_Part, Footprint… back). `onFill` runs it here; `onRecarry` opens the comparison.
   */
  otherVersions?: { loading: boolean; failed: string[]; onRetry: () => void; recarry: number; recarryFields?: number; recarryFrom?: string; onRecarry?: () => void; onFill?: () => void; filling?: boolean };
  /** Per row of this version: added here, or since which version, and what changed since the previous version. */
  lineHistories?: ReadonlyMap<string, BomLineHistory>;
  /** "V16": the version on screen. */
  versionLabel?: string;
  open: boolean;
  addedRecordId?: string;
  /** Reopened after editing one of its items: keep the tab, search and scroll position. */
  restoreView?: boolean;
  recordMeta?: Record<string, BomRecordSyncMeta>;
  workspaceName: string;
  exportedBy: string;
  onOpenChange: (open: boolean) => void;
  onOpenTracking: (record: MaterialRecord) => void;
  onCopy: (value: string) => void;
  onOpenWeeklyProgress?: (includeAlternates: boolean) => void;
  onOpenSpecFill?: (records: MaterialWorkbookRecord[]) => void;
  /** Saves a hand-picked category for a pending part; null returns it to the Ref Des rule. */
  onSetCategory: (group: MaterialGroup, category: PendingMaterialCategory | null) => void;
  accountId?: string;
  onSetOwner: (record: MaterialRecord, owner: MaterialRequestOwner | null) => Promise<void>;
  markedGroupKeys: ReadonlySet<string>;
  onToggleMarked: (groupKey: string) => void;
  marksReady?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [mailOpen, setMailOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [timingNow, setTimingNow] = useState(Date.now);
  const ownerDirectory = useMaterialRequestOwners(open, accountId);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  // Categories, plus "all", "marked", "completed" and one "version:<workspaceId>" group per other version of the board.
  const [activeCategory, setActiveCategory] = useState<string>("all");
  // Default: locations with no number on any vendor row (one line each). The switch adds every vendor
  // row that has neither a 實體料號 nor a 虛擬料號, even beside vendors that already have one.
  const [includeAlternates, setIncludeAlternates] = useState(false);
  const locationApplications = useMemo(() => buildPendingApplications(groups), [groups]);
  const vendorApplications = useMemo(() => buildPendingApplications(groups, { includeAlternates: true }), [groups]);
  // Every row of another version's group is listed (applications and hand-added parts alike), in both views.
  const retainedApplications = useMemo(() => buildPendingApplications(retainedGroups, { includeAlternates: true }), [retainedGroups]);
  const currentApplications = includeAlternates ? vendorApplications : locationApplications;
  const applications = useMemo(() => [...currentApplications, ...retainedApplications], [currentApplications, retainedApplications]);
  const markedCount = applications.filter(application => markedGroupKeys.has(application.group.key)).length;
  const { categories, completedCount } = useMemo(() => {
    const pending: typeof currentApplications = [], completed: typeof currentApplications = [];
    for (const application of currentApplications) {
      const bucket = getTrackingWorkflowStatus(application.record) === "已完成" ? completed : pending;
      bucket.push(application);
    }
    return {
      categories: [
        ...groupPendingMaterials(pending),
        { key: "completed" as const, label: "已完成", hint: "", priority: false, groups: completed },
        // At the bottom, one group per other version (V2 的料, V1 的料…), in the order the page passes them (newest first).
        ...[...retainedApplications.reduce((byVersion, application) => {
          const source = application.record.retainedFrom!;
          const bucket = byVersion.get(source.workspaceId) ?? { key: `version:${source.workspaceId}`, label: `${source.label} 的料`, hint: `${source.label} 有、這一版沒有的申請與手動新增料；紀錄留在 ${source.label}，這裡唯讀`, priority: false, groups: [] as typeof retainedApplications };
          bucket.groups.push(application);
          return byVersion.set(source.workspaceId, bucket);
        }, new Map<string, { key: string; label: string; hint: string; priority: boolean; groups: typeof retainedApplications }>()).values()],
      ],
      completedCount: completed.length,
    };
  }, [currentApplications, retainedApplications]);
  const mailGroups = useMemo(() => {
    const listed = new Set(applications.map((application) => application.group.key));
    return groups
      .filter((group) => listed.has(group.key))
      .map((group) => ({ ...group, records: group.records.filter((record) => getTrackingWorkflowStatus(record) !== "已完成" && (record.needsApplication || isTrackedMaterialApplication(record))) }))
      .filter(group => group.records.length > 0);
  }, [applications, groups]);
  const keyword = query.trim().toLowerCase();
  // The version note of every listed line of this version; searching "V16 新增" or "實體料號" finds them.
  const lineNotes = useMemo(() => {
    const notes = new Map<string, ReturnType<typeof describePendingLineHistory>>();
    if (!lineHistories) return notes;
    for (const application of currentApplications) {
      const history = lineHistories.get(application.record.id);
      if (history) notes.set(application.record.id, describePendingLineHistory(history, versionLabel));
    }
    return notes;
  }, [currentApplications, lineHistories, versionLabel]);
  const matchesKeyword = (application: (typeof applications)[number]) => {
    if (!keyword || application.searchText.includes(keyword)) return true;
    const note = lineNotes.get(application.record.id);
    return Boolean(note && `${note.text}\n${note.detail}`.toLowerCase().includes(keyword));
  };
  // One category at a time keeps long BOMs from becoming one endless scroll; the tabs carry the counts.
  const selectedCategory = activeCategory === "marked" || categories.some((category) => category.key === activeCategory) ? activeCategory : "all";
  const visibleCategories = useMemo(() => (
    categories
      .filter((category) => selectedCategory === "all" || selectedCategory === "marked" || category.key === selectedCategory)
      .map((category) => ({ ...category, groups: category.groups.filter(application => matchesKeyword(application) && (selectedCategory !== "marked" || markedGroupKeys.has(application.group.key))) }))
      .filter((category) => category.groups.length > 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- matchesKeyword reads keyword and lineNotes
  ), [categories, keyword, lineNotes, markedGroupKeys, selectedCategory]);
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollTopRef = useRef(0);
  useEffect(() => {
    if (!open) return;
    const refresh = () => setTimingNow(Date.now());
    refresh();
    const interval = setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(interval); window.removeEventListener("focus", refresh); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    if (restoreView) {
      const top = scrollTopRef.current;
      const frame = requestAnimationFrame(() => {
        if (listRef.current) listRef.current.scrollTop = top;
      });
      return () => cancelAnimationFrame(frame);
    }
    setQuery("");
    setActiveCategory(addedRecordId ? "other" : "all");
    scrollTopRef.current = 0;
    if (addedRecordId) {
      const frame = requestAnimationFrame(() => {
        const list = listRef.current;
        const row = list?.querySelector(`[data-pending-record-id="${CSS.escape(addedRecordId)}"]`);
        row?.scrollIntoView({ block: "nearest" });
      });
      return () => cancelAnimationFrame(frame);
    }
    // Only re-run when the dialog opens; the category list may change while it is open without resetting the tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const priorityCount = categories.reduce((sum, category) => sum + (category.priority ? category.groups.length : 0), 0);
  const staleThreshold = timingNow - STALE_PENDING_MS;
  const isStale = (group: MaterialGroup, record: MaterialRecord) => !record.retainedFrom && getTrackingWorkflowStatus(record) !== "已完成" && getPendingGroupUpdatedAt(group, recordMeta) < staleThreshold;
  const staleCount = applications.filter((application) => isStale(application.group, application.record)).length;
  const listedLocations = new Set(applications.map((application) => application.displayRef)).size;
  const description = `共 ${applications.length.toLocaleString()} 筆申請追蹤（${listedLocations.toLocaleString()} 組位號） · 待處理 ${(currentApplications.length - completedCount).toLocaleString()} 筆 · 已完成 ${completedCount.toLocaleString()} 筆（保留紀錄）${retainedApplications.length > 0 ? ` · 其他版本 ${retainedApplications.length.toLocaleString()} 筆` : ""} · 優先 ${priorityCount.toLocaleString()} 筆 · ${staleCount.toLocaleString()} 筆逾 3 天未更新`;
  const exportRows = visibleCategories.flatMap(category => category.groups.map(application => {
    const retained = application.record.retainedFrom;
    const materialCategory = retained
      ? `${retained.label} 的料（${describeRetainedSource(retained, "，")}）`
      : category.key === "completed"
        ? PENDING_MATERIAL_CATEGORIES.find(item => item.key === resolvePendingMaterialCategory(application).category)?.label
        : category.label;
    const history = retained ? undefined : lineNotes.get(application.record.id);
    return { category: materialCategory ?? category.label, displayRef: application.displayRef, record: toWorkbookRecord(application.record), version: history ? (history.kind === "changed" ? `${history.text}\n${history.detail.split("\n").slice(1).join("\n")}` : history.text) : "" };
  }));
  const exportVisible = async () => {
    if (exporting || !exportRows.length) return;
    setExporting(true); setExportError("");
    try {
      await exportPendingMaterialsExcel({ rows: exportRows, workspaceName, exportedBy, scope: [selectedCategory === "all" ? "全部分類" : selectedCategory === "marked" ? "特別標記" : categories.find(category => category.key === selectedCategory)?.label, keyword ? `搜尋：${query.trim()}` : "", includeAlternates ? "含缺料號的替代廠商" : "位號及手動申請"].filter(Boolean).join(" · ") });
    } catch { setExportError("匯出失敗，請重試。資料未被更動。"); }
    finally { setExporting(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="pending-materials-dialog" className="flex max-h-[94vh] w-[min(96vw,1760px)] max-w-[min(96vw,1760px)] flex-col gap-3 overflow-hidden p-5 text-base sm:p-7">
        <div className="pending-materials-head">
        <DialogHeader className="min-w-0 flex-1">
          <DialogTitle className="text-xl">待處理料</DialogTitle>
          <DialogDescription className="truncate" title={description}>{description}</DialogDescription>
        </DialogHeader>

        <div className="pending-materials-actions flex flex-wrap justify-end gap-2">
          {onOpenSpecFill && <Button type="button" variant="outline" data-testid="pending-spec-fill-button" disabled={!currentApplications.length} onClick={() => onOpenSpecFill(currentApplications.map(application => application.record))} className="pending-action--spec-fill h-10 px-4 text-sm"><ScanText className="mr-1.5 h-4 w-4" />AI 依照片填表</Button>}
          {onOpenWeeklyProgress && <Button type="button" variant="outline" data-testid="pending-weekly-button" onClick={() => onOpenWeeklyProgress(includeAlternates)} className="pending-action--weekly h-10 px-4 text-sm"><FileSpreadsheet className="mr-1.5 h-4 w-4" />每週申請進度</Button>}
          <Button type="button" variant="outline" data-testid="pending-export-button" disabled={exporting || !exportRows.length} onClick={() => void exportVisible()} className="pending-action--export h-10 px-4 text-sm"><Download className="mr-1.5 h-4 w-4" />{exporting ? "匯出中…" : `匯出表格（${exportRows.length}）`}</Button>
          <Button type="button" data-testid="pending-mail-button" disabled={mailGroups.length === 0} onClick={() => setMailOpen(true)} className="pending-action--mail h-10 px-4 text-sm font-bold" title="把未完成的待處理料依廠商整理成信件內容並匯出 HTML"><FileCode2 className="mr-1.5 h-4 w-4" />信件生成</Button>
          <Button type="button" data-testid="pending-suppliers-button" variant="outline" onClick={() => setDirectoryOpen(true)} className="pending-action--suppliers h-10 px-4 text-sm"><Factory className="mr-1.5 h-4 w-4" />供應商聯絡資料</Button>
        </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[16rem] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜尋位號、料名、MPN、狀態或負責人"
              aria-label="搜尋待處理料"
              className="h-10 rounded-xl pl-9 text-sm"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            data-testid="pending-include-alternates"
            aria-pressed={includeAlternates}
            aria-describedby="pending-alternates-help"
            onClick={() => setIncludeAlternates((value) => !value)}
            title="同一個位號裡已有廠商有實體或虛擬料號，但其他廠商什麼號碼都沒有時，把那些廠商也列出來"
            className={cn("h-10 gap-2 px-3 text-sm font-bold", includeAlternates ? "border-warning bg-warning/15 text-warning hover:bg-warning/25 hover:text-warning" : "border-border bg-secondary/60 text-foreground hover:bg-accent")}
          >
            <span className={cn("flex h-4 w-4 flex-none items-center justify-center rounded border", includeAlternates ? "border-warning bg-warning text-warning-foreground" : "border-muted-foreground")} aria-hidden="true">{includeAlternates ? <Check className="h-3 w-3" /> : null}</span>
            含缺料號的替代廠商 <span className="text-xs font-normal">勾選後 <strong className="font-mono">{(vendorApplications.length + retainedApplications.length).toLocaleString()}</strong> 筆</span>
          </Button>
        </div>
        <p id="pending-alternates-help" className="sr-only">例：同一位號 A 廠已有料號、B 廠還沒有；勾選後也會列出 B 廠。數字是整份 BOM 的勾選後總筆數（分類／搜尋前），不是新增筆數。</p>
        {(exportError || ownerDirectory.error) && <p role="alert" className="text-sm text-destructive">{exportError || ownerDirectory.error}</p>}
        {otherVersions && (otherVersions.loading || otherVersions.failed.length > 0 || otherVersions.recarry > 0) && (
          <div data-testid="pending-other-versions" className="pending-other-versions" role="status">
            {otherVersions.loading && <span className="pending-other-versions-line"><Loader2 aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />正在讀取這塊板其他版本的申請…</span>}
            {!otherVersions.loading && otherVersions.failed.length > 0 && (
              <span className="pending-other-versions-line text-destructive">{otherVersions.failed.join("、")} 的資料讀取失敗，最下面的其他版本分組可能不完整。<Button type="button" variant="outline" size="sm" onClick={otherVersions.onRetry} className="h-8 px-3 text-xs">重試</Button></span>
            )}
            {!otherVersions.loading && otherVersions.recarry > 0 && (() => {
              const from = otherVersions.recarryFrom ?? "前一版";
              const fields = otherVersions.recarryFields ?? 0;
              const what = fields > 0 ? `料號、Schematic_Part、Footprint 等欄位${fields < otherVersions.recarry ? "或申請" : ""}` : "申請";
              return (
                <span data-testid="pending-recarry-line" className="pending-other-versions-line">
                  {versionLabel ?? "這一版"} 有 {otherVersions.recarry.toLocaleString()} 顆料的{what}是空的，但 {from} 同一顆料已經填好。
                  {canEdit && otherVersions.onFill ? (
                    <Button type="button" size="sm" data-testid="pending-recarry-fill" disabled={otherVersions.filling} aria-busy={otherVersions.filling || undefined} onClick={otherVersions.onFill} title={`把 ${from} 同一顆料的內容補到 ${versionLabel ?? "這一版"} 空白的地方；這一版已經填的不會被蓋掉`} className="h-8 gap-1.5 px-3 text-xs">
                      {otherVersions.filling ? <Loader2 aria-hidden="true" className="h-3.5 w-3.5 motion-safe:animate-spin" /> : <History aria-hidden="true" className="h-3.5 w-3.5" />}
                      {otherVersions.filling ? "補回中…" : `從 ${from} 補回 ${otherVersions.recarry.toLocaleString()} 筆`}
                    </Button>
                  ) : otherVersions.onRecarry && canEdit ? (
                    <Button type="button" size="sm" onClick={otherVersions.onRecarry} title="打開 BOM 版本管理的比對，按「帶入舊版資料」補到這一版的同一顆料" className="h-8 px-3 text-xs">到比對帶入</Button>
                  ) : <span className="text-muted-foreground">請有編輯權限的同事按「從 {from} 補回」。</span>}
                  {canEdit && otherVersions.onFill && otherVersions.onRecarry && (
                    <Button type="button" size="sm" variant="ghost" onClick={otherVersions.onRecarry} title={`打開 ${from} → ${versionLabel ?? "這一版"} 的比對，逐筆看哪些沒帶過來`} className="h-8 px-2 text-xs">看差異</Button>
                  )}
                </span>
              );
            })()}
          </div>
        )}
        <PendingMailDialog groups={mailGroups} open={mailOpen} workspaceName={workspaceName} exportedBy={exportedBy} onOpenChange={setMailOpen} />
        <SupplierDirectoryDialog open={directoryOpen} onOpenChange={setDirectoryOpen} />

        <div role="tablist" aria-label="待處理料分類" className="flex flex-wrap gap-1.5 rounded-lg border border-border bg-background/40 p-1">
          {[{ key: "all" as const, label: "全部", count: applications.length, priority: false }, { key: "marked" as const, label: "特別標記", count: markedCount, priority: false }, ...categories.map((category) => ({ key: category.key, label: category.label, count: category.groups.length, priority: category.priority }))].map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={selectedCategory === tab.key}
              onClick={() => {
                if (tab.key === selectedCategory) return;
                setActiveCategory(tab.key);
                scrollTopRef.current = 0;
                if (listRef.current) listRef.current.scrollTop = 0;
              }}
              title={tab.key === "marked" ? "點每列星號加入或取消；標記只對目前帳號可見，依 BOM 分開儲存。" : undefined}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 rounded-md border px-4 text-sm font-bold transition-colors",
                selectedCategory === tab.key ? "border-primary bg-primary text-primary-foreground shadow-[0_0_0_2px_hsl(var(--primary)/0.35)]" : "border-border bg-secondary/60 text-foreground/80 hover:bg-accent hover:text-foreground",
              )}
            >
              {tab.key === "marked" && <Star className="h-4 w-4 fill-current" aria-hidden="true" />}{tab.label}
              {tab.priority && <span className="h-2 w-2 rounded-full bg-destructive" aria-hidden="true" />}
              <span className={cn("rounded-full px-1.5 font-mono text-xs leading-4", selectedCategory === tab.key ? "bg-primary-foreground/20 text-primary-foreground" : "bg-background/60 text-foreground/80")}>{tab.count.toLocaleString()}</span>
            </button>
          ))}
        </div>
        {(query.trim() || includeAlternates || selectedCategory !== "all") && <div className="flex flex-wrap items-center gap-2" aria-label="待處理料作用中條件">
          {query.trim() && <Button type="button" variant="outline" size="sm" aria-label="清除待處理料搜尋條件" onClick={() => setQuery("")}>搜尋：{query.trim()}<X className="ml-1 h-3 w-3" aria-hidden="true" /></Button>}
          {selectedCategory !== "all" && <Button type="button" variant="outline" size="sm" aria-label="清除待處理料分類條件" onClick={() => setActiveCategory("all")}>分類：{selectedCategory === "marked" ? "特別標記" : categories.find(category => category.key === selectedCategory)?.label}<X className="ml-1 h-3 w-3" aria-hidden="true" /></Button>}
          {includeAlternates && <Button type="button" variant="outline" size="sm" aria-label="清除待處理料替代廠商條件" onClick={() => setIncludeAlternates(false)}>含缺料號的替代廠商<X className="ml-1 h-3 w-3" aria-hidden="true" /></Button>}
          <Button type="button" variant="ghost" size="sm" onClick={() => { setQuery(""); setActiveCategory("all"); setIncludeAlternates(false); }}>全部清除</Button>
        </div>}

        <div data-testid="pending-materials-list" ref={listRef} onScroll={(event) => { scrollTopRef.current = event.currentTarget.scrollTop; }} className="min-h-0 flex-1 space-y-1.5 overflow-auto pr-1">
          {visibleCategories.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border px-6 py-10 text-center text-sm text-muted-foreground">
              {selectedCategory === "completed" ? (keyword ? "目前搜尋沒有符合的已完成料件" : "目前沒有已完成的料件") : applications.length === 0 ? "目前沒有待處理的料號" : selectedCategory === "marked" && markedCount === 0 && !keyword ? "尚未特別標記待處理料，請到「全部」點選每列星號" : "目前篩選條件沒有符合的待處理料"}
            </p>
          ) : visibleCategories.flatMap((category) => [
            <div key={`category:${category.key}`} className={cn("flex items-center gap-2 px-1 pt-2 first:pt-0", category.key === "completed" && "border-t border-border pb-1 pt-4 first:border-t-0")}>
              <h3 className={cn("text-xs font-bold", category.key === "completed" ? "text-success" : "text-foreground")}>{category.label}</h3>
              {category.hint && <span className="text-[11px] text-muted-foreground">{category.hint}</span>}
              {category.priority && <span className={cn(CHIP_BASE, "flex-none", CHIP_TONES.danger)}>優先處理</span>}
              <span className="ml-auto flex-none font-mono text-[11px] text-muted-foreground">{category.groups.length.toLocaleString()} 筆</span>
            </div>,
            ...category.groups.map((application) => {
              const { group, record } = application;
              const retained = record.retainedFrom;
              const trackingStatus = record.trackingStatus?.trim() || "";
              const timing = getMaterialApplicationTiming(record, timingNow);
              const stale = isStale(group, record);
              const marked = markedGroupKeys.has(group.key);
              return (
                <div key={application.key} data-testid="pending-application" data-pending-record-id={record.id} data-retained={retained ? retained.reason : undefined} className={cn("pending-material-row rounded-lg border bg-background/40 px-2.5 py-1.5 hover:bg-accent/40", stale ? "border-destructive/40" : retained ? "border-dashed border-warning/40" : "border-border")}>
                  <Button type="button" variant="ghost" size="icon" data-testid="pending-mark-toggle" disabled={!marksReady || Boolean(retained)} aria-pressed={marked} aria-label={`${marked ? '取消特別標記' : '特別標記'} ${group.displayRef}`} title={retained ? `這筆屬於 ${retained.label}，不能在這一版特別標記` : "個人標記只對目前帳號可見"} onClick={() => onToggleMarked(group.key)} className={cn("pending-row-mark relative h-9 w-8", marked ? "bg-warning/15 text-warning hover:text-warning" : "text-muted-foreground hover:text-warning")}><Star className={cn("h-4 w-4", marked && "fill-current")} aria-hidden="true" />{stale && <span className="material-blink absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-destructive" aria-hidden="true" />}</Button>
                  <span className="pending-row-reference min-w-0 truncate font-mono text-sm font-semibold text-foreground" title={group.displayRef}>{group.displayRef}</span>
                  <PendingCategoryPicker group={group} record={record} disabled={!canEdit || Boolean(retained)} onChange={(next) => onSetCategory(group, next)} />
                  <span className="pending-row-name min-w-0 text-sm text-foreground" title={application.name}>{application.name || "未命名料件"}{retained && <span data-testid="pending-retained-badge" className="pending-retained-note" title={explainRetainedSource(retained)}>{describeRetainedSource(retained)}</span>}{!retained && (() => {
                    const note = lineNotes.get(record.id);
                    if (!note) return null;
                    return <span data-testid="pending-version-badge" data-version-kind={note.kind} className={cn("pending-version-note", note.kind === "added" && "pending-version-note--added", note.kind === "changed" && "pending-version-note--changed")} title={note.detail}>{note.text}</span>;
                  })()}{!retained && !hasMaterialPartNumber(record) && (() => {
                    // 「同一顆但是不同廠商，為何會上去」: an alternate vendor of a position whose other vendor already has a number.
                    const numbered = group.records.find((other) => other.id !== record.id && hasMaterialPartNumber(other));
                    if (!numbered) return null;
                    const maker = numbered.manufacturer?.trim() || "另一家廠商";
                    return <span data-testid="pending-alternate-note" className="pending-version-note" title={`同一個位號的 ${maker} 已有料號 ${numbered.partNumber?.trim() || numbered.virtualAlternative?.trim() || ""}；這列是另一家廠商（替代料），${isTrackedMaterialApplication(record) ? "已經有人在申請，所以列出" : "只有勾選「含缺料號的替代廠商」才會列出"}`}>替代廠商 · {maker} 已有料號</span>;
                  })()}</span>
                  <div className="pending-row-mpn min-w-0 font-mono text-sm text-foreground/85">
                    {record.manufacturerPartNumber?.trim() ? <button type="button" data-testid="pending-mpn-copy" className="group/mpn flex min-h-9 w-full min-w-0 items-center gap-1 rounded px-0.5 text-left hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`複製廠商料號 ${record.manufacturerPartNumber}`} title={`複製完整廠商料號：${record.manufacturerPartNumber}`} onClick={() => onCopy(record.manufacturerPartNumber)}>
                      <span className="min-w-0 select-text truncate">{record.manufacturerPartNumber}</span><Copy className="h-3 w-3 shrink-0 text-primary opacity-70 group-hover/mpn:opacity-100" aria-hidden="true" />
                    </button> : <span className="text-muted-foreground">未填 MPN</span>}
                  </div>
                  <span className="pending-row-manufacturer min-w-0 truncate text-xs font-semibold" title={record.manufacturer}>{record.manufacturer || "未填廠商"}</span>
                  <MaterialRequestOwnerPicker record={record} owners={ownerDirectory.owners} disabled={!canEdit || Boolean(retained)} onChange={owner => onSetOwner(record, owner)} />
                  <div className="pending-row-timing">
                    <span data-testid="pending-application-elapsed" className="pending-application-elapsed" title={describeMaterialApplicationTiming(timing, timingNow)}>
                      <span className="block text-[10px] text-muted-foreground">申請耗時</span>
                      <span className="block text-xs font-semibold tabular-nums text-foreground">{formatMaterialApplicationDays(timing)}</span>
                    </span>
                    <div className="pending-row-warning" data-testid="pending-stale-slot" aria-hidden={!stale || undefined}>{stale && <span className="pending-stale-badge" role="img" aria-label="逾 3 天未更新" title="這筆待處理料已超過 3 天沒有更新資料"><TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="pending-stale-label" aria-hidden="true">逾 3 天未更新</span></span>}</div>
                  </div>
                  <div className="pending-row-status">
                    <span data-testid="pending-status-segment" aria-label={`目前狀態：${trackingStatus || '未處理'}`} className={cn("pending-status-indicator inline-flex h-10 min-w-0 flex-col items-center justify-center rounded-md border px-1 text-xs font-semibold", materialTrackingStatusTone(trackingStatus))}><span className="block w-full truncate" title={trackingStatus || "未處理"}>{trackingStatus || "未處理"}</span>{getMaterialTrackingStatusMeaning(trackingStatus) && <span className="block w-full truncate text-[10px] font-normal" title={getMaterialTrackingStatusMeaning(trackingStatus)}>{getMaterialTrackingStatusMeaning(trackingStatus)}</span>}</span>
                    {retained ? (
                      <Button type="button" data-testid="pending-tracking-control" size="sm" variant="outline" onClick={() => onOpenRetained?.(record)} className="pending-tracking-button h-10 w-full rounded-md px-1 text-xs font-semibold" aria-label={`查看 ${group.displayRef} 在 ${retained.label} 的紀錄（唯讀）`} title={`打開 ${retained.label} 這筆料的資料與追蹤紀錄，唯讀`}>
                        <span data-testid="pending-update-segment">查看紀錄</span>
                      </Button>
                    ) : (
                      <Button type="button" data-testid="pending-tracking-control" size="sm" onClick={() => onOpenTracking(record)} className="pending-tracking-button h-10 w-full rounded-md px-1 text-xs font-semibold" aria-label={`編輯 ${group.displayRef}，目前${trackingStatus || '未處理'}`}>
                        <span data-testid="pending-update-segment">編輯</span>
                      </Button>
                    )}
                  </div>
                  <div className="pending-row-note" data-testid="pending-note-cell">
                    <span className="pending-note-label text-xs font-semibold text-muted-foreground">Note</span>
                    <MaterialNoteCell key={record.id} disabled={!canEditNote || Boolean(retained)} onSave={onSaveNote} record={record} />
                  </div>
                </div>
              );
            }),
          ])}
        </div>
      </DialogContent>
    </Dialog>
  );
}

const NO_VERSION_LINKS: BomVersionLink[] = [];
/** One macrotask, so the browser can paint and handle input between two pieces of background work. */
const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const MATERIAL_CE_EDITOR_FIELDS = [
  { key: "level", id: "material-level", width: 80 },
  { key: "name", id: "material-name", width: 240 },
  { key: "qty", id: "material-qty", width: 72 },
  { key: "refDes", id: "material-ref-des", width: 180 },
  { key: "manufacturerPartNumber", id: "material-mpn", width: 220 },
  { key: "manufacturer", id: "material-maker", width: 144 },
  { key: "sourcingStatus", id: "material-sourcing", width: 140 },
  { key: "virtualAlternative", id: "material-virtual-alternative", width: 160 },
  { key: "partNumber", id: "material-internal-pn", width: 160 },
  { key: "partName", id: "material-part-name", width: 180 },
  { key: "partSpec", id: "material-spec", width: 200 },
  { key: "schematicPart", id: "material-symbol", width: 160 },
  { key: "pcbFootprint", id: "material-footprint", width: 160 },
  { key: "phaseOutStatus", id: "material-phase-out", width: 120 },
  { key: "partUsageStatus", id: "material-part-usage", width: 200 },
] as const;

export function MaterialRecordDialog({
  canEdit,
  open,
  mode,
  record,
  uploaderName,
  workspaceId,
  initialTab = "details",
  onOpenChange,
  onModeChange,
  onOpenSpec,
  onSave,
  onAddAlternate,
}: {
  canEdit: boolean;
  open: boolean;
  mode: EditorMode;
  record: MaterialWorkbookRecord;
  uploaderName?: string;
  workspaceId: string;
  initialTab?: MaterialEditorTab;
  onOpenChange: (open: boolean) => void;
  onModeChange: (mode: EditorMode) => void;
  onOpenSpec: (record: Pick<MaterialWorkbookRecord, "specDocument">, download?: boolean) => void;
  onSave: (record: MaterialWorkbookRecord, addToPending: boolean) => Promise<void>;
  /** Opens a blank alternate in this record's group; absent when creating. */
  onAddAlternate?: () => void;
}) {
  const [form, setForm] = useState(() => toWorkbookRecord(record));
  const [trackingDraft, setTrackingDraft] = useState(() => createMaterialTrackingDraft(record));
  const [activeTab, setActiveTab] = useState<MaterialEditorTab>(initialTab);
  const [detailsView, setDetailsView] = useState<"form" | "table">("form");
  const [savingAction, setSavingAction] = useState<"save" | "pending" | null>(null);
  const isSaving = savingAction !== null;
  const [saveError, setSaveError] = useState("");
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const editorScopeRef = useRef("");
  editorScopeRef.current = `${open}:${workspaceId}:${record.id}:${canEdit}`;
  const [isUploadingSpec, setIsUploadingSpec] = useState(false);
  const [isDraggingSpec, setIsDraggingSpec] = useState(false);
  const [specProgress, setSpecProgress] = useState({ completed: 0, total: 0 });
  const [specFailures, setSpecFailures] = useState<Array<{ file: File; error: string }>>([]);
  const specUploadRef = useRef(false);
  const specDragDepthRef = useRef(0);
  const specGenerationRef = useRef(0);
  const specInputRef = useRef<HTMLInputElement | null>(null);
  const { toast } = useToast();
  const readOnly = mode === "view" || !canEdit;
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  useEffect(() => {
    specGenerationRef.current += 1;
    specUploadRef.current = false;
    specDragDepthRef.current = 0;
    setIsUploadingSpec(false);
    setIsDraggingSpec(false);
    setSpecFailures([]);
    setSpecProgress({ completed: 0, total: 0 });
  }, [open, workspaceId, record.id, readOnly]);
  const uploadSpecFile = async (files: File[]) => {
    if (!open || !files.length || readOnly || savingRef.current || specUploadRef.current) return;
    const scope = editorScopeRef.current;
    const generation = specGenerationRef.current;
    const isCurrent = () => mountedRef.current && editorScopeRef.current === scope && specGenerationRef.current === generation;
    specUploadRef.current = true;
    setIsUploadingSpec(true);
    setSpecFailures([]);
    setSpecProgress({ completed: 0, total: files.length });
    try {
      const result = await uploadMaterialSpecDocuments({ workspaceId, recordId: form.id, files, uploadedBy: uploaderName,
        onProgress: (completed, total) => { if (isCurrent()) setSpecProgress({ completed, total }); },
      });
      if (!isCurrent()) return;
      if (result.documents.length) setForm(current => withMaterialSpecDocuments(current, [...getMaterialSpecDocuments(current), ...result.documents]));
      setSpecFailures(result.failures);
      toast({
        title: result.failures.length ? `已上傳 ${result.documents.length} 份，${result.failures.length} 份失敗` : `SPEC 已上傳 ${result.documents.length} 份`,
        description: result.documents.length ? "成功的檔案已加入清單，請按「儲存資料與追蹤」保存到料件。" : "可在附件清單重試失敗的檔案。",
        variant: result.failures.length ? (result.documents.length ? "warning" : "destructive") : "success",
      });
    } finally {
      if (isCurrent()) { specUploadRef.current = false; setIsUploadingSpec(false); }
    }
  };
  const handleSpecFile = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    return uploadSpecFile(files);
  };
  useEffect(() => {
    if (!open) return;
    setForm(toWorkbookRecord(record));
    setTrackingDraft(createMaterialTrackingDraft(record));
    setSaveError("");
  }, [open, record]);

  const updateField = (field: keyof MaterialWorkbookRecord, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const canAddToPending = mode === "edit" && !readOnly && !isMeManufacturedRecord(form);
  const handleSave = async (addToPending = false) => {
    if (readOnly || savingRef.current || specUploadRef.current || trackingDraft.pendingImageReads > 0 || !form.name.trim()) return;
    if (addToPending && !canAddToPending) return;
    if (!isValidBomUsage(form.qty)) {
      toast({ title: "Qty 是單一產品用量，不能為負數", variant: "destructive" });
      return;
    }
    setSaveError("");
    try {
      const next = applyMaterialTrackingDraft({
        ...form,
        ...(mode === "create" && !form.refGroup.trim() ? { refGroup: form.refDes.trim(), sourceGroupKey: form.sourceGroupKey || form.id } : {}),
        level: addToPending ? form.level : 2,
      }, trackingDraft, uploaderName);
      savingRef.current = true;
      setSavingAction(addToPending ? "pending" : "save");
      await onSave(addToPending ? addMaterialToPending(next, uploaderName ?? "") : next, addToPending);
    } catch (error) {
      if (!mountedRef.current) return;
      const message = error instanceof Error ? error.message : "資料尚未儲存，請稍後再試。";
      setSaveError(message);
      toast({ title: "資料尚未儲存", description: message, variant: "destructive" });
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSavingAction(null);
    }
  };

  const title = mode === "create" ? "新增料件 / 替代料" : mode === "edit" ? "修改料件資料" : "料件詳細資訊";
  const hasTrackingChanges = Boolean(trackingDraft.status || trackingDraft.note.trim() || trackingDraft.createdBy.trim() || trackingDraft.requestInfo.trim() || trackingDraft.images.length || trackingDraft.pendingImageReads || trackingDraft.requestTicket !== (record.requestTicket ?? "") || trackingDraft.requestUrl !== (record.requestUrl ?? ""));
  const hasUnsavedChanges = JSON.stringify(form) !== JSON.stringify(toWorkbookRecord(record)) || hasTrackingChanges;
  const renderCeControl = (field: (typeof MATERIAL_CE_EDITOR_FIELDS)[number], index: number) => {
    const value = field.key === "level" ? "2" : String(form[field.key] ?? "");
    const hasValue = Boolean(value.trim());
    return <>
    {field.key === "level" || field.key === "qty" ? (
      <Input id={field.id} disabled={readOnly} readOnly={field.key === "level"} value={value} data-has-value={hasValue} onChange={event => updateField(field.key, event.target.value)} inputMode={field.key === "qty" ? "decimal" : undefined} className="material-ce-control" />
    ) : (
      <Textarea id={field.id} disabled={readOnly} value={value} data-has-value={hasValue} onChange={event => updateField(field.key, event.target.value)} rows={2} placeholder={MATERIAL_CE_FIELDS[index].meaning} className={cn("material-ce-control", hasValue && (field.key === "virtualAlternative" || field.key === "partNumber") && "material-pn-input", field.key === "partNumber" && !hasValue && "material-pn-missing")} />
    )}
    {field.key === "partUsageStatus" && (record as Partial<MaterialRecord>).partUsageStatusSource === "legacy-tracking" && <p className="text-xs text-muted-foreground">取自舊格式匯入追蹤原文；原追蹤保留。</p>}
    </>;
  };

  return (
    <TooltipProvider delayDuration={160}>
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!savingRef.current) onOpenChange(nextOpen); }}>
      <DialogContent data-material-tab={activeTab} className="material-record-dialog flex flex-col overflow-hidden" onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }} onDrop={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}>
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle>{title}</DialogTitle>
            <span className={cn(CHIP_BASE, readOnly ? CHIP_TONES.neutral : CHIP_TONES.primary)}>
              {readOnly ? "唯讀" : "編輯中"}
            </span>
            <div data-testid="material-record-mpn" className="material-record-mpn">
              <span className="text-xs text-muted-foreground">廠商料號</span>
              <span className="min-w-0 select-text break-all font-mono text-sm font-semibold text-foreground">{form.manufacturerPartNumber?.trim() ? form.manufacturerPartNumber : "尚未填寫"}</span>
            </div>
          </div>
          <DialogDescription>
            {activeTab === "tracking"
              ? "選好本次狀態再儲存，才會新增一筆追蹤紀錄；舊紀錄保留在右邊。"
              : <>依 CE Excel 順序排列全部 15 個欄位；<span className="text-destructive">*</span> 為必填。</>}
          </DialogDescription>
        </DialogHeader>

        <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as MaterialEditorTab)} className="material-record-tabs flex min-h-0 min-w-0 flex-1 flex-col">
          <TabsList className="material-record-tablist h-12 w-full shrink-0 justify-start">
            <TabsTrigger value="details" className="h-10">料件資料</TabsTrigger>
            <TabsTrigger value="tracking" className="h-10">狀態追蹤{hasTrackingChanges ? " · 未儲存" : ""}</TabsTrigger>
          </TabsList>
          <div className="material-record-scroll min-h-0 flex-1 overflow-y-auto">
          <TabsContent value="details" forceMount className="material-details-tab flex flex-col gap-4 data-[state=inactive]:hidden">
          <fieldset disabled={isSaving} className="material-details-layout">
        <section data-details-view={detailsView} className="workspace-dialog-section material-ce-section min-w-0 rounded-xl">
          <div className="material-ce-heading">
            <h3 id="material-ce-grid-title" className="text-sm font-semibold">CE Excel 欄位 · 依交付格式順序</h3>
            <div className="material-ce-view-switch" role="group" aria-label="料件資料檢視">
              <Button type="button" size="sm" variant="ghost" aria-pressed={detailsView === "form"} onClick={() => setDetailsView("form")}>表單</Button>
              <Button type="button" size="sm" variant="ghost" aria-pressed={detailsView === "table"} onClick={() => setDetailsView("table")}>表格（一列）</Button>
            </div>
          </div>
          {detailsView === "form" ? <div className="material-ce-form" aria-labelledby="material-ce-grid-title">
            {MATERIAL_CE_EDITOR_FIELDS.map((field, index) => <div key={field.key} data-testid="material-ce-field" data-ce-key={field.key}>
              <MaterialFieldLabel field={field.key} htmlFor={field.id} label={MATERIAL_CE_FIELDS[index].header} required={field.key === "name"} />
              {renderCeControl(field, index)}
            </div>)}
          </div> : <div className="material-ce-table-scroll" role="region" aria-labelledby="material-ce-grid-title" tabIndex={0}>
            <table className="material-ce-table" style={{ width: MATERIAL_CE_EDITOR_FIELDS.reduce((sum, field) => sum + field.width, 0) }}>
              <colgroup>{MATERIAL_CE_EDITOR_FIELDS.map(field => <col key={field.key} style={{ width: field.width }} />)}</colgroup>
              <thead><tr>{MATERIAL_CE_EDITOR_FIELDS.map((field, index) => <th key={field.key} scope="col"><MaterialFieldLabel field={field.key} htmlFor={field.id} label={MATERIAL_CE_FIELDS[index].header} required={field.key === "name"} /></th>)}</tr></thead>
              <tbody><tr>{MATERIAL_CE_EDITOR_FIELDS.map((field, index) => <td key={field.key} data-testid="material-ce-field">
                {renderCeControl(field, index)}
              </td>)}</tr></tbody>
            </table>
          </div>}
          {detailsView === "table" && <p className="mt-2 text-xs text-muted-foreground">全部 15 欄維持同一排，可左右捲動檢視及編輯。</p>}
        </section>

        <section
          aria-label="SPEC 檔案區"
          aria-busy={isUploadingSpec}
          data-testid="material-spec-dropzone"
          data-drag-active={isDraggingSpec}
          className="workspace-dialog-section material-spec-section rounded-xl"
          onDragEnter={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            specDragDepthRef.current += 1;
            if (!readOnly && !isSaving && !isUploadingSpec) setIsDraggingSpec(true);
          }}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = readOnly || isSaving || isUploadingSpec ? "none" : "copy";
          }}
          onDragLeave={(event) => {
            event.preventDefault();
            specDragDepthRef.current = Math.max(0, specDragDepthRef.current - 1);
            if (!specDragDepthRef.current) setIsDraggingSpec(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            event.stopPropagation();
            specDragDepthRef.current = 0;
            setIsDraggingSpec(false);
            if (readOnly || isSaving || isUploadingSpec) return;
            if (Array.from(event.dataTransfer.items ?? []).some((item) => item.webkitGetAsEntry?.()?.isDirectory)) {
              toast({ title: "請拖入文件，而不是資料夾", description: "請開啟資料夾，選取裡面的檔案一起拖入；不必壓縮。", variant: "destructive" });
              return;
            }
            void uploadSpecFile(Array.from(event.dataTransfer.files));
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">SPEC 文件</h3>
            <input ref={specInputRef} type="file" accept={MATERIAL_SPEC_ACCEPT} multiple className="hidden" onChange={(event) => void handleSpecFile(event)} />
            {!readOnly && <Button type="button" data-testid="material-spec-add" disabled={isSaving || isUploadingSpec} aria-busy={isUploadingSpec || undefined} onClick={() => specInputRef.current?.click()} className="h-11">
              {isUploadingSpec ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Upload data-icon="inline-start" aria-hidden="true" />}
              {isUploadingSpec ? `上傳中 ${specProgress.completed}/${specProgress.total}` : "新增 SPEC 檔案"}
            </Button>}
          </div>
          <div data-testid="material-spec-document" className="material-spec-files mt-3" aria-live="polite">
            {getMaterialSpecDocuments(form).map(document => <div className="material-spec-file" key={document.path}>
              <button type="button" className="material-spec-file-open" onClick={() => onOpenSpec({ specDocument: document })} aria-label={`開啟 ${document.name}`}>
                <FileText className="material-spec-file-icon" aria-hidden="true" />
                <span className="material-spec-file-copy"><strong>{document.name}</strong><span>{formatMaterialSpecSize(document.size)} · {document.uploadedBy || "未提供上傳人"}</span></span>
              </button>
              <div className="flex w-full justify-end gap-1 border-t border-border pt-2">
                <Button type="button" variant="outline" size="sm" className="h-9" aria-label={`下載 SPEC ${document.name}`} onClick={() => onOpenSpec({ specDocument: document }, true)}><Download data-icon="inline-start" />下載</Button>
                {!readOnly && <Button type="button" variant="ghost" size="sm" className="h-9" aria-label={`移除 ${document.name}`} disabled={isSaving || isUploadingSpec} onClick={() => setForm(current => withMaterialSpecDocuments(current, getMaterialSpecDocuments(current).filter(item => item.path !== document.path)))}>移除關聯</Button>}
              </div>
            </div>)}
            {getMaterialSpecDocuments(form).length === 0 && <div className="material-spec-empty"><Upload aria-hidden="true" /><span>{readOnly ? "尚未上傳 SPEC" : isDraggingSpec ? "放開滑鼠以上傳所有檔案" : "將多個檔案一起拖放到這裡，或按「新增 SPEC 檔案」"}</span></div>}
          </div>
          {isUploadingSpec && <p role="status" className="mt-2 text-sm">上傳進度 {specProgress.completed}／{specProgress.total}，完成後即可儲存。</p>}
          {specFailures.length > 0 && <div role="alert" className="mt-3 space-y-2 rounded-lg border border-destructive/40 p-3 text-sm"><p>以下檔案未上傳，其他成功檔案已保留：</p><ul className="list-inside list-disc">{specFailures.map((failure, index) => <li key={`${failure.file.name}:${index}`}>{failure.file.name}：{failure.error}</li>)}</ul><Button type="button" variant="outline" size="sm" disabled={readOnly || isSaving || isUploadingSpec} onClick={() => void uploadSpecFile(specFailures.map(failure => failure.file))}>重試失敗檔案</Button></div>}
          {!readOnly && <p className="mt-3 text-xs text-muted-foreground">可一次拖入 10 份以上，不需壓縮。支援 GLB、GLTF、STP、STEP、STL、DWG、DXF、PDF、Office、圖片等；單檔上限 {formatMaterialSpecSize(MATERIAL_SPEC_MAX_BYTES)}。新增檔案會加入清單，不會取代舊檔。</p>}
          {!readOnly && JSON.stringify(getMaterialSpecDocuments(form)) !== JSON.stringify(getMaterialSpecDocuments(record)) && <p className="mt-2 text-xs text-warning">附件清單尚未儲存，請按「儲存資料與追蹤」。</p>}
        </section>

          </fieldset>
          </TabsContent>
          <TabsContent value="tracking" forceMount className="material-tracking-tab data-[state=inactive]:hidden">
              <MaterialTrackingEditor record={form} draft={trackingDraft} onDraftChange={setTrackingDraft} disabled={readOnly || isSaving} defaultAuthor={uploaderName} />
          </TabsContent>
          </div>
        </Tabs>

        {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
        <DialogFooter data-testid="material-record-save-footer" className="shrink-0 gap-2 border-t border-border pt-3">
          <div className="flex flex-wrap gap-2 empty:hidden sm:mr-auto">
            {onAddAlternate && mode !== "create" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="material-add-alternate"
                disabled={!canEdit || isSaving || isUploadingSpec || hasUnsavedChanges}
                title={hasUnsavedChanges ? "先儲存或取消目前的修改，再新增替代料" : "在同一組位號下新增另一家廠商的替代料"}
                onClick={onAddAlternate}
                className="h-11"
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />新增替代料
              </Button>
            )}
            {canAddToPending && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="material-record-add-pending"
                className="h-11 border-primary/45 bg-primary/10 text-primary hover:bg-primary/20"
                disabled={isSaving || isUploadingSpec || trackingDraft.pendingImageReads > 0 || !form.name.trim()}
                aria-busy={savingAction === "pending" || undefined}
                title="儲存目前的修改，並加入待處理料的「其他」分類"
                onClick={() => void handleSave(true)}
              >
                {savingAction === "pending" ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Plus aria-hidden="true" className="mr-1.5 h-3.5 w-3.5" />}
                {savingAction === "pending" ? "加入待處理料中…" : "新增為待處理料"}
              </Button>
            )}
          </div>
          <Button type="button" variant="outline" size="sm" className="h-11" disabled={isSaving} onClick={() => onOpenChange(false)}>
            {readOnly ? "關閉" : "取消"}
          </Button>
          {readOnly ? (
            <Button type="button" size="sm" className="h-11" disabled={!canEdit} onClick={() => onModeChange("edit")}>
              <Pencil className="mr-1.5 h-3.5 w-3.5" />修改這筆
            </Button>
          ) : (
            <Button type="button" size="sm" className="h-11" onClick={() => void handleSave()} disabled={isSaving || isUploadingSpec || trackingDraft.pendingImageReads > 0 || !form.name.trim()} aria-busy={savingAction === "save" || undefined}>
              {savingAction === "save" && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
              {savingAction === "save" ? "儲存中…" : "儲存資料與追蹤"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </TooltipProvider>
  );
}

type MaterialColumnVisibility = Record<MaterialTableColumnKey, boolean>;

interface MaterialRowActions {
  toggleMarked: (key: string) => void;
  toggleExpanded: (key: string) => void;
  copy: (value: string) => void;
  openCreate: (group: MaterialGroup) => void;
  openTracking: (record: MaterialRecord) => void;
  openDetails: (record: MaterialRecord) => void;
  openSpec: (record: MaterialRecord) => void;
  saveNote: SaveMaterialNote;
}

interface VisibleGroupRow {
  locations?: MaterialGroup[];
  isLocation?: boolean;
  standalone?: boolean;
  group: MaterialGroup;
  matchingRecords: MaterialRecord[];
  primaryAlternative: MaterialRecord;
  virtualAlternativeRecord: MaterialRecord | null;
  trackingRecord: MaterialRecord;
  secondaryAlternatives: MaterialRecord[];
  uniqueMpnCount: number;
  searchAlternativeCount?: number;
}

// White-based grid lines stay visible on every custom row colour; the old blue 10% vanished on green rows.
const MATERIAL_CELL_CLASS = "border-r border-white/20 px-2 py-1.5 align-middle";

const stopRowToggle = (event: { stopPropagation: () => void }) => event.stopPropagation();

type SaveMaterialNote = (record: MaterialRecord, note: string, expectedNote: string) => Promise<void>;
type MaterialNoteSaveState = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";

function MaterialNoteCell({
  compact = false,
  disabled,
  onSave,
  record,
}: {
  compact?: boolean;
  disabled: boolean;
  onSave: SaveMaterialNote;
  record: MaterialRecord;
}) {
  const savedNote = record.note ?? "";
  const [value, setValue] = useState(savedNote);
  const [{ phase: saveState, writing }, setSaveStatus] = useState<{ phase: MaterialNoteSaveState; writing: boolean }>({ phase: "idle", writing: false });
  const draft = useRef({
    value: savedNote,
    baseline: savedNote,
    confirmed: savedNote,
    inFlight: null as string | null,
    phase: "idle" as MaterialNoteSaveState,
    composing: false,
    flush: false,
  });
  const timer = useRef<number | null>(null);
  const mounted = useRef(true);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const clearTimer = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const showState = useCallback((phase: MaterialNoteSaveState) => {
    draft.current.phase = phase;
    setSaveStatus({ phase, writing: draft.current.inFlight !== null });
  }, []);
  const showValue = useCallback((text: string) => {
    draft.current.value = text;
    setValue(text);
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearTimer(); };
  }, [clearTimer]);

  useEffect(() => {
    const current = draft.current;
    if (savedNote === current.confirmed) return;
    current.confirmed = savedNote;
    const draftMatchesServer = [current.baseline, savedNote].some(note => note === current.value || note === current.value.trim());
    if (current.inFlight === null && !current.composing && draftMatchesServer) {
      clearTimer();
      current.baseline = savedNote;
      showValue(savedNote);
      showState("idle");
    } else if (savedNote !== current.baseline && savedNote !== current.inFlight) {
      clearTimer();
      showState("conflict");
    }
  }, [clearTimer, savedNote, showState, showValue]);

  const scheduleSave = () => {
    clearTimer();
    timer.current = window.setTimeout(() => { void commit(); }, 650);
  };

  const commit = async (explicit = false, confirmedBaseline?: string) => {
    clearTimer();
    const current = draft.current;
    if (!mounted.current || disabledRef.current || current.composing) return;
    if (current.phase === "conflict" && confirmedBaseline === undefined) return;
    if (current.inFlight !== null) { current.flush = true; return; }
    const next = current.value.trim().slice(0, MATERIAL_NOTE_MAX_LENGTH);
    const expected = confirmedBaseline ?? current.baseline;
    if (current.value === current.confirmed || next === current.confirmed) {
      current.baseline = current.confirmed;
      if (explicit) showValue(current.confirmed);
      if (current.phase !== "saved") showState("idle");
      return;
    }
    if (expected !== current.confirmed) { showState("conflict"); return; }

    if (explicit) showValue(next);
    current.inFlight = next;
    current.baseline = expected;
    showState("saving");
    try {
      await onSave(record, next, expected);
    } catch (error) {
      current.inFlight = null;
      current.flush = false;
      clearTimer();
      if (mounted.current) showState(error instanceof BomRecordConflictError || current.confirmed !== expected ? "conflict" : "error");
      return;
    }

    const flush = current.flush;
    current.flush = false;
    current.inFlight = null;
    if (!mounted.current) return;
    const newerNoteArrived = current.confirmed !== expected && current.confirmed !== next;
    if (!newerNoteArrived) current.confirmed = next;
    current.baseline = next;
    if (current.composing) { showState(newerNoteArrived ? "conflict" : "dirty"); return; }
    if (current.value.trim() === next || current.value.trim() === current.confirmed) {
      clearTimer();
      current.baseline = current.confirmed;
      if (newerNoteArrived) showValue(current.confirmed);
      showState("saved");
    } else if (newerNoteArrived) {
      clearTimer();
      showState("conflict");
    } else {
      showState("dirty");
      if (flush) void commit(true);
      else if (timer.current === null) scheduleSave();
    }
  };

  const changeDraft = (text: string) => {
    const current = draft.current;
    if (text !== current.value) current.flush = false;
    showValue(text);
    if (current.composing) return;
    if (current.inFlight === null && text.trim() === current.confirmed) {
      clearTimer();
      current.baseline = current.confirmed;
      showState("idle");
    } else if (current.phase !== "conflict") {
      if (current.inFlight === null) showState("dirty");
      scheduleSave();
    }
  };

  return (
    <div
      className={cn("min-w-0", compact && "w-full")}
      onClick={stopRowToggle}
      onPointerDown={stopRowToggle}
    >
      <div className="relative">
        <Input
          aria-label={`編輯 ${record.refDes || record.name || "料件"} Note`}
          data-testid="material-note-input"
          disabled={disabled}
          maxLength={MATERIAL_NOTE_MAX_LENGTH}
          placeholder={disabled ? "僅供檢視" : "新增 Note"}
          title={value || (disabled ? "僅供檢視" : "停打後自動儲存，也可按 Enter")}
          value={value}
          onBlur={() => { if (draft.current.phase !== "error") void commit(true); }}
          onChange={(event) => changeDraft(event.target.value)}
          onCompositionStart={() => { clearTimer(); draft.current.composing = true; }}
          onCompositionEnd={(event) => { draft.current.composing = false; changeDraft(event.currentTarget.value); }}
          onKeyDown={(event) => {
            const current = draft.current;
            if (current.composing || event.nativeEvent?.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") {
              event.preventDefault();
              void commit(true);
            } else if (event.key === "Escape") {
              event.preventDefault();
              clearTimer();
              current.baseline = current.confirmed;
              showValue(current.inFlight ?? current.confirmed);
              showState(current.inFlight === null ? "idle" : "saving");
              event.currentTarget.blur();
            }
          }}
          className={cn(
            "h-8 min-w-0 border-white/20 bg-black/15 pr-7 text-xs text-slate-100 placeholder:text-slate-500 hover:border-cyan-300/35 focus-visible:border-cyan-300 focus-visible:ring-cyan-300/25",
            saveState === "error" && "border-rose-400/70 focus-visible:border-rose-300 focus-visible:ring-rose-400/25",
            saveState === "conflict" && "border-warning/70",
            compact && "h-10 bg-[#071522] text-sm",
          )}
        />
        <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" aria-live="polite">
          {saveState === "dirty" && <span className="block size-2 rounded-full bg-warning" aria-label="Note 等待儲存" />}
          {saveState === "saving" && <RotateCcw className="h-3.5 w-3.5 animate-spin text-cyan-300 motion-reduce:animate-none" aria-label="Note 儲存中" />}
          {saveState === "saved" && <Check className="h-3.5 w-3.5 text-emerald-300" aria-label="Note 已儲存" />}
          {saveState === "error" && <TriangleAlert className="h-3.5 w-3.5 text-rose-300" aria-label="Note 儲存失敗" />}
        </span>
      </div>
      {saveState === "error" && (
        <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-destructive">
          <span>儲存失敗</span>
          <Button type="button" size="sm" variant="ghost" disabled={disabled} className="min-h-11 lg:min-h-8" onClick={() => { void commit(true); }}>重試</Button>
        </div>
      )}
      {saveState === "conflict" && (
        <div className="mt-1 space-y-1 rounded-md border border-warning/40 bg-card p-2 text-xs" role="status">
          <p className="font-semibold text-warning">他人已更新，草稿已保留</p>
          {savedNote !== draft.current.baseline ? (
            <>
              <p className="max-h-24 overflow-auto whitespace-pre-wrap break-words"><span className="block text-muted-foreground">最新備註</span>{savedNote || "（空白）"}</p>
              <div className="flex flex-wrap gap-1">
                <Button type="button" size="sm" variant="outline" disabled={writing} className="min-h-11 px-2 lg:min-h-8" onClick={() => {
                  draft.current.baseline = draft.current.confirmed;
                  showValue(draft.current.confirmed);
                  showState("idle");
                }}>採用最新</Button>
                <Button type="button" size="sm" data-testid="material-note-keep-draft" disabled={disabled || writing} className="min-h-11 px-2 lg:min-h-8" onClick={() => { void commit(true, savedNote); }}>儲存我的草稿</Button>
              </div>
            </>
          ) : <div className="flex flex-wrap items-center gap-1"><span>暫時讀不到最新備註</span><Button type="button" size="sm" variant="outline" disabled={disabled || writing} className="min-h-11 px-2 lg:min-h-8" onClick={() => { void commit(true, savedNote); }}>重試儲存</Button></div>}
        </div>
      )}
    </div>
  );
}

const MaterialGroupRow = memo(function MaterialGroupRow({
  row,
  itemValue,
  expanded,
  locatedRecordId,
  editingNames,
  latestRecordUpdate,
  latestUpdater,
  colorTheme,
  columns,
  canEditNote,
  markedLocationIds,
  markDisabled,
  actions,
}: {
  row: VisibleGroupRow;
  itemValue: number;
  expanded: boolean;
  locatedRecordId?: string;
  editingNames: string;
  latestRecordUpdate: string;
  latestUpdater: string;
  colorTheme: BomTableColorTheme;
  columns: MaterialColumnVisibility;
  canEditNote: boolean;
  markedLocationIds: string;
  markDisabled: boolean;
  actions: MaterialRowActions;
}) {
  const { group, matchingRecords, primaryAlternative, virtualAlternativeRecord, secondaryAlternatives, standalone } = row;
  const isAlternateRow = Boolean(standalone && primaryAlternative.id !== group.primaryRecord.id);
  const mustApply = group.requiresApplication;
  const primaryReady = Boolean(primaryAlternative?.isPreferred && !primaryAlternative.isRisk);
  const availableAlternativeCount = secondaryAlternatives.filter((record) => record.isPreferred && !record.isRisk).length;
  const hasLocations = (row.locations?.length ?? 0) > 1;
  const markedIds: string[] = JSON.parse(markedLocationIds);
  const marked = markedIds.length === 0 ? false : markedIds.length === (row.locations?.length ?? 1) ? true : "indeterminate";
  const hasAlternatives = secondaryAlternatives.length > 0 || hasLocations;
  const groupRefDes = hasLocations ? group.displayRef : primaryAlternative?.refDes || group.primaryRecord.refDes || group.primaryRecord.refGroup || "-";
  const groupRefValues = splitRefDesignators(groupRefDes);
  const materialRefValues = splitRefDesignators(group.displayRef || groupRefDes);
  const materialMpnValues = group.records
    .flatMap((record) => [getDisplayMpn(record), record.manufacturerPartNumberAlt || ""])
    .filter(Boolean);
  const primaryMpn = primaryAlternative ? getDisplayMpn(primaryAlternative) : "";
  // The main row shows the same Excel columns as the CE workbook, read from the
  // first matching record of the group (the alternatives expand below it).
  const statusRecord = primaryAlternative ?? group.primaryRecord;
  const partSpec = statusRecord.partSpec || "";
  const valueClassName = primaryReady ? "text-emerald-100" : mustApply ? "text-amber-100" : "text-cyan-100";
  const iconClassName = primaryReady ? "text-emerald-300" : mustApply ? "text-amber-300" : "text-cyan-300";
  const mainRowStyle = buildTableRowStyle(isAlternateRow ? colorTheme.alternative : colorTheme.primary, {
    backgroundAlpha: isAlternateRow ? 0.18 : mustApply ? 0.56 : primaryReady ? 0.52 : 0.48,
    hoverAlpha: isAlternateRow ? 0.26 : mustApply ? 0.64 : primaryReady ? 0.6 : 0.56,
    accentAlpha: 0.95,
  });
  const updateTitle = latestRecordUpdate
    ? `最後修改：${latestUpdater ? `${latestUpdater} · ` : ""}${formatTimestamp(latestRecordUpdate)}`
    : "修改這列的料件資料（廠商、MPN、實體料號、備註）";
  const expandLabel = hasLocations ? `${expanded ? "收合" : "展開"} ${row.locations!.length} 個使用位置` : hasAlternatives ? `${expanded ? "收合" : "展開"} ${secondaryAlternatives.length} 筆替代料` : "沒有替代料";

  return (
    <><tbody>
      <tr
        data-material-kind={isAlternateRow ? "alternative" : "primary"}
        data-record-id={primaryAlternative.id}
        data-nv-bom-located={locatedRecordId === primaryAlternative.id ? locatedRecordId : undefined}
        tabIndex={locatedRecordId === primaryAlternative.id ? -1 : undefined}
        onClick={() => !row.isLocation && hasAlternatives && actions.toggleExpanded(group.key)}
        style={mainRowStyle}
        className={cn(
          "group/material-row border-b border-white/20 text-slate-200 transition-colors",
          hasAlternatives ? "cursor-pointer" : "cursor-default",
          "bg-[var(--material-row-solid)] hover:bg-[var(--material-row-hover-solid)]",
        )}
      >
        <td className={MATERIAL_CELL_CLASS} onClick={stopRowToggle}>
          <label className="mx-auto flex min-h-9 w-9 cursor-pointer items-center justify-center">
            <Checkbox aria-label={`個人標記 ${group.displayRef}`} checked={marked} disabled={markDisabled} onCheckedChange={() => actions.toggleMarked(group.key)} className="material-mark-checkbox h-[18px] w-[18px]" />
          </label>
        </td>
        {columns.item && (
          <td data-material-cell="item" aria-label={isAlternateRow ? `主料 ${itemValue} 的替代料` : undefined} className={cn(MATERIAL_CELL_CLASS, "text-center font-mono text-[13px] font-semibold text-slate-100")}>
            {!isAlternateRow && itemValue}
          </td>
        )}
        {columns.name && (
          <td data-material-cell="name" className="material-sticky-name relative overflow-hidden border-r border-blue-400/10 px-2 py-1.5">
            <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-[var(--material-row-accent)]" />
            <div className="flex items-center gap-1.5 pl-1">
              <button
                type="button"
                disabled={!hasAlternatives || row.isLocation}
                aria-expanded={hasAlternatives ? expanded : undefined}
                aria-label={expandLabel}
                title={expandLabel}
                onClick={(event) => {
                  event.stopPropagation();
                  actions.toggleExpanded(group.key);
                }}
                className={cn(
                  "flex h-5 w-5 flex-none items-center justify-center rounded border disabled:cursor-default",
                  hasAlternatives
                    ? expanded
                      ? "border-blue-300/40 bg-blue-400/20 text-blue-200"
                      : "border-blue-400/20 bg-blue-400/10 text-blue-300"
                    : "border-transparent bg-transparent text-transparent",
                )}
              >
                {hasAlternatives ? expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" /> : null}
              </button>
              <div className="min-w-0 flex-1">
                <MaterialIdentityHover
                  assemblyName={group.assemblyName || ""}
                  manufacturer={primaryAlternative?.manufacturer || group.primaryRecord.manufacturer || ""}
                  mpnValues={materialMpnValues}
                  name={(standalone ? statusRecord.name : group.name) || ""}
                  qty={group.qty}
                  refValues={materialRefValues}
                />
                {hasLocations && <span className="block text-xs font-semibold text-primary">{row.locations!.length} 個使用位置 · 點擊展開</span>}
                {row.isLocation && <span className="block truncate text-xs text-muted-foreground">位置：{group.displayRef} · {group.assemblyName || group.sectionName}</span>}
              </div>
              <MaterialApplicationExemptionBadge record={statusRecord} />
            </div>
            {!row.isLocation && Boolean(row.searchAlternativeCount) && <button type="button" onClick={event => { event.stopPropagation(); actions.toggleExpanded(group.key); }} className="mt-1 block text-xs font-semibold text-primary hover:underline">命中替代料 {row.searchAlternativeCount} 筆 · {expanded ? "收合" : "展開查看"}</button>}
          </td>
        )}
        {columns.qty && (
          <td data-material-cell="qty" className={cn(MATERIAL_CELL_CLASS, "text-center font-mono text-[13px] font-bold text-slate-100")}>
            {group.qty}
          </td>
        )}
        {columns.refDes && (
          <td data-material-cell="refDes" className={MATERIAL_CELL_CLASS} onClick={stopRowToggle}>
            <CompactHoverValue
              label="REF DES"
              values={groupRefValues.length > 0 ? groupRefValues : groupRefDes}
              maxItems={1}
              onCopy={groupRefDes !== "-" ? () => actions.copy(groupRefDes) : undefined}
              previewClassName="font-mono text-[13px] font-semibold leading-5 text-sky-200 group-hover:text-sky-100"
            />
          </td>
        )}
        {columns.mpn && (
          <td data-material-cell="mpn" className={MATERIAL_CELL_CLASS}>
            {primaryAlternative ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  if (primaryMpn) actions.copy(primaryMpn);
                }}
                className="group flex w-full min-w-0 items-center gap-1.5 text-left"
                title={primaryMpn ? `複製 MPN：${primaryMpn}` : "尚未填 MPN"}
              >
                <span className={cn("min-w-0 truncate font-mono text-[13px] font-semibold leading-5", primaryMpn ? valueClassName : "text-amber-300")}>
                  {primaryMpn || "未填 MPN"}
                </span>
                {primaryMpn && <Copy className={cn("material-copy-icon h-3.5 w-3.5 flex-none opacity-60 group-hover:opacity-100", iconClassName)} />}
              </button>
            ) : (
              <span className="text-xs font-semibold text-amber-300">尚未建立首選資料</span>
            )}
          </td>
        )}
        {columns.manufacturer && (
          <td data-material-cell="manufacturer" className={MATERIAL_CELL_CLASS}>
            <MaterialSourceText value={statusRecord.manufacturer} label="Manufacturer" />
          </td>
        )}
        {columns.sourcingStatus && (
          <td data-material-cell="sourcingStatus" className={MATERIAL_CELL_CLASS}>
            <MaterialSourceText value={statusRecord.sourcingStatus} label="Sourcing Status" chip />
          </td>
        )}
        {columns.virtual && (
          <td data-material-cell="virtual" className={MATERIAL_CELL_CLASS} onClick={stopRowToggle}>
            {virtualAlternativeRecord && (
              <VirtualAlternativeValue value={virtualAlternativeRecord.virtualAlternative ?? ""} onCopy={actions.copy} />
            )}
          </td>
        )}
        {columns.physical && (
          <td data-material-cell="physical" className={MATERIAL_CELL_CLASS}>
            {primaryAlternative?.partNumber ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  actions.copy(primaryAlternative.partNumber);
                }}
                className="group flex w-full min-w-0 items-center gap-1.5 text-left"
                title={`複製實體料號：${primaryAlternative.partNumber}`}
              >
                <span className={cn("min-w-0 truncate font-mono text-[13px] font-semibold leading-5", valueClassName)}>{primaryAlternative.partNumber}</span>
                <Copy className={cn("material-copy-icon h-3.5 w-3.5 flex-none opacity-60 group-hover:opacity-100", iconClassName)} />
              </button>
            ) : (
              <span className={cn("text-xs font-semibold leading-5", isMeManufacturedRecord(statusRecord) ? 'text-primary' : 'text-amber-300')}>{isMeManufacturedRecord(statusRecord) ? ME_APPLICATION_EXEMPTION_LABEL : '實體料號未提供'}</span>
            )}
          </td>
        )}
        {columns.partName && (
          <td data-material-cell="partName" className={MATERIAL_CELL_CLASS}>
            <MaterialSourceText value={statusRecord.partName} label="Part Name" />
          </td>
        )}
        {columns.partSpec && (
          <td data-material-cell="partSpec" className={MATERIAL_CELL_CLASS}>
            <div className="flex min-w-0 items-center gap-1">
              <MaterialSourceText value={partSpec} label="Part Spec" />
              {getMaterialSpecDocuments(statusRecord).length > 0 && (
                <button
                  type="button"
                  onClick={(event) => { event.stopPropagation(); actions.openSpec(statusRecord); }}
                  title={`開啟 ${getMaterialSpecDocuments(statusRecord).length} 份 SPEC：${getMaterialSpecDocuments(statusRecord).map(document => document.name).join("、")}`}
                  aria-label={`開啟 ${getMaterialSpecDocuments(statusRecord).length} 份 SPEC`}
                  className="inline-flex h-6 w-6 flex-none items-center justify-center rounded-md border border-primary/35 bg-primary/15 text-primary hover:bg-primary/25"
                >
                  <Paperclip className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </td>
        )}
        {columns.schematicPart && (
          <td data-material-cell="schematicPart" className={MATERIAL_CELL_CLASS}>
            <MaterialSourceText value={statusRecord.schematicPart} label="Schematic_Part" mono />
          </td>
        )}
        {columns.footprint && (
          <td data-material-cell="footprint" className={MATERIAL_CELL_CLASS}>
            <MaterialSourceText value={statusRecord.pcbFootprint} label="PCB_Footprint" mono />
          </td>
        )}
        {columns.phaseOut && (
          <td data-material-cell="phaseOut" className={MATERIAL_CELL_CLASS}><PhaseOutStatus record={statusRecord} /></td>
        )}
        {columns.partUsage && (
          <td data-material-cell="partUsage" className={MATERIAL_CELL_CLASS}>
            <PartUsageStatus record={statusRecord} />
          </td>
        )}
        {columns.actions && (
          <td
            data-material-cell="actions"
            className="border-r border-white/20 px-2 py-1.5"
            data-testid="material-data-update-cell"
            onClick={stopRowToggle}
          >
            <div className="min-w-0" data-testid="material-tracking-update-control" title={updateTitle}>
              <div className="min-w-0 flex-1" data-material-cell="tracking">
                <TrackingHistoryCell record={statusRecord} onOpen={actions.openTracking} onEdit={actions.openDetails} embedded />
              </div>
            </div>
            {editingNames && (
              <p data-testid="material-row-editing" className="truncate rounded border border-amber-300/28 bg-amber-400/12 px-1 text-[10px] font-bold leading-4 text-amber-100" title={`${editingNames} 正在編輯`}>
                {editingNames.split("、")[0]} 編輯中
              </p>
            )}
          </td>
        )}
        {columns.note && (
          <td data-material-cell="note" className={MATERIAL_CELL_CLASS} onClick={stopRowToggle}>
            <MaterialNoteCell
              key={statusRecord.id}
              disabled={!canEditNote}
              onSave={actions.saveNote}
              record={statusRecord}
            />
          </td>
        )}
      </tr>
      </tbody>
      {expanded && hasLocations && row.locations!.map(location => (
        <MaterialGroupRow key={location.key} row={{ ...row, group: location, locations: undefined, isLocation: true, matchingRecords: getSortedAlternatives(location), primaryAlternative: location.primaryRecord, virtualAlternativeRecord: location.primaryRecord, secondaryAlternatives: getSortedAlternatives(location).slice(1) }} itemValue={itemValue} expanded locatedRecordId={locatedRecordId} editingNames={editingNames} latestRecordUpdate={latestRecordUpdate} latestUpdater={latestUpdater} colorTheme={colorTheme} columns={columns} canEditNote={canEditNote} markedLocationIds={JSON.stringify(markedIds.includes(location.primaryRecord.id) ? [location.primaryRecord.id] : [])} markDisabled={markDisabled} actions={actions} />
      ))}
      {expanded && !hasLocations && (
        <tbody><CompactAlternativeRows
          group={group}
          records={matchingRecords}
          primaryRecord={primaryAlternative}
          itemValue={itemValue}
          locatedRecordId={locatedRecordId}
          colorTheme={colorTheme}
          columns={columns}
          onCopy={actions.copy}
          onOpenTracking={actions.openTracking}
          onOpenDetails={actions.openDetails}
          onSaveNote={actions.saveNote}
          noteDisabled={!canEditNote}
        /></tbody>
      )}
    </>
  );
});

function CompactAlternativeRows({
  group,
  records,
  primaryRecord,
  itemValue,
  locatedRecordId,
  colorTheme,
  columns,
  onCopy,
  onOpenTracking,
  onOpenDetails,
  onSaveNote,
  noteDisabled,
}: {
  group: MaterialGroup;
  records: MaterialRecord[];
  primaryRecord: MaterialRecord;
  itemValue: number;
  locatedRecordId?: string;
  colorTheme: BomTableColorTheme;
  columns: MaterialColumnVisibility;
  onCopy: (value: string) => void;
  onOpenTracking: (record: MaterialRecord) => void;
  onOpenDetails: (record: MaterialRecord) => void;
  onSaveNote: SaveMaterialNote;
  noteDisabled: boolean;
}) {
  const alternatives = records.filter((record) => record.id !== primaryRecord.id);
  const groupRefDes = primaryRecord.refDes || primaryRecord.refGroup || "-";
  const refValues = splitRefDesignators(groupRefDes);

  return (
    <>
      {alternatives.map((record, index) => {
        const preferred = record.isPreferred && !record.isRisk;
        const rowColor = preferred ? colorTheme.alternative : colorTheme.secondary;
        const rowStyle = {
          ...buildTableRowStyle(rowColor, {
            backgroundAlpha: preferred ? 0.18 : 0.12,
            hoverAlpha: preferred ? 0.26 : 0.18,
            accentAlpha: 0.9,
          }),
          boxShadow: `inset 4px 0 0 ${withAlpha(rowColor, 0.9)}`,
        } as CSSProperties;

        return (
          <tr
            key={record.id}
            data-material-kind="alternative"
            data-nv-bom-located={locatedRecordId === record.id ? locatedRecordId : undefined}
            tabIndex={locatedRecordId === record.id ? -1 : undefined}
            style={rowStyle}
            className={cn(
              "group/material-row border-b border-white/15 text-slate-200 transition-colors",
              "bg-[var(--material-row-solid)] hover:bg-[var(--material-row-hover-solid)]"
            )}
          >
            <td className={MATERIAL_CELL_CLASS} aria-label="沿用主料的個人標記" />
            {columns.item && (
              <td className={MATERIAL_CELL_CLASS} aria-label={`主料 ${itemValue} 的替代料 ${index + 1}`} />
            )}
            {columns.name && (
              <td className={cn(MATERIAL_CELL_CLASS, "material-sticky-name")}>
                <div className="flex min-w-0 items-center gap-2 pl-4">
                  <span
                    className={cn("flex h-6 min-w-6 flex-none items-center justify-center rounded-md px-1 font-mono text-[11px] font-black", preferred ? "text-slate-950" : "text-slate-100")}
                    style={{ backgroundColor: preferred ? withAlpha(colorTheme.alternative, 0.92) : withAlpha(colorTheme.secondary, 0.46) }}
                    title={`替代料 #${index + 1}`}
                  >
                    #{index + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-slate-300" title={record.name || group.name}>{record.name || group.name || "未命名料件"}</span>
                  <MaterialApplicationExemptionBadge record={record} />
                  {preferred && (
                    <span
                      className="flex-none rounded-full px-2 text-[11px] font-bold leading-5 text-slate-50"
                      style={{
                        border: `1px solid ${withAlpha(colorTheme.alternative, 0.45)}`,
                        backgroundColor: withAlpha(colorTheme.alternative, 0.28),
                      }}
                    >
                      已建料候選
                    </span>
                  )}
                </div>
              </td>
            )}
            {columns.qty && (
              <td className={cn(MATERIAL_CELL_CLASS, "text-center font-mono text-[13px] text-slate-300")}>{record.qty || group.qty}</td>
            )}
            {columns.refDes && (
              <td className={MATERIAL_CELL_CLASS}>
                <CompactHoverValue
                  label="REF DES"
                  values={refValues.length > 0 ? refValues : groupRefDes}
                  maxItems={1}
                  onCopy={groupRefDes !== "-" ? () => onCopy(groupRefDes) : undefined}
                  previewClassName="font-mono text-[13px] font-semibold leading-5 text-sky-200 group-hover:text-sky-100"
                />
              </td>
            )}
            {columns.mpn && (
              <td className={MATERIAL_CELL_CLASS}>
                {record.manufacturerPartNumber ? (
                  <button type="button" onClick={() => onCopy(record.manufacturerPartNumber)} className="group flex w-full min-w-0 flex-col text-left" title={`複製 MPN：${record.manufacturerPartNumber}`}>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="min-w-0 truncate font-mono text-[13px] font-black leading-5 text-blue-200 group-hover:text-blue-100">{record.manufacturerPartNumber}</span>
                      <Copy className="material-copy-icon h-3.5 w-3.5 flex-none text-blue-400 opacity-60 group-hover:opacity-100" />
                    </span>
                    {record.manufacturerPartNumberAlt && <span className="truncate font-mono text-xs leading-4 text-slate-500" title={`舊檔第二 MPN：${record.manufacturerPartNumberAlt}`}>舊檔第二 MPN：{record.manufacturerPartNumberAlt}</span>}
                  </button>
                ) : (
                  <span className="text-xs font-bold text-amber-300">未填 MPN</span>
                )}
              </td>
            )}
            {columns.manufacturer && (
              <td className={MATERIAL_CELL_CLASS}><MaterialSourceText value={record.manufacturer} label="Manufacturer" /></td>
            )}
            {columns.sourcingStatus && (
              <td className={MATERIAL_CELL_CLASS}><MaterialSourceText value={record.sourcingStatus} label="Sourcing Status" chip /></td>
            )}
            {columns.virtual && (
              <td className={MATERIAL_CELL_CLASS}>
                <VirtualAlternativeValue value={record.virtualAlternative ?? ""} onCopy={onCopy} />
              </td>
            )}
            {columns.physical && (
              <td className={MATERIAL_CELL_CLASS}>
                {record.partNumber ? (
                  <button type="button" onClick={() => onCopy(record.partNumber)} className="group flex w-full min-w-0 items-center gap-1.5 text-left" title={`複製實體料號：${record.partNumber}`}>
                    <span className="min-w-0 truncate font-mono text-[13px] font-black leading-5 text-cyan-200">{record.partNumber}</span>
                    <Copy className="material-copy-icon h-3.5 w-3.5 flex-none text-cyan-300 opacity-60 group-hover:opacity-100" />
                  </button>
                ) : (
                  <span className={cn("text-xs font-bold leading-5", isMeManufacturedRecord(record) ? 'text-primary' : 'text-amber-300')}>{isMeManufacturedRecord(record) ? ME_APPLICATION_EXEMPTION_LABEL : '實體料號未提供'}</span>
                )}
              </td>
            )}
            {columns.partName && (
              <td className={MATERIAL_CELL_CLASS}><MaterialSourceText value={record.partName} label="Part Name" /></td>
            )}
            {columns.partSpec && (
              <td className={MATERIAL_CELL_CLASS}><MaterialSourceText value={record.partSpec || group.partSpec} label="Part Spec" /></td>
            )}
            {columns.schematicPart && (
              <td className={MATERIAL_CELL_CLASS}><MaterialSourceText value={record.schematicPart} label="Schematic_Part" mono /></td>
            )}
            {columns.footprint && (
              <td className={MATERIAL_CELL_CLASS}><MaterialSourceText value={record.pcbFootprint} label="PCB_Footprint" mono /></td>
            )}
            {columns.phaseOut && (
              <td className={MATERIAL_CELL_CLASS}><PhaseOutStatus record={record} /></td>
            )}
            {columns.partUsage && (
              <td className={MATERIAL_CELL_CLASS}><PartUsageStatus record={record} /></td>
            )}
            {columns.actions && (
              <td className="border-r border-white/20 px-2 py-1.5" onClick={stopRowToggle}>
                <div className="min-w-0">
                  <TrackingHistoryCell record={record} onOpen={onOpenTracking} onEdit={onOpenDetails} embedded />
                </div>
              </td>
            )}
            {columns.note && (
              <td className={MATERIAL_CELL_CLASS} onClick={stopRowToggle}>
                <MaterialNoteCell disabled={noteDisabled} onSave={onSaveNote} record={record} />
              </td>
            )}
          </tr>
        );
      })}
    </>
  );
}

/** The three report formats, and "others" for the list without resistors and capacitors. */
type MaterialExportKind = "excel" | "html" | "zip" | "others";

/** The whole BOM without resistors and capacitors, fixed when the export window opens. */
interface MaterialOtherPartsExport {
  capacitors: number;
  resistors: number;
  snapshot: MaterialReportSnapshot | null;
}

function MaterialExportDialog({
  activeFormat,
  onExport,
  onExportOtherParts,
  onOpenChange,
  open,
  otherParts,
  progress,
  snapshot,
}: {
  activeFormat: MaterialExportKind | null;
  onExport: (format: "excel" | "html" | "zip") => void;
  onExportOtherParts: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  otherParts: MaterialOtherPartsExport | null;
  progress: MaterialExportProgress | null;
  snapshot: MaterialReportSnapshot | null;
}) {
  const progressLabel = (() => {
    if (!progress) return "查詢結果已固定，可用同一份資料產生不同格式。";
    if (progress.phase === "images") {
      return `正在處理圖片 ${progress.current ?? 0} / ${progress.total ?? 0}`;
    }
    if (progress.phase === "excel") return "正在產生 Excel";
    if (progress.phase === "html") return "正在產生 HTML";
    if (progress.phase === "complete") return "報表已完成";
    return "正在整理資料";
  })();

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!activeFormat) onOpenChange(nextOpen); }}>
      <DialogContent className="max-w-3xl gap-4 p-5 text-base sm:p-7">
        <DialogHeader>
          <DialogTitle>匯出主管報表</DialogTitle>
          <DialogDescription>
            三種格式用同一份固定查詢結果，匯出期間不會重新查詢或改動原始資料。
          </DialogDescription>
        </DialogHeader>

        {snapshot ? (
          <div className="space-y-3">
            <dl className="grid grid-cols-3 divide-x divide-border rounded-2xl border border-border bg-background/40 text-center">
              {[
                ["原始主料", snapshot.originalGroupCount],
                ["篩選後主料", snapshot.filteredGroupCount],
                ["匯出明細", snapshot.rows.length],
              ].map(([label, value]) => (
                <div key={label} className="px-3 py-2.5">
                  <dt className="text-[11px] text-muted-foreground">{label}</dt>
                  <dd className="font-mono text-lg font-semibold text-foreground">{Number(value).toLocaleString()}</dd>
                </div>
              ))}
            </dl>

            <dl className="space-y-1.5 rounded-2xl border border-border bg-background/40 px-4 py-3 text-sm">
              <div className="flex gap-3"><dt className="w-16 flex-none text-muted-foreground">BOM</dt><dd className="min-w-0 truncate text-foreground" title={snapshot.workspaceName}>{snapshot.workspaceName}</dd></div>
              <div className="flex gap-3"><dt className="w-16 flex-none text-muted-foreground">匯出人</dt><dd className="min-w-0 truncate text-foreground">{snapshot.exportedBy} · {formatTimestamp(snapshot.dataAsOf)}</dd></div>
              <div className="flex gap-3"><dt className="w-16 flex-none text-muted-foreground">範圍</dt><dd className="flex min-w-0 flex-wrap items-center gap-1.5"><span className="text-foreground">{snapshot.scopeLabel}</span>{(snapshot.filterSummary.length > 0 ? snapshot.filterSummary : ["全部資料"]).map((filter) => (
                <span key={filter} className={cn(CHIP_BASE, CHIP_TONES.neutral)}>{filter}</span>
              ))}</dd></div>
            </dl>

            <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status" aria-live="polite">
              {activeFormat && <RotateCcw className="h-3.5 w-3.5 animate-spin text-primary" />}
              {progressLabel}
            </p>

            <div className="grid gap-2 sm:grid-cols-3">
              <Button type="button" disabled={Boolean(activeFormat)} onClick={() => onExport("excel")} className="h-10">
                <FileSpreadsheet className="mr-2 h-4 w-4" />{activeFormat === "excel" ? "產生中" : "Excel"}
              </Button>
              <Button type="button" variant="secondary" disabled={Boolean(activeFormat)} onClick={() => onExport("html")} className="h-10">
                <FileCode2 className="mr-2 h-4 w-4" />{activeFormat === "html" ? "產生中" : "HTML"}
              </Button>
              <Button type="button" variant="secondary" disabled={Boolean(activeFormat)} onClick={() => onExport("zip")} className="h-10">
                <FileArchive className="mr-2 h-4 w-4" />{activeFormat === "zip" ? "封裝中" : "HTML + 圖片 ZIP"}
              </Button>
            </div>

            {otherParts && (
              <section
                aria-labelledby="material-export-others-title"
                className="flex flex-col gap-3 rounded-2xl border border-border bg-background/40 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                data-testid="material-export-others"
              >
                <div className="min-w-0 space-y-1">
                  <h3 id="material-export-others-title" className="text-sm font-semibold text-foreground">電阻、電容以外的料</h3>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {otherParts.snapshot
                      ? <>整份 BOM，不看上面的篩選。主料 <span className="font-mono text-foreground">{otherParts.snapshot.filteredGroupCount.toLocaleString()}</span> 組、明細 <span className="font-mono text-foreground">{otherParts.snapshot.rows.length.toLocaleString()}</span> 筆；不含電阻 {otherParts.resistors.toLocaleString()} 組、電容 {otherParts.capacitors.toLocaleString()} 組。</>
                      : "這份 BOM 只有電阻和電容，沒有其他料可以列。"}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  className="h-10 flex-none"
                  data-testid="material-export-others-button"
                  disabled={Boolean(activeFormat) || !otherParts.snapshot}
                  onClick={onExportOtherParts}
                  title="把整份 BOM 裡電阻、電容以外的料（含替代料）列成一張 Excel 清單，不受目前篩選影響。電阻、電容依位號判斷：R／PR 是電阻、C／PC 是電容；位號看不出時，看品名開頭是不是 RES、CAP、MLCC（CHIP RES、CHIP CAP 也算）。"
                >
                  <ListFilter className="mr-2 h-4 w-4" />{activeFormat === "others" ? "產生中" : "匯出清單（Excel）"}
                </Button>
              </section>
            )}
          </div>
        ) : (
          <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">尚未建立報表快照。</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function MaterialRequestPage() {
  const isCompactLayout = useIsCompactLayout();
  const [mobileView, setMobileView] = useState<"cards" | "table">("cards");
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [mobileFilterColumn, setMobileFilterColumn] = useState<ColumnFilterKey>("manufacturer");
  const [bomWorkspaces, setBomWorkspaces] = useState<BomWorkspace[]>(() => [createDefaultBomWorkspace()]);
  const [collaborationStatus, setCollaborationStatus] = useState<CollaborationStatus>("checking");
  // A link to a located part (bomLocate…) opens on the version that part belongs to.
  const [activeBomId, setActiveBomId] = useState(() => (typeof window !== "undefined" && readBomLocateLocation(window.location.search)?.workspaceId) || loadActiveBomId());
  // See loadActiveBomFollowsCurrent. A link to one version (bomLocate) pins that version.
  const followsCurrentRef = useRef(typeof window !== "undefined" && readBomLocateLocation(window.location.search) ? false : loadActiveBomFollowsCurrent());
  // This page's own switch or upload changes the current version too; no "someone else switched" notice for those.
  const ownVersionChangeUntilRef = useRef(0);
  const [showMarkedOnly, setShowMarkedOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
  const [searchColumn, setSearchColumn] = useState<ColumnFilterKey | "all">("all");
  const [columnFilters, setColumnFilters] = useState<MaterialColumnFilters>(EMPTY_COLUMN_FILTERS);
  const [availability, setAvailability] = useState<AvailabilityFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("reference");
  const [columnSort, setColumnSort] = useState<MaterialColumnSort<ColumnFilterKey> | null>(null);
  const sortLabel = columnSort ? `${COLUMN_FILTER_LABELS[columnSort.key]} ${columnSort.direction === "asc" ? "A → Z" : "Z → A"}` : SORT_MODE_LABELS[sortMode];
  const sortSelectValue = columnSort ? `column:${columnSort.key}:${columnSort.direction}` : sortMode;
  const selectTableSort = (value: string) => {
    if (value.startsWith("column:")) {
      const [, key, direction] = value.split(":");
      setColumnSort(restoreMaterialColumnSort({ key, direction }, FILTER_KEYS));
    } else if (value in SORT_MODE_LABELS) {
      setSortMode(value as SortMode);
      setColumnSort(null);
    }
    setPage(1);
  };
  const sortSelectItems = <>
    <SelectGroup><SelectLabel>主料排序</SelectLabel>{Object.entries(SORT_MODE_LABELS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectGroup>
    <SelectGroup><SelectLabel>主料欄位排序</SelectLabel>{COLUMN_SORT_OPTIONS.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectGroup>
  </>;
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => isCompactLayout ? 25 : 50);
  const [columnWidths, setColumnWidths] = useState(loadColumnWidths);
  const [tableSettingsOpen, setTableSettingsOpen] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  // A link carrying an open comparison (bomDiff…) reopens BOM 版本管理 on it.
  const [bomManagerOpen, setBomManagerOpen] = useState(() => typeof window !== "undefined" && readBomDiffLocation(window.location.search) !== null);
  const [nvBomTableLocation, setNvBomTableLocation] = useState<BomTableLocation | null>(null);
  // A comparison asked for a part of a version that is still loading: located once that version is on screen.
  const [pendingBomLocation, setPendingBomLocation] = useState<BomTableLocation | null>(() => {
    const linked = typeof window !== "undefined" ? readBomLocateLocation(window.location.search) : null;
    return linked ? { id: linked.recordId, workspaceId: linked.workspaceId, refDes: "", mpn: "", manufacturer: "", physicalPartNumber: "", virtualPartNumber: "", returnDiff: linked.returnTo } : null;
  });
  // The saved per-BOM view is restored first; a location applied before that would be wiped by the restored filters.
  const [restoredViewBomId, setRestoredViewBomId] = useState<string | null>(null);
  const locateCurrentBomRef = useRef<(candidate: BomTableLocation) => boolean>(() => false);
  const pendingBomLocationRef = useRef(pendingBomLocation);
  pendingBomLocationRef.current = pendingBomLocation;
  const bomTableLocationRef = useRef(nvBomTableLocation);
  bomTableLocationRef.current = nvBomTableLocation;
  const tableResultsRef = useRef<HTMLDivElement>(null);
  const [circuitChangesOpen, setCircuitChangesOpen] = useState(false);
  // 問題收集 (2026-12-02): open at once when a notification's link names a question; the button counts the questions waiting
  // for this person's answer.
  const [linkedQuestionId, setLinkedQuestionId] = useState(() => typeof window !== "undefined" ? readMaterialQuestionLink(window.location.search) : "");
  const [questionsOpen, setQuestionsOpen] = useState(() => Boolean(linkedQuestionId));
  const [questionsWaiting, setQuestionsWaiting] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<{ title: string; description: string; workspaceIds: string[] } | null>(null);
  const [pendingCurrent, setPendingCurrent] = useState<{ version: BomSeriesVersion; series: BomSeries } | null>(null);
  // Rows of the version about to become current whose 廠商／廠商料號 were read swapped (uploaded before 9dcd9627).
  const [pendingCurrentSwapped, setPendingCurrentSwapped] = useState<{ workspaceId: string; rows: number } | null>(null);
  const [carryOnSwitch, setCarryOnSwitch] = useState(true);
  const [pendingUploads, setPendingUploads] = useState<PendingBomUpload[]>([]);
  const [uploadDialogOpen, setUploadDialogOpen] = useState(false);
  const uploadTargetSeriesRef = useRef<string | null>(null);
  const [bomDiffRequest, setBomDiffRequest] = useState<BomDiffRequest | null>(() => {
    const linked = typeof window !== "undefined" ? readBomDiffLocation(window.location.search) : null;
    return linked ? { token: 1, ...linked } : null;
  });
  const [guideOpen, setGuideOpen] = useState(false);
  // BOM COMPARE (2026-12-05): my OrCAD BOM against the BOM NV supplies. Both files are read in the browser only.
  const [bomCompareOpen, setBomCompareOpen] = useState(false);
  const [pendingDialogOpen, setPendingDialogOpen] = useState(false);
  const [addedPendingRecordId, setAddedPendingRecordId] = useState<string>();
  const [weeklyProgressOpen, setWeeklyProgressOpen] = useState(false);
  const [specFillOpen, setSpecFillOpen] = useState(false);
  const [specFillContext, setSpecFillContext] = useState<{ records: MaterialWorkbookRecord[]; accountId?: string; workspaceId: string } | null>(null);
  const [weeklyIncludeAlternates, setWeeklyIncludeAlternates] = useState(false);
  // Set while an editor opened from 待處理料 is showing, so closing it returns to the list.
  const [returnToPending, setReturnToPending] = useState(false);
  const [pendingRestoreView, setPendingRestoreView] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<EditorMode>("view");
  const [editorRecord, setEditorRecord] = useState<MaterialWorkbookRecord>(createRecordTemplate());
  // Another version's line opened from the 待處理料 version groups: read-only, never saved into the version on screen. It follows
  // the record shown (its id has its own prefix), so it cannot outlive it into 新增料件 or another record.
  const editorRetained = editorRecord.id.startsWith("retained:");
  const [editorInitialTab, setEditorInitialTab] = useState<MaterialEditorTab>("details");
  const [editorSession, setEditorSession] = useState(0);
  const [editorContext, setEditorContext] = useState<{ workspaceId: string; accountId?: string; recordMeta?: BomRecordSyncMeta } | null>(null);
  useEffect(() => {
    if (!returnToPending || editorOpen) return;
    setReturnToPending(false);
    setPendingRestoreView(true);
    setPendingDialogOpen(true);
  }, [editorOpen, returnToPending]);
  const openPendingDialog = () => {
    setReturnToPending(false);
    setPendingRestoreView(false);
    setAddedPendingRecordId(undefined);
    setPendingDialogOpen(true);
  };
  const [pageTrackerDialogOpen, setPageTrackerDialogOpen] = useState(false);
  const [pageTrackerWorkspaceId, setPageTrackerWorkspaceId] = useState<string | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [workspaceListSettled, setWorkspaceListSettled] = useState(false);
  const [isWorkspaceLoading, setIsWorkspaceLoading] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [datasheetExportOpen, setDatasheetExportOpen] = useState(false);
  const [exportSnapshotRequested, setExportSnapshotRequested] = useState(false);
  const [exportSnapshot, setExportSnapshot] = useState<MaterialReportSnapshot | null>(null);
  const [exportProgress, setExportProgress] = useState<MaterialExportProgress | null>(null);
  const [activeExportFormat, setActiveExportFormat] = useState<MaterialExportKind | null>(null);
  const [otherPartsExport, setOtherPartsExport] = useState<MaterialOtherPartsExport | null>(null);
  const [remoteSyncFailed, setRemoteSyncFailed] = useState(false);
  const [isBomRealtimeConnected, setIsBomRealtimeConnected] = useState(false);
  const [isSearchPending, startSearchTransition] = useTransition();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const workspaceSyncRequestRef = useRef(0);
  const workspaceLoadingRequestRef = useRef(0);
  const progressiveWorkspaceLoadsRef = useRef(new Set<string>());
  const bomSyncRetryAttemptRef = useRef(0);
  const bomSyncRetryTimerRef = useRef<number | null>(null);
  const activeBomIdRef = useRef(activeBomId);
  const bomWorkspacesRef = useRef(bomWorkspaces);
  bomWorkspacesRef.current = bomWorkspaces;
  const loadedRecordRangeRef = useRef("");
  const loadedViewStateKeyRef = useRef("");
  const deferredQuery = useDeferredValue(query);
  const { toast } = useToast();
  const { user } = useUser();
  useEffect(() => { setMobileToolsOpen(false); }, [activeBomId, isCompactLayout, user?.userId]);
  useEffect(() => {
    setShowMarkedOnly(false);
    setNvBomTableLocation(null);
    setEditorOpen(false);
    setReturnToPending(false);
    setPendingDialogOpen(false);
    setAddedPendingRecordId(undefined);
    setWeeklyProgressOpen(false);
    setSpecFillContext(null);
    setSpecFillOpen(false);
    setCircuitChangesOpen(false);
  }, [activeBomId, user?.userId]);
  const { canEditModule, canViewModule } = usePermissions();
  const canEditModuleAccess = canEditModule("material-requests");
  const canViewModuleAccess = canViewModule("material-requests");
  useEffect(() => {
    if (canViewModuleAccess) return;
    setSpecFillContext(null);
    setSpecFillOpen(false);
    setPendingDialogOpen(false);
    setCircuitChangesOpen(false);
  }, [canViewModuleAccess]);
  // Versions of one board form a series; only the series' current version accepts record edits.
  const seriesList = useMemo(() => buildBomSeriesList(bomWorkspaces), [bomWorkspaces]);
  const activeVersionInfo = useMemo(() => findBomSeriesByWorkspace(seriesList, activeBomId), [seriesList, activeBomId]);
  const isHistoricalVersion = Boolean(activeVersionInfo && !activeVersionInfo.version.isCurrent);
  const canEdit = canEditModuleAccess && !isHistoricalVersion;
  const { activeProject, activeProjectId, allProjects, projects } = useTestProject();
  const projectNames = useMemo(() => new Map(allProjects.map((project) => [project.id, project.name])), [allProjects]);
  const {capture: captureBomWrite, isCurrent: isBomWriteCurrent, assertCurrent: assertBomWriteCurrent}
    = useWorkspaceMutationScope(user?.userId ?? null, canEditModuleAccess);
  const { capture: captureNoteWrite, isCurrent: isNoteWriteCurrent, assertCurrent: assertNoteWriteCurrent }
    = useWorkspaceMutationScope(user?.userId ?? null, canViewModuleAccess);
  const bomAccountRef = useRef({accountId: user?.userId, generation: 0});
  if (bomAccountRef.current.accountId !== user?.userId) {
    bomAccountRef.current = {accountId: user?.userId, generation: bomAccountRef.current.generation + 1};
    workspaceSyncRequestRef.current += 1;
    workspaceLoadingRequestRef.current += 1;
    progressiveWorkspaceLoadsRef.current.clear();
  }
  useEffect(() => {setIsImporting(false);}, [canEdit, user?.userId]);
  const presenceEditingRecordId = editorOpen && editorMode !== "view"
    ? editorRecord.id
    : null;
  const { editorsByRecordId, onlineUserCount } = useMaterialBomPresence(
    activeBomId,
    user,
    presenceEditingRecordId,
  );
  const isCollaborativeReady = collaborationStatus === "remote";
  const personalMarks = useMaterialPersonalMarks(user?.userId, activeBomId, canViewModuleAccess && isCollaborativeReady);
  // 頁數進度 is the board's, shared by its versions: it stays editable while a historical version is on screen.
  const canManageBomPageTracker = canEditModuleAccess && !["checking", "reconnecting", "error"].includes(collaborationStatus);
  // Anyone who may see this BOM may read its page progress (statuses, titles, notes); changing it still needs edit rights.
  const canOpenBomPageTracker = canViewModuleAccess && !["checking", "reconnecting", "error"].includes(collaborationStatus);
  const collaborationStatusMeta = useMemo(
    () => collaborationStatus === "remote" && !isBomRealtimeConnected
      ? { ...getCollaborationStatusMeta("reconnecting"), label: "背景同步中", description: "即時連線正在重連，系統會自動比對版本並補回變動的料件。", bannerText: "" }
      : getCollaborationStatusMeta(collaborationStatus),
    [collaborationStatus, isBomRealtimeConnected],
  );
  const startWorkspaceLoad = useCallback(() => {
    const requestId = workspaceLoadingRequestRef.current + 1;
    workspaceLoadingRequestRef.current = requestId;
    setIsWorkspaceLoading(true);
    return requestId;
  }, []);
  const finishWorkspaceLoad = useCallback((requestId: number) => {
    if (isLatestBomWorkspaceLoad(requestId, workspaceLoadingRequestRef.current)) {
      setIsWorkspaceLoading(false);
    }
  }, []);

  const activeWorkspace = bomWorkspaces.find((workspace) => workspace.id === activeBomId) ?? bomWorkspaces[0];
  const specFillNavigation = useSpecFillNavigation({
    scopeKey: user?.userId && canViewModuleAccess ? `${user.userId}:${activeWorkspace.id}` : null,
    onOpenSpecFill: () => { setSpecFillOpen(true); setPendingDialogOpen(false); },
    onReturnToPending: () => { setSpecFillOpen(false); setPendingRestoreView(true); setPendingDialogOpen(true); },
  });
  const activeSeriesName = activeVersionInfo?.series.name ?? activeWorkspace.name;
  const activeWorkspaceProjectLabel = activeWorkspace.project
    ? projectNames.get(activeWorkspace.project.projectId) ?? activeWorkspace.project.projectName
    : "";
  const isFullDatasetLoaded = activeWorkspace.isLoaded !== false
    && activeWorkspace.payload.records.length >= activeWorkspace.payload.recordCount;
  // 問題收集: who can be asked to answer (the same directory as 待處理料's 負責人), and how many wait for this person.
  const questionPeople = useMaterialRequestOwners(questionsOpen, user?.userId);
  const questionUserId = user?.userId ?? "";
  useEffect(() => {
    if (!questionUserId || !canViewModuleAccess) return;
    let active = true;
    void materialQuestionStore.list().then(questions => { if (active) setQuestionsWaiting(materialQuestionsWaitingFor(questions, questionUserId)); }).catch(() => { /* the button still opens the list, which says what failed */ });
    return () => { active = false; };
  }, [questionUserId, canViewModuleAccess]);
  const closeQuestions = useCallback((open: boolean) => {
    if (open) return;
    setQuestionsOpen(false);
    setLinkedQuestionId("");
    // The link that opened a question is used up; reloading the page does not open it again.
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).has(MATERIAL_QUESTION_QUERY)) {
      const url = new URL(window.location.href); url.searchParams.delete(MATERIAL_QUESTION_QUERY);
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);
  const canMatchNvBom = canViewModuleAccess && isFullDatasetLoaded && !isWorkspaceLoading && activeWorkspace.id === activeBomId;
  const currentNvBomName = [activeWorkspaceProjectLabel, `${activeSeriesName} ${activeVersionInfo?.version.displayNumber ?? "V1"}${isHistoricalVersion ? "（歷史版本）" : ""}`].filter(Boolean).join(" / ");
  const matchCurrentBom = useMemo(() => {
    let index: ReturnType<typeof buildNvBomTableIndex> | undefined;
    return (change: NvBomChange) => matchNvBomTableChange(change, canMatchNvBom
      ? (index ??= buildNvBomTableIndex(activeWorkspace.id, activeWorkspace.payload.records))
      : null);
  }, [activeWorkspace.id, activeWorkspace.payload.records, canMatchNvBom]);
  const locatedBomCandidate = canMatchNvBom && nvBomTableLocation?.workspaceId === activeWorkspace.id ? nvBomTableLocation : null;
  const isPreviewDataset = !isFullDatasetLoaded && activeWorkspace.payload.records.length > 0;
  const activeTableColorTheme = useMemo(
    () => normalizeBomTableColorTheme(activeWorkspace.tableColorTheme),
    [activeWorkspace.tableColorTheme],
  );
  const pageTrackerWorkspace = bomWorkspaces.find((workspace) => workspace.id === (pageTrackerWorkspaceId ?? activeBomId)) ?? activeWorkspace;
  // 頁數進度 belongs to the board (2026-11-21: V1 showed 90 %, V2 60 %, same number of pages). Every version of a board
  // shows the versions' copies combined into one, and a save writes that one document to all of them, so opening another
  // version or switching the current one never changes the number.
  const boardWorkspaceIds = (workspaceId: string) =>
    findBomSeriesByWorkspace(seriesList, workspaceId)?.series.versions.map((item) => item.workspace.id) ?? [workspaceId];
  const combineBoardPageTracker = (workspace: BomWorkspace) => {
    const found = findBomSeriesByWorkspace(seriesList, workspace.id);
    if (!found || found.series.versions.length < 2) return workspace.pageTracker;
    return combineBomPageTrackers([workspace.pageTracker, ...found.series.versions.filter((item) => item.workspace.id !== workspace.id).map((item) => item.workspace.pageTracker)]);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputed whenever the board's versions change (seriesList)
  const pageTrackerBoardTracker = useMemo(() => combineBoardPageTracker(pageTrackerWorkspace), [seriesList, pageTrackerWorkspace]);
  const pageTrackerDialogWorkspace = useMemo(
    () => (pageTrackerBoardTracker === pageTrackerWorkspace.pageTracker ? pageTrackerWorkspace : { ...pageTrackerWorkspace, pageTracker: pageTrackerBoardTracker }),
    [pageTrackerWorkspace, pageTrackerBoardTracker],
  );
  const pageTrackerVersions = findBomSeriesByWorkspace(seriesList, pageTrackerWorkspace.id)?.series.versions ?? [];
  const pageTrackerVersionLabel = pageTrackerVersions.length > 1 ? `${pageTrackerVersions.map((item) => item.displayNumber).join("、")} 共用` : undefined;
  const basePayload = activeWorkspace.payload;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputed whenever the board's versions change (seriesList)
  const activePageTrackerSummary = useMemo(() => getBomPageTrackerSummary(combineBoardPageTracker(activeWorkspace)), [seriesList, activeWorkspace]);

  const materialRecordCache = useMemo(
    () => new WeakMap<MaterialWorkbookRecord, MaterialRecord>(),
    [activeWorkspace.id, user?.userId],
  );
  const materialGroupCache = useMemo(
    () => new Map<string, MaterialGroup>(),
    [activeWorkspace.id, user?.userId],
  );
  const dataset = useMemo<MaterialDataset>(
    () => buildMaterialDataset(basePayload, materialRecordCache, materialGroupCache),
    [basePayload, materialRecordCache, materialGroupCache]
  );

  const displayGroups = useMemo(() => buildMaterialMainGroups(dataset.groups), [dataset.groups]);
  const markKeysByGroup = useMemo(() => new Map([...dataset.groups, ...displayGroups].map(group => [group.key, getMaterialMarkKeys(group)])), [dataset.groups, displayGroups]);
  const markedGroupKeySet = useMemo(
    () => new Set([...markKeysByGroup].filter(([, keys]) => keys.some(key => personalMarks.keys.has(key))).map(([key]) => key)),
    [markKeysByGroup, personalMarks.keys],
  );
  const markedGroupCount = useMemo(
    () => displayGroups.filter((group) => markedGroupKeySet.has(group.key)).length,
    [displayGroups, markedGroupKeySet],
  );

  // Shared settings need only their small preference maps, not the BOM records.
  const refreshBomPreferences = useCallback(async () => {
    const generation = bomAccountRef.current.generation;
    const [projectByWorkspace, archiveByWorkspace, versionByWorkspace, pageTrackers, colorThemes] = await Promise.all([loadBomWorkspaceProjects(), loadBomWorkspaceArchives(), loadBomWorkspaceVersions(), loadPageTrackerMap(), loadTableColorThemeMap()]);
    if (generation !== bomAccountRef.current.generation) return;
    setBomWorkspaces((current) => current.map((workspace) => {
      const project = projectByWorkspace.get(workspace.id);
      const archive = archiveByWorkspace.get(workspace.id);
      const version = versionByWorkspace.get(workspace.id);
      const pageTracker = pageTrackers.get(workspace.id);
      const tableColorTheme = colorThemes.get(workspace.id);
      const sameProject = project?.projectId === workspace.project?.projectId && project?.projectName === workspace.project?.projectName;
      const sameArchive = archive?.archivedAt === workspace.archive?.archivedAt;
      const sameVersion = JSON.stringify(version ?? null) === JSON.stringify(workspace.version ?? null);
      const sameSettings = JSON.stringify([pageTracker, tableColorTheme]) === JSON.stringify([workspace.pageTracker, workspace.tableColorTheme]);
      return sameProject && sameArchive && sameVersion && sameSettings ? workspace : { ...workspace, project, archive, version, pageTracker, tableColorTheme };
    }));
  }, []);
  // BOM 管理 shows which version is current and offers 設為目前版本: read the stored answer every time it opens.
  useEffect(() => {
    if (!bomManagerOpen || !canViewModuleAccess) return;
    void refreshBomPreferences().catch(() => undefined);
  }, [bomManagerOpen, canViewModuleAccess, refreshBomPreferences]);

  const applyLoadedWorkspaces = useCallback((storedWorkspaces: BomWorkspace[], preferredBomId?: string) => {
    if (user?.userId !== bomAccountRef.current.accountId) return;
    if (storedWorkspaces.length === 0) {
      const placeholderWorkspace = createDefaultBomWorkspace();
      setBomWorkspaces([placeholderWorkspace]);
      setActiveBomId(placeholderWorkspace.id);
      // Loading an empty directory is read-only, even for editors. A failed
      // request never reaches this branch; existing/cached BOMs stay intact.
      return;
    }

    setBomWorkspaces((currentWorkspaces) => storedWorkspaces.map((workspace) => {
      const currentWorkspace = currentWorkspaces.find((candidate) => candidate.id === workspace.id);
      if (currentWorkspace) workspace = mergeBomWorkspaceRecords(workspace, currentWorkspace);
      if (
        currentWorkspace
        && canReuseBomPayloadReference(currentWorkspace.payload, workspace.payload)
      ) {
        return { ...workspace, payload: currentWorkspace.payload };
      }
      return workspace;
    }));
    setActiveBomId((current) => {
      const candidateBomId = preferredBomId ?? current ?? loadActiveBomId();
      return storedWorkspaces.some((workspace) => workspace.id === candidateBomId)
        ? candidateBomId
        : storedWorkspaces[0].id;
    });
  }, [user?.userId]);

  const reloadBomWorkspaces = useCallback(async (
    preferredBomId?: string,
    options: {
      forceRefresh?: boolean;
      recordPage?: number;
      recordPageSize?: number;
      loadAllRecords?: boolean;
      cachedResult?: BomWorkspaceLoadResult | null;
      onPreviewReady?: () => void;
      progressive?: boolean;
      background?: boolean;
      requestId?: number;
    } = {},
  ) => {
    if (user?.userId !== bomAccountRef.current.accountId) return [];
    const {
      onPreviewReady,
      progressive = false,
      background = false,
      requestId: requestedRequestId,
      ...loadOptions
    } = options;
    const requestId = requestedRequestId ?? (workspaceSyncRequestRef.current + 1);
    const workspaceId = preferredBomId ?? activeBomIdRef.current;
    workspaceSyncRequestRef.current = requestId;
    if (progressive) progressiveWorkspaceLoadsRef.current.add(workspaceId);
    let previewApplied = false;

    try {
      const result = await loadBomWorkspacesDetailed(preferredBomId, {
        ...loadOptions,
        loadAllRecords: loadOptions.loadAllRecords ?? true,
        onPreview: progressive
          ? (previewResult) => {
              if (!isLatestBomWorkspaceLoad(requestId, workspaceSyncRequestRef.current)) return;
              previewApplied = true;
              bomSyncRetryAttemptRef.current = 0;
              setCollaborationStatus(previewResult.mode);
              loadedRecordRangeRef.current = getBomWorkspaceRecordRangeKey(
                previewResult.workspaces,
                workspaceId,
              );
              applyLoadedWorkspaces(previewResult.workspaces, workspaceId);
              onPreviewReady?.();
            }
          : undefined,
      });
      if (!isLatestBomWorkspaceLoad(requestId, workspaceSyncRequestRef.current)) {
        return result.workspaces;
      }
      if (background && workspaceId !== activeBomIdRef.current) return result.workspaces;

      bomSyncRetryAttemptRef.current = 0;
      setCollaborationStatus(result.mode);
      loadedRecordRangeRef.current = getBomWorkspaceRecordRangeKey(result.workspaces, workspaceId);
      const applyResult = () => {
        applyLoadedWorkspaces(result.workspaces, preferredBomId);
        setWorkspaceListSettled(true);
        setRemoteSyncFailed(false);
      };
      if (previewApplied || background) startTransition(applyResult);
      else applyResult();
      return result.workspaces;
    } catch (error) {
      if (isLatestBomWorkspaceLoad(requestId, workspaceSyncRequestRef.current)) {
        setCollaborationStatus("error");
        if (background) setRemoteSyncFailed(true);
      }
      throw error;
    } finally {
      if (progressive) progressiveWorkspaceLoadsRef.current.delete(workspaceId);
    }
  }, [applyLoadedWorkspaces, user?.userId]);

  const retryBomSync = useCallback(async (showFeedback = false) => {
    setCollaborationStatus("reconnecting");
    try {
      await reloadBomWorkspaces(activeBomIdRef.current, {
        forceRefresh: true,
        loadAllRecords: true,
        progressive: true,
      });
      if (showFeedback) {
        toast({
          title: "雲端同步已恢復",
          description: "已重新連接共用 BOM，畫面與資料皆已更新。",
        });
      }
    } catch {
      if (showFeedback) {
        toast({
          variant: "destructive",
          title: "重新連線失敗",
          description: "系統會繼續在背景重試，目前畫面不會重新整理。",
        });
      }
    }
  }, [reloadBomWorkspaces, toast]);

  useEffect(() => {
    if (!canViewModuleAccess) return;
    let active = true;
    let refreshing = false;
    let refreshQueued = false;
    const queueWorkspaceRefresh = () => {
      refreshQueued = true;
      if (refreshing) return;
      refreshing = true;
      void (async () => {
        try {
          while (active && refreshQueued) {
            refreshQueued = false;
            await reloadBomWorkspaces(activeBomIdRef.current, { forceRefresh: true, loadAllRecords: true, background: true });
          }
        } catch { /* The existing connection retry handles failed background reads. */ }
        finally { refreshing = false; }
      })();
    };
    const syncWorkspaces = async (preferredBomId?: string) => {
      const requestId = ++workspaceSyncRequestRef.current;
      const preferredWorkspaceId = preferredBomId ?? ((typeof window !== "undefined" && readBomLocateLocation(window.location.search)?.workspaceId) || loadActiveBomId());
      const cachedResult = await loadCachedBomWorkspacesDetailed();
      let cachedRangeKey = "";
      if (
        shouldApplyBomWorkspaceCache({
          active,
          currentRequest: requestId === workspaceSyncRequestRef.current,
          preferredWorkspaceId,
          remoteSettled: false,
          result: cachedResult,
        })
      ) {
        applyLoadedWorkspaces(cachedResult!.workspaces, preferredWorkspaceId);
        cachedRangeKey = getBomWorkspaceRecordRangeKey(cachedResult!.workspaces, preferredWorkspaceId);
        loadedRecordRangeRef.current = cachedRangeKey;
      }

      if (!active || !isLatestBomWorkspaceLoad(requestId, workspaceSyncRequestRef.current)) return;

      try {
        const remoteLoad = reloadBomWorkspaces(preferredWorkspaceId, {
          cachedResult,
          loadAllRecords: true,
          onPreviewReady: () => {
            if (active) setIsInitialLoading(false);
          },
          progressive: cachedRangeKey !== `${preferredWorkspaceId}:full`,
          requestId,
        });
        setIsInitialLoading(false);
        await remoteLoad;
      } catch {
        if (!active || !isLatestBomWorkspaceLoad(requestId, workspaceSyncRequestRef.current)) return;
        // Keep the current local state when collaborative sync is temporarily unavailable.
      } finally {
        if (active) setIsInitialLoading(false);
      }
    };

    // A located-part link (bomLocate…) names the version to open; otherwise the last BOM this browser opened.
    void syncWorkspaces((typeof window !== "undefined" && readBomLocateLocation(window.location.search)?.workspaceId) || loadActiveBomId());
    const accountGeneration = bomAccountRef.current.generation;
    const applyRemoteChange = (change: BomWorkspaceChange) => {
      if (!active || !canViewModuleAccess || accountGeneration !== bomAccountRef.current.generation) return;
      const workspaceId = activeBomIdRef.current;
      if (change.preferenceWorkspaceIds?.length) void refreshBomPreferences().catch(queueWorkspaceRefresh);
      const headerChanged = change.workspaceHeaders?.some(header => {
        const current = bomWorkspacesRef.current.find(item => item.id === header.id);
        return !current || current.name !== header.name || current.payload.sourceFile !== header.sourceFile
          || current.payload.sheetName !== header.sheetName || Date.parse(current.payload.generatedAt) !== Date.parse(header.generatedAt)
          || current.payload.recordCount !== header.recordCount;
      });
      const unknownWorkspaceChange = !change.workspaceHeaders && !change.preferenceWorkspaceIds
        && !change.invalidatedWorkspaceIds && change.records.length === 0 && change.workspaceIds.length > 0;
      if (headerChanged || change.invalidatedWorkspaceIds?.length || unknownWorkspaceChange) queueWorkspaceRefresh();
      if (!change.workspaceIds.includes(workspaceId)) return;

      const records = change.records.filter(record => record.workspaceId === workspaceId);
      const workspace = bomWorkspacesRef.current.find(item => item.id === workspaceId);
      const sync = workspace ? applyRealtimeBomRecords(workspace, records) : null;
      if (sync && sync.workspace !== workspace) {
        startTransition(() => {
          setBomWorkspaces(current => {
            if (!active || accountGeneration !== bomAccountRef.current.generation) return current;
            return current.map(item => {
              if (item.id !== workspaceId) return item;
              return item === workspace ? sync.workspace : applyRealtimeBomRecords(item, records).workspace;
            });
          });
        });
      }

      if (sync?.pendingRecordIds.length) queueWorkspaceRefresh();
    };
    let reconciling = false;
    const reconcileRecords = async () => {
      if (!active || reconciling || document.visibilityState === "hidden") return;
      const workspaceId = activeBomIdRef.current;
      const workspace = bomWorkspacesRef.current.find(item => item.id === workspaceId);
      if (!workspace || workspace.isLoaded === false) return;
      reconciling = true;
      try {
        const change = await loadBomWorkspaceRecordChanges(workspace);
        if (!active || accountGeneration !== bomAccountRef.current.generation || workspaceId !== activeBomIdRef.current) return;
        if (change.records.length || change.invalidatedWorkspaceIds?.length) applyRemoteChange(change);
        if (!change.invalidatedWorkspaceIds?.length) setRemoteSyncFailed(false);
      } catch {
        if (active && accountGeneration === bomAccountRef.current.generation) setRemoteSyncFailed(true);
      } finally { reconciling = false; }
    };
    const catchUp = () => { void reconcileRecords(); };
    setIsBomRealtimeConnected(false);
    const unsubscribe = subscribeBomWorkspaceChanges(applyRemoteChange, (status) => {
      if (!active) return;
      setIsBomRealtimeConnected(status === "SUBSCRIBED");
      if (status === "SUBSCRIBED") {
        catchUp();
        void refreshBomPreferences().catch(queueWorkspaceRefresh);
      }
    });
    const reconcileTimer = window.setInterval(catchUp, 3000);
    // Which version is current lives in the BOM preferences. A missed realtime event (sleep, network drop) left this page
    // on an old answer until a reload, so coming back to the page reads them again (2026-11-23: 不同電腦之間常錯亂).
    let lastPreferenceRefresh = 0;
    const refreshPreferencesOnReturn = () => {
      if (!active || document.visibilityState === "hidden" || Date.now() - lastPreferenceRefresh < 5000) return;
      lastPreferenceRefresh = Date.now();
      void refreshBomPreferences().catch(queueWorkspaceRefresh);
    };
    const onReturn = () => { catchUp(); refreshPreferencesOnReturn(); };
    window.addEventListener("online", onReturn);
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);

    return () => {
      active = false;
      window.clearInterval(reconcileTimer);
      window.removeEventListener("online", onReturn);
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
      unsubscribe();
    };
  }, [applyLoadedWorkspaces, canViewModuleAccess, refreshBomPreferences, reloadBomWorkspaces]);

  useEffect(() => {
    if (collaborationStatus !== "error") {
      if (bomSyncRetryTimerRef.current !== null) {
        window.clearTimeout(bomSyncRetryTimerRef.current);
        bomSyncRetryTimerRef.current = null;
      }
      return;
    }

    const retryDelaysMs = [2000, 5000, 15000, 30000] as const;
    const retryAttempt = bomSyncRetryAttemptRef.current;
    const retryDelayMs = retryDelaysMs[Math.min(retryAttempt, retryDelaysMs.length - 1)];
    bomSyncRetryAttemptRef.current = retryAttempt + 1;
    bomSyncRetryTimerRef.current = window.setTimeout(() => {
      bomSyncRetryTimerRef.current = null;
      void retryBomSync(false);
    }, retryDelayMs);

    return () => {
      if (bomSyncRetryTimerRef.current !== null) {
        window.clearTimeout(bomSyncRetryTimerRef.current);
        bomSyncRetryTimerRef.current = null;
      }
    };
  }, [collaborationStatus, retryBomSync]);

  useEffect(() => {
    activeBomIdRef.current = activeBomId;
  }, [activeBomId]);

  useEffect(() => {
    const selectedWorkspace = bomWorkspaces.find((workspace) => workspace.id === activeBomId);
    if (!selectedWorkspace || selectedWorkspace.isLoaded !== false) return;
    if (progressiveWorkspaceLoadsRef.current.has(activeBomId)) return;

    let active = true;
    const requestId = startWorkspaceLoad();
    void reloadBomWorkspaces(activeBomId, {
      requestId,
      loadAllRecords: true,
      progressive: true,
      onPreviewReady: () => {
        if (active) finishWorkspaceLoad(requestId);
      },
    })
      .catch(() => undefined)
      .finally(() => {
        if (active) finishWorkspaceLoad(requestId);
      });

    return () => {
      active = false;
    };
  }, [activeBomId, bomWorkspaces, finishWorkspaceLoad, reloadBomWorkspaces, startWorkspaceLoad]);

  useEffect(() => {
    window.localStorage.setItem(ACTIVE_BOM_KEY, activeBomId);
  }, [activeBomId]);

  useEffect(() => {
    const key = `${VIEW_STATE_KEY_PREFIX}${user?.userId || "guest"}:${activeBomId}`;
    loadedViewStateKeyRef.current = "";
    try {
      const stored = window.sessionStorage.getItem(key);
      if (stored) {
        const parsed = JSON.parse(stored) as Partial<{
          availability: AvailabilityFilter;
          columnFilters: MaterialColumnFilters;
          page: number;
          pageSize: number;
          query: string;
          searchColumn: ColumnFilterKey | "all";
          sortMode: SortMode;
          columnSort: MaterialColumnSort<ColumnFilterKey>;
        }>;
        const restoredQuery = typeof parsed.query === "string" ? parsed.query : "";
        setQuery(restoredQuery);
        setSearchDraft(restoredQuery);
        setSearchColumn(parsed.searchColumn && FILTER_KEYS.includes(parsed.searchColumn as ColumnFilterKey) ? parsed.searchColumn : "all");
        if (parsed.columnFilters && typeof parsed.columnFilters === "object") {
          const restoredFilters = { ...EMPTY_COLUMN_FILTERS };
          for (const key of FILTER_KEYS) {
            const values = parsed.columnFilters[key];
            // A layout saved before 2026-10 calls the first tracking status 無狀態; it is 新增追蹤 now.
            const validValues = Array.isArray(values)
              ? values.filter((value) => typeof value === "string").map((value) => (value === "無狀態" ? "新增追蹤" : value))
              : [];
            restoredFilters[key] = Array.isArray(values) && (values.length === 0 || validValues.length > 0) ? validValues : null;
          }
          setColumnFilters(restoredFilters);
        }
        if (parsed.availability && parsed.availability in AVAILABILITY_FILTER_LABELS) {
          setAvailability(parsed.availability);
        }
        if (parsed.sortMode && parsed.sortMode in SORT_MODE_LABELS) setSortMode(parsed.sortMode);
        setColumnSort(restoreMaterialColumnSort(parsed.columnSort, FILTER_KEYS));
        if (PAGE_SIZE_OPTIONS.includes(Number(parsed.pageSize))) setPageSize(Number(parsed.pageSize));
        if (Number.isFinite(parsed.page) && Number(parsed.page) > 0) setPage(Math.trunc(Number(parsed.page)));
      } else setColumnSort(null);
    } catch {
      // Invalid per-user view state must never block the shared production data.
      setColumnSort(null);
    } finally {
      loadedViewStateKeyRef.current = key;
      setRestoredViewBomId(activeBomId);
    }
  }, [activeBomId, user?.userId]);

  useEffect(() => {
    const key = `${VIEW_STATE_KEY_PREFIX}${user?.userId || "guest"}:${activeBomId}`;
    if (loadedViewStateKeyRef.current !== key) return undefined;

    const saveViewState = () => {
      try {
        window.sessionStorage.setItem(key, JSON.stringify({
          availability,
          columnFilters,
          page,
          pageSize,
          query,
          searchColumn,
          sortMode,
          columnSort,
        }));
      } catch {
        // View preferences are optional; shared BOM data is unaffected.
      }
    };
    const timerId = window.setTimeout(saveViewState, 250);
    window.addEventListener("pagehide", saveViewState);

    return () => { window.clearTimeout(timerId); window.removeEventListener("pagehide", saveViewState); };
  }, [activeBomId, availability, columnFilters, columnSort, page, pageSize, query, searchColumn, sortMode, user?.userId]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(COLUMN_WIDTHS_SESSION_KEY, JSON.stringify(columnWidths));
    } catch {
      // Column resizing still works in memory when session storage is unavailable.
    }
  }, [columnWidths]);

  const [hiddenColumns, setHiddenColumns] = useState<MaterialTableColumnKey[]>(loadHiddenColumns);

  useEffect(() => {
    try {
      window.localStorage.setItem(HIDDEN_COLUMNS_KEY, JSON.stringify(hiddenColumns));
    } catch {
      // Column visibility still works in memory when storage is unavailable.
    }
  }, [hiddenColumns]);

  const columnVisibility = useMemo(
    () => Object.fromEntries(
      MATERIAL_TABLE_COLUMNS.map((column) => [column.key, !hiddenColumns.includes(column.key)]),
    ) as MaterialColumnVisibility,
    [hiddenColumns],
  );
  const visibleColumnCount = MATERIAL_TABLE_COLUMNS.length - hiddenColumns.length + 1;
  const tableWidth = getMaterialTableWidth(columnWidths, hiddenColumns) + 84;

  const resizeColumn = (index: number, width: number) => {
    // Borrow width from the next *visible* column so a hidden neighbour never shrinks silently.
    const adjacentIndex = MATERIAL_TABLE_COLUMNS.findIndex(
      (column, candidate) => candidate > index && !hiddenColumns.includes(column.key),
    );
    setColumnWidths((current) => resizeMaterialColumnWidths({
      adjacentIndex,
      index,
      maxWidths: MAX_COLUMN_WIDTHS,
      minWidths: MIN_COLUMN_WIDTHS,
      requestedWidth: width,
      widths: current,
    }));
  };


  const replaceBomWorkspace = (workspace: BomWorkspace) => {
    setBomWorkspaces((current) => {
      const exists = current.some((item) => item.id === workspace.id);
      return exists
        ? current.map((item) => item.id === workspace.id ? workspace : item)
        : [...current, workspace];
    });
  };

  const orderedBomWorkspaces = useMemo(
    () => [...bomWorkspaces].sort((left, right) => new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime()),
    [bomWorkspaces]
  );
  const activeSeriesList = useMemo(() => seriesList.filter((series) => !series.archive), [seriesList]);
  const bomSeriesGroups = useMemo(
    () => groupBomWorkspacesByProject(activeSeriesList, { activeProjectId, activeProjectName: activeProject?.name, projectNames }),
    [activeSeriesList, activeProject?.name, activeProjectId, projectNames],
  );

  // Switching the global project pulls the BOM switcher along: once the remote
  // BOM list has settled (the final apply re-asserts the remembered BOM, so an
  // earlier jump would be undone) and the project differs from the one the
  // current BOM was picked under, jump to that project's most recent BOM.
  // Manual picks of another project's BOM stay put because they happen under
  // the same project.
  const switchActiveBomRef = useRef<(value: string) => void>(() => {});
  useEffect(() => {
    if (!activeProjectId || !workspaceListSettled) return;
    if (pendingBomLocationRef.current || bomTableLocationRef.current?.returnDiff) {
      // A link or a comparison chose this BOM: record it as picked under this project so it is not switched away later.
      try { window.localStorage.setItem(ACTIVE_BOM_PROJECT_KEY, activeProjectId); } catch { /* storage unavailable */ }
      return;
    }
    let pickedUnderProjectId: string | null = null;
    try { pickedUnderProjectId = window.localStorage.getItem(ACTIVE_BOM_PROJECT_KEY); } catch { /* storage unavailable */ }
    if (pickedUnderProjectId === activeProjectId) return;
    try { window.localStorage.setItem(ACTIVE_BOM_PROJECT_KEY, activeProjectId); } catch { /* storage unavailable */ }
    if (!pickedUnderProjectId) return;
    const current = bomWorkspaces.find((workspace) => workspace.id === activeBomId);
    if (current?.project?.projectId === activeProjectId) return;
    const target = orderedBomWorkspaces.find((workspace) => !workspace.archive && workspace.project?.projectId === activeProjectId);
    if (target && target.id !== activeBomId) switchActiveBomRef.current(target.id);
  }, [activeBomId, activeProjectId, bomWorkspaces, orderedBomWorkspaces, workspaceListSettled]);

  // 「設為目前版本」 promises 「切換後所有人打開這塊板看到的都是 V1」, but each browser reopened the version it last showed, so
  // after a switch (or an upload) on another computer two computers showed two versions (2026-11-23: 不同電腦之間常錯亂).
  // A browser that was showing the board's current version follows it to the new current one; an older version opened on
  // purpose (檢視) or through a link stays where it is.
  useEffect(() => {
    if (!workspaceListSettled || !activeVersionInfo || !followsCurrentRef.current) return;
    if (pendingBomLocationRef.current || bomTableLocationRef.current) return;
    const { series, version } = activeVersionInfo;
    if (version.isCurrent || series.current.workspace.id === version.workspace.id) return;
    const target = series.current;
    switchActiveBomRef.current(target.workspace.id);
    if (Date.now() < ownVersionChangeUntilRef.current) return;
    toast({
      title: `「${series.name}」的目前版本已改為 ${target.displayNumber}`,
      description: `有人把目前版本從 ${version.displayNumber} 換成 ${target.displayNumber}，畫面已跟著切換，所有人看到的是同一版。要看 ${version.displayNumber}，請到 BOM 管理按「檢視」。`,
    });
  }, [activeVersionInfo, workspaceListSettled, toast]);

  const searchTokens = useMemo(() => parseSearchTokens(deferredQuery), [deferredQuery]);
  const hasActiveColumnFilters = Object.values(columnFilters).some((values) => values != null);

  const groupRuntimeIndex = useMemo(() => {
    const refPrefixes = new Set<string>();
    const uniqueMpnCountByGroup = new Map<string, number>();
    const recordColumnsByRecordId = new Map<string, CachedRecordColumnValues>();

    displayGroups.forEach((group) => {
      const uniqueMpnCount = getUniqueMpnCountForRecords(group.records);
      uniqueMpnCountByGroup.set(group.key, uniqueMpnCount);

      if (searchTokens.length > 0) {
        const refTokens = Array.from(new Set(
          [
            group.displayRef,
            ...group.locations.flatMap(location => [location.primaryRecord.refDes, location.primaryRecord.refGroup]),
          ]
            .flatMap((value) => splitRefDesignators(value))
            .map(normalizeMaterialSearchText)
            .filter(Boolean),
        ));
        refTokens.forEach((refToken) => {
          for (let prefixLength = 1; prefixLength <= refToken.length; prefixLength += 1) {
            refPrefixes.add(refToken.slice(0, prefixLength));
          }
        });
      }

      if (!hasActiveColumnFilters) return;

      group.locations.forEach(location => location.records.forEach(record => {
        recordColumnsByRecordId.set(record.id, Object.fromEntries(FILTER_KEYS.map(key =>
          [key, createCachedColumnValues(getRecordColumnValues(record, location, key))],
        )) as CachedRecordColumnValues);
      }));
    });

    return {
      recordColumnsByRecordId,
      refPrefixes,
      uniqueMpnCountByGroup,
    };
  }, [displayGroups, hasActiveColumnFilters, searchTokens.length]);

  const columnFilterSets = useMemo(
    () => FILTER_KEYS.reduce((result, key) => {
      const normalized = normalizeColumnFilterSelection(columnFilters[key]);
      result[key] = normalized === null ? null : new Set(normalized);
      return result;
    }, {} as Record<ColumnFilterKey, Set<string> | null>),
    [columnFilters],
  );

  const matchesRecordSearch = useCallback((record: MaterialRecord, group: MaterialGroup) => {
    if (searchTokens.length === 0) return true;
    if (searchColumn !== "all") {
      const values = searchColumn === "material" ? [record.name] : getRecordColumnValues(record, group, searchColumn);
      return searchTokens.every(token => values.some(value => searchColumn === "refDes"
        ? matchesMaterialReference(value, token)
        : normalizeMaterialSearchText(value).includes(token)));
    }
    const applicationText = isMeManufacturedRecord(group.primaryRecord) ? ME_APPLICATION_EXEMPTION_LABEL
      : !group.primaryRecord.applicationExempt && !hasMaterialPartNumber(group.primaryRecord)
        ? "未提供虛擬／實體料號 料號待補 完全無料" : "已提供料號 已提供實體料號或虛擬料號";
    const alternativeText = getUniqueMpnCount(group) <= 1 ? "單一料 無替代料 單一來源 single source no alternative" : "有替代料 multiple source alternative";
    const text = normalizeMaterialSearchText(`${record.searchText} ${record.note ?? ""} ${applicationText} ${alternativeText}`);
    const refs = splitRefDesignators(record.refDes, record.refGroup, group.displayRef);
    return searchTokens.every(token => {
      if (isMaterialReferenceQuery(token)) return refs.some(ref => matchesMaterialReference(ref, token))
        || [record.manufacturerPartNumber, record.manufacturerPartNumberAlt, record.partNumber, record.virtualAlternative]
          .some(value => normalizeMaterialSearchText(value) === token);
      const isRefPrefix = (token.length === 1 || /\d/.test(token)) && groupRuntimeIndex.refPrefixes.has(token);
      return isRefPrefix ? refs.some(ref => normalizeMaterialSearchText(ref).startsWith(token)) : text.includes(token);
    });
  }, [groupRuntimeIndex.refPrefixes, searchColumn, searchTokens]);

  const matchesSearch = useCallback((group: MaterialGroup) => {
    if (searchTokens.length === 0) return true;
    return ((group as MaterialMainGroup).locations ?? [group]).some(location =>
      location.records.some(record => matchesRecordSearch(record, location)));
  }, [matchesRecordSearch, searchTokens.length]);

  const matchesAvailability = useCallback((group: MaterialGroup) => {
    const noAlternative = (groupRuntimeIndex.uniqueMpnCountByGroup.get(group.key) ?? 0) <= 1;
    const mains = ((group as MaterialMainGroup).locations ?? [group]).map(location => location.primaryRecord);
    const mustApply = mains.some(record => !record.applicationExempt && !hasMaterialPartNumber(record));

    return (
      availability === "all" ||
      (availability === "usable" && mains.some(hasMaterialPartNumber)) ||
      (availability === "required" && mustApply) ||
      (availability === "pending" && mains.some(record => record.isPending && !record.applicationExempt)) ||
      (availability === "risk" && mains.some(record => record.isRisk)) ||
      (availability === "single" && noAlternative)
    );
  }, [availability, groupRuntimeIndex.uniqueMpnCountByGroup]);

  // Only the "marked only" view depends on the marked set; toggling a star
  // otherwise must not re-filter and re-sort every group on the page.
  const markedFilterSet = showMarkedOnly ? markedGroupKeySet : null;
  const markedLocationFilterSet = showMarkedOnly ? personalMarks.keys : null;
  const matchesMarkedState = useCallback((group: MaterialGroup) => {
    return !markedFilterSet || markedFilterSet.has(group.key);
  }, [markedFilterSet]);

  const getMatchingGroup = useCallback((group: MaterialMainGroup, ignoredKey?: ColumnFilterKey) => {
    if (locatedBomCandidate) return searchMaterialMainGroup(group, record => record.id === locatedBomCandidate.id);
    const scoped = !markedLocationFilterSet && !hasActiveColumnFilters ? group
      : filterMaterialMainGroup(group, (record, location) => (!markedLocationFilterSet
        || getMaterialMarkKeys(location).some(key => markedLocationFilterSet.has(key)))
        && FILTER_KEYS.every(key => {
          if (key === ignoredKey) return true;
          const selectedSet = columnFilterSets[key];
          if (selectedSet === null) return true;
          const cachedValues = groupRuntimeIndex.recordColumnsByRecordId.get(record.id)?.[key]
            ?? createCachedColumnValues(getRecordColumnValues(record, location, key));
          return cachedValues.raw.some(value => selectedSet.has(value));
        }));
    return scoped && searchTokens.length > 0 ? searchMaterialMainGroup(scoped, matchesRecordSearch) : scoped;
  }, [columnFilterSets, groupRuntimeIndex, hasActiveColumnFilters, locatedBomCandidate, markedLocationFilterSet, matchesRecordSearch, searchTokens.length]);

  const searchAvailabilityGroups = useMemo(
    () => locatedBomCandidate ? displayGroups.filter(group => group.records.some(record => record.id === locatedBomCandidate.id))
      : displayGroups.filter((group) => matchesMarkedState(group) && matchesSearch(group) && matchesAvailability(group)),
    [displayGroups, locatedBomCandidate, matchesAvailability, matchesMarkedState, matchesSearch],
  );

  const getColumnFilterOptions = useCallback((key: ColumnFilterKey) => {
    const valueGroups = searchAvailabilityGroups
      .flatMap(group => {
        const matchingGroup = getMatchingGroup(group, key);
        return matchingGroup ? [Array.from(new Set(matchingGroup.locations.flatMap(location =>
          getRecordColumnValues(location.primaryRecord, location, key))))] : [];
      });

    return key === "trackingStatus"
      ? buildTrackingStatusFilterOptions(valueGroups)
      : buildExcelFilterOptions(valueGroups);
  }, [getMatchingGroup, searchAvailabilityGroups]);

  const filteredGroups = useMemo(() => {
    const result = searchAvailabilityGroups.flatMap(group => {
      const matchingGroup = getMatchingGroup(group);
      return matchingGroup ? [matchingGroup] : [];
    });

    if (columnSort) return sortMaterialTableRows(result, columnSort.direction, group =>
      columnSort.key === "material" ? group.primaryRecord.name : getRecordColumnValues(group.primaryRecord, group, columnSort.key)[0]);
    return [...result].sort((left, right) => {
      const leftUniqueMpnCount = groupRuntimeIndex.uniqueMpnCountByGroup.get(left.key) ?? getUniqueMpnCount(left);
      const rightUniqueMpnCount = groupRuntimeIndex.uniqueMpnCountByGroup.get(right.key) ?? getUniqueMpnCount(right);
      const leftNoAlternative = leftUniqueMpnCount <= 1;
      const rightNoAlternative = rightUniqueMpnCount <= 1;

      if (sortMode === "single-source" && leftNoAlternative !== rightNoAlternative) {
        return leftNoAlternative ? -1 : 1;
      }
      if (sortMode === "alternatives" && leftUniqueMpnCount !== rightUniqueMpnCount) {
        return rightUniqueMpnCount - leftUniqueMpnCount;
      }
      if (sortMode === "approved" && left.approvedCount !== right.approvedCount) {
        return right.approvedCount - left.approvedCount;
      }
      if (sortMode === "pending" && left.pendingCount !== right.pendingCount) {
        return right.pendingCount - left.pendingCount;
      }
      return REF_COLLATOR.compare(left.displayRef, right.displayRef);
    });
  }, [columnSort, getMatchingGroup, groupRuntimeIndex.uniqueMpnCountByGroup, searchAvailabilityGroups, sortMode]);

  const filteredMarkKeysByGroup = useMemo(() => new Map(filteredGroups.map(group => [group.key, getMaterialMarkKeys(group)])), [filteredGroups]);

  // Exports keep original location quantities even when the screen combines main rows.
  const orderedRecordRows = useMemo(() => {
    return filteredGroups.flatMap((main, groupIndex) => main.locations.flatMap(group =>
      getSortedAlternatives(group).filter(record => !main.searchMatchIds || main.searchMatchIds.has(record.id)).map(record => ({ group, record, groupIndex }))));
  }, [filteredGroups]);

  const activeFilterChips = useMemo(() => {
    if (locatedBomCandidate) return [{ key: "nv-location", label: `${locatedBomCandidate.returnDiff ? "版本比對定位" : "NV 比對定位"}：${locatedBomCandidate.mpn || locatedBomCandidate.manufacturer || "未填 MPN"} · ${locatedBomCandidate.refDes}` }];
    const chips: Array<{ key: string; label: string }> = [];

    if (query) chips.push({ key: "query", label: `關鍵字：${query}` });
    if (searchColumn !== "all") chips.push({ key: "searchColumn", label: `搜尋篩選工具：${COLUMN_FILTER_LABELS[searchColumn]}` });
    if (availability !== "all") {
      chips.push({ key: "availability", label: `狀態：${AVAILABILITY_FILTER_LABELS[availability]}` });
    }
    if (showMarkedOnly) chips.push({ key: "marked", label: "僅顯示我的標記" });

    FILTER_KEYS.forEach((key) => {
      const values = columnFilters[key];
      if (values == null) return;
      const preview = values.slice(0, 2).join("、");
      const remainder = values.length > 2 ? ` 等 ${values.length} 項` : "";
      chips.push({ key: `column:${key}`, label: `${COLUMN_FILTER_LABELS[key]}：${values.length ? `${preview}${remainder}` : "未選任何值"}` });
    });

    return chips;
  }, [availability, columnFilters, locatedBomCandidate, query, searchColumn, showMarkedOnly]);

  const totalPages = isFullDatasetLoaded
    ? Math.max(1, Math.ceil(filteredGroups.length / pageSize))
    : 1;
  const noAlternativeCount = useMemo(
    () => dataset.groups.filter(hasNoAlternative).length,
    [dataset.groups]
  );
  const usableGroupCount = useMemo(
    () => dataset.groups.filter((group) => group.records.some(hasMaterialPartNumber)).length,
    [dataset.groups]
  );
  const pendingMaterialGroups = useMemo(() => dataset.groups.filter((group) => group.records.some((record) => record.needsApplication || isTrackedMaterialApplication(record))), [dataset.groups]);
  // Applications made on earlier versions of this board that the version on screen does not hold (a new Excel dropped
  // that vendor line, or an upload did not carry it). They stay in 待處理料, 每週申請進度 and both exports, read-only,
  // from the version they were made on (AGENTS.md: 申請過的料件…待處理料、每週進度與匯出都須保留).
  // Every other version of this board, newer ones too: back on V1 to check something, what was added on V2 (applications,
  // parts added by hand) still shows, grouped under V2. Newest first, so a line carried through several versions is listed
  // once, from its latest copy.
  const otherVersions = useMemo(() => {
    if (!activeVersionInfo) return [];
    return activeVersionInfo.series.versions.filter((item) => item.workspace.id !== activeVersionInfo.version.workspace.id).reverse();
  }, [activeVersionInfo]);
  const otherVersionsKey = otherVersions.map((item) => `${item.workspace.id}@${item.workspace.updatedAt}`).join("|");
  const previousWorkspaceId = activeVersionInfo?.version.version.previousWorkspaceId;
  const otherRecordsCache = useRef(new Map<string, { updatedAt: string; records: MaterialWorkbookRecord[] }>());
  const [otherVersionsAttempt, setOtherVersionsAttempt] = useState(0);
  const [otherVersionRecords, setOtherVersionRecords] = useState<{ forWorkspaceId: string; key: string; versions: Array<{ workspaceId: string; label: string; records: MaterialWorkbookRecord[]; newer: boolean }>; failed: string[] } | null>(null);
  useEffect(() => {
    if (otherVersions.length === 0) { setOtherVersionRecords(null); return; }
    // The version on screen first (E1.s, 2026-11-23: 「BOM時間超長」): the board's 15 other versions (~6 MB) were read at the
    // same time as the board itself and slowed it down. They start once this version is fully loaded, newest first, two at a
    // time, from this browser's copy when a version has not changed (loadBomVersionRecords).
    if (!isFullDatasetLoaded) return;
    let cancelled = false;
    const forWorkspaceId = activeWorkspace.id;
    const activeNumber = activeVersionInfo?.version.version.versionNumber ?? Number.POSITIVE_INFINITY;
    type Loaded = { workspaceId: string; label: string; records: MaterialWorkbookRecord[]; newer: boolean };
    const results: Array<{ ok: true; value: Loaded } | { ok: false }> = [];
    let nextPosition = 0;
    const readNext = async () => {
      while (!cancelled && nextPosition < otherVersions.length) {
        const position = nextPosition++;
        const item = otherVersions[position];
        try {
          const cached = otherRecordsCache.current.get(item.workspace.id);
          const records = cached && cached.updatedAt === item.workspace.updatedAt
            ? cached.records
            : await loadBomVersionRecords(item.workspace.id, { updatedAt: item.workspace.updatedAt, recordCount: item.workspace.payload.recordCount });
          otherRecordsCache.current.set(item.workspace.id, { updatedAt: item.workspace.updatedAt, records });
          results[position] = { ok: true, value: { workspaceId: item.workspace.id, label: item.displayNumber, records, newer: item.version.versionNumber > activeNumber } };
        } catch {
          // One version that cannot be read (deleted meanwhile, offline) does not hide the others; the dialog names it and offers 重試.
          results[position] = { ok: false };
        }
      }
    };
    void Promise.all([readNext(), readNext()]).then(() => {
      if (cancelled) return;
      const versions = results.flatMap((result) => (result?.ok ? [result.value] : []));
      const failed = results.flatMap((result, position) => (result && !result.ok ? [otherVersions[position].displayNumber] : []));
      setOtherVersionRecords({ forWorkspaceId, key: otherVersionsKey, versions, failed });
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- otherVersionsKey stands for otherVersions
  }, [activeWorkspace.id, otherVersionsKey, otherVersionsAttempt, isFullDatasetLoaded]);
  const otherVersionsReady = Boolean(otherVersionRecords && otherVersionRecords.forWorkspaceId === activeWorkspace.id && otherVersionRecords.key === otherVersionsKey);
  // Pairing is the expensive part and depends only on the rows' identity; a status, owner or Note change reuses it.
  const currentRowShape = useMemo(() => basePayload.records.map((record) => [record.id, record.refDes, record.refGroup, record.manufacturer, record.manufacturerPartNumber, record.partNumber, record.virtualAlternative ?? "", record.name].join("\u0001")).join("\u0002"), [basePayload.records]);
  // Linked one version at a time with a turn for the browser in between, so a board with many versions never holds the page
  // (16 versions took a quarter of a second in one go). Until a new linking is done the previous one stays in use.
  const [otherVersionLinkState, setOtherVersionLinkState] = useState<{ key: string; forWorkspaceId: string; links: BomVersionLink[] } | null>(null);
  useEffect(() => {
    if (!otherVersionsReady || !isFullDatasetLoaded || !otherVersionRecords) return;
    let cancelled = false;
    const { key, forWorkspaceId, versions } = otherVersionRecords;
    const linker = createBomVersionLinker(basePayload.records, versions);
    void (async () => {
      const links: BomVersionLink[] = [];
      for (let index = 0; index < versions.length; index += 1) {
        await yieldToBrowser();
        if (cancelled) return;
        links.push(linker.link(index));
      }
      if (!cancelled) setOtherVersionLinkState({ key, forWorkspaceId, links });
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- currentRowShape stands for the rows' identity
  }, [otherVersionsReady, isFullDatasetLoaded, otherVersionRecords, currentRowShape]);
  const otherVersionsLinked = Boolean(otherVersionsReady && otherVersionLinkState && otherVersionLinkState.key === otherVersionRecords?.key && otherVersionLinkState.forWorkspaceId === activeWorkspace.id);
  const otherVersionLinks = otherVersionsLinked && otherVersionLinkState ? otherVersionLinkState.links : NO_VERSION_LINKS;
  const retained = useMemo(() => (
    otherVersionLinks.length > 0 ? classifyRetainedApplications(otherVersionLinks, new Map(basePayload.records.map((record) => [record.id, record] as const)), previousWorkspaceId) : { retained: [], recarry: 0 }
  ), [otherVersionLinks, basePayload.records, previousWorkspaceId]);
  const retainedPendingGroups = useMemo(() => {
    const bySource = new Map<string, MaterialWorkbookRecord[]>();
    for (const item of retained.retained) bySource.set(item.fromWorkspaceId, [...(bySource.get(item.fromWorkspaceId) ?? []), item.record]);
    return [...bySource].flatMap(([workspaceId, records]) => buildMaterialDataset({ sourceFile: "", sheetName: "", generatedAt: "", recordCount: records.length, records }).groups
      .map((group) => ({ ...group, key: `retained:${workspaceId}:${group.key}` })));
  }, [retained]);
  // 待處理料 says for every line of this version: added here, or since which version, and what changed since the previous one.
  const lineHistories = useMemo(() => (
    otherVersionLinks.length > 0 ? describeBomLineHistories(otherVersionLinks, basePayload.records, previousWorkspaceId) : new Map<string, BomLineHistory>()
  ), [otherVersionLinks, basePayload.records, previousWorkspaceId]);
  const previousVersionLabel = activeVersionInfo?.series.versions.find((item) => item.workspace.id === previousWorkspaceId)?.displayNumber;
  const openRecarryComparison = activeVersionInfo && previousWorkspaceId && activeVersionInfo.series.versions.some((item) => item.workspace.id === previousWorkspaceId)
    ? () => {
      setPendingDialogOpen(false);
      setBomDiffRequest({ token: Date.now(), seriesId: activeVersionInfo.series.id, before: previousWorkspaceId, after: activeWorkspace.id, lostOnly: true });
      setBomManagerOpen(true);
    }
    : undefined;
  const weeklyPendingRecords = useMemo(() => [...buildPendingApplications(pendingMaterialGroups, { includeAlternates: weeklyIncludeAlternates }), ...buildPendingApplications(retainedPendingGroups, { includeAlternates: true })].map(application => application.record), [pendingMaterialGroups, retainedPendingGroups, weeklyIncludeAlternates]);
  const discouragedMaterialRows = useMemo(() => collectDiscouragedMaterialRows(dataset.records), [dataset.records]);
  const excludedDiscouragedCount = useMemo(() => countExcludedDiscouragedRows(dataset.records), [dataset.records]);
  const discouragedMaterialCount = discouragedMaterialRows.length;
  const [nonPvlDialogOpen, setNonPvlDialogOpen] = useState(false);
  const [rlcPriorityOpen, setRlcPriorityOpen] = useState(false);
  const [assigningBomProjectId, setAssigningBomProjectId] = useState<string | null>(null);
  const bomProjectAssignmentRef = useRef<ReturnType<typeof captureBomWrite> | null>(null);
  useEffect(() => { setAssigningBomProjectId(null); }, [canEdit, user?.userId]);
  const rlcProjectId = activeWorkspace.project?.projectId ?? null;
  const rlcRules = useRlcPriority(rlcProjectId, user?.userId ?? null, rlcPriorityOpen);
  const [isExportingDiscouraged, setIsExportingDiscouraged] = useState(false);
  const exportDiscouragedMaterials = async () => {
    const rows = discouragedMaterialRows;
    if (rows.length === 0) {
      toast({ title: "沒有不建議料", description: "目前 BOM 的零件狀態沒有「不建議使用／不建議用料」的料。" });
      return;
    }
    setIsExportingDiscouraged(true);
    try {
      const fileName = await exportDiscouragedMaterialsExcel({
        rows,
        workspaceName: activeWorkspace.name,
        exportedBy: user?.displayName || user?.username || "未知使用者",
      });
      toast({ title: "不建議料明細已匯出", description: `${rows.length.toLocaleString()} 筆 · ${fileName}`, variant: "success" });
    } catch (error) {
      toast({ title: "不建議料匯出失敗", description: error instanceof Error ? error.message : "請稍後再試。", variant: "destructive" });
    } finally {
      setIsExportingDiscouraged(false);
    }
  };
  const exportNonPvlList = async (selectedParts: string[]) => {
    const allowed = new Set(collectNonPvlPartNumbers(discouragedMaterialRows));
    const partNumbers = [...new Set(selectedParts)].filter(partNumber => allowed.has(partNumber));
    if (partNumbers.length === 0) {
      toast({ title: "沒有可申請的實體料號", description: "不建議料都還沒有實體料號，先補料號再匯出 PLM 申請清單。" });
      return;
    }
    setIsExportingDiscouraged(true);
    try {
      const fileName = await exportNonPvlApplyList({ partNumbers, workspaceName: activeWorkspace.name });
      toast({ title: "PLM 申請清單已匯出", description: `${partNumbers.length.toLocaleString()} 個實體料號 · ${fileName}，請到 PLM 的 Non PVL 申請上傳。`, variant: "success" });
    } catch (error) {
      toast({ title: "PLM 申請清單匯出失敗", description: error instanceof Error ? error.message : "請稍後再試。", variant: "destructive" });
    } finally {
      setIsExportingDiscouraged(false);
    }
  };
  const requiredApplicationCount = useMemo(() => displayGroups.filter(group => group.locations.some(location => !location.primaryRecord.applicationExempt && !hasMaterialPartNumber(location.primaryRecord))).length, [displayGroups]);
  const pendingApplicationCount = useMemo(() => buildPendingApplications(pendingMaterialGroups).length + buildPendingApplications(retainedPendingGroups, { includeAlternates: true }).length, [pendingMaterialGroups, retainedPendingGroups]);
  const pendingGroupCount = useMemo(
    () => dataset.groups.filter((group) => group.pendingCount > 0).length,
    [dataset.groups]
  );
  const riskGroupCount = useMemo(
    () => dataset.groups.filter((group) => group.riskCount > 0).length,
    [dataset.groups]
  );
  const visibleGroups = useMemo(() => {
    const start = isFullDatasetLoaded ? (page - 1) * pageSize : 0;
    return filteredGroups.slice(start, start + pageSize);
  }, [filteredGroups, isFullDatasetLoaded, page, pageSize]);

  const visibleGroupRows = useMemo(
    () => visibleGroups.map(group => {
      const matchingRecords = getSortedAlternatives(group);
      const primaryAlternative = matchingRecords[0] ?? group.primaryRecord;
      const virtualAlternativeRecord = primaryAlternative;
      const locationMainIds = new Set(group.locations.map(location => location.primaryRecord.id));
      const secondaryAlternatives = matchingRecords.filter(record => !locationMainIds.has(record.id));
      const trackingRecord = getBestTrackingRecord(matchingRecords.length > 0 ? matchingRecords : group.records, primaryAlternative);

      return {
        locations: group.locations,
        group,
        matchingRecords,
        primaryAlternative,
        virtualAlternativeRecord,
        trackingRecord,
        secondaryAlternatives,
        uniqueMpnCount: getUniqueMpnCountForRecords(matchingRecords),
        searchAlternativeCount: group.searchMatchIds ? secondaryAlternatives.filter(record => group.searchMatchIds!.has(record.id)).length : 0,
      };
    }),
    [visibleGroups],
  );

  useEffect(() => {
    setPage(1);
  }, [availability, columnFilters, columnSort, deferredQuery, pageSize, showMarkedOnly, sortMode]);

  useEffect(() => {
    setNvBomTableLocation(null);
  }, [availability, columnFilters, columnSort, query, searchColumn, showMarkedOnly, sortMode]);

  useEffect(() => {
    if (!pendingBomLocation || !canMatchNvBom || activeWorkspace.id !== pendingBomLocation.workspaceId || restoredViewBomId !== pendingBomLocation.workspaceId) return;
    setPendingBomLocation(null);
    locateCurrentBomRef.current(pendingBomLocation);
  }, [pendingBomLocation, canMatchNvBom, activeWorkspace.id, restoredViewBomId]);

  // A waiting location is dropped as soon as another BOM is chosen, so it never lands later on the wrong board.
  // A link to a version that no longer exists says so instead of silently showing another BOM.
  useEffect(() => {
    // Decided only once the BOM list has loaded: before that the page may still be on a placeholder BOM.
    if (!pendingBomLocation || !workspaceListSettled) return;
    const missing = !bomWorkspaces.some((workspace) => workspace.id === pendingBomLocation.workspaceId);
    if (activeBomId === pendingBomLocation.workspaceId && !missing) return;
    setPendingBomLocation(null);
    if (missing) toast({ title: "找不到連結裡的 BOM 版本", description: "這個版本可能已被刪除，畫面顯示的是其他 BOM。請回到 BOM 管理重新比對。", variant: "destructive" });
  }, [activeBomId, pendingBomLocation, workspaceListSettled, bomWorkspaces, toast]);

  // A part located from a version comparison is mirrored into the URL (AGENTS rule 4); clearing it clears the link.
  useEffect(() => {
    if (typeof window === "undefined" || pendingBomLocation) return;
    const located = nvBomTableLocation?.returnDiff && nvBomTableLocation.workspaceId === activeBomId ? nvBomTableLocation : null;
    const url = new URL(window.location.href);
    writeBomLocateLocation(url, located?.returnDiff ? { recordId: located.id, workspaceId: located.workspaceId, returnTo: { seriesId: located.returnDiff.seriesId, before: located.returnDiff.before, after: located.returnDiff.after, lostOnly: Boolean(located.returnDiff.lostOnly) } } : null);
    if (url.href !== window.location.href) replaceWorkspaceHistory(url);
  }, [nvBomTableLocation, pendingBomLocation, activeBomId]);

  useEffect(() => {
    if (!locatedBomCandidate || bomManagerOpen) return;
    const frame = requestAnimationFrame(() => {
      const row = tableResultsRef.current?.querySelector<HTMLElement>("[data-nv-bom-located]");
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [bomManagerOpen, locatedBomCandidate]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const toggleExpanded = (key: string) => {
    setExpandedKey((current) => (current === key ? null : key));
  };

  const handleCopy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: "已複製廠商料號", description: value });
    } catch {
      toast({ title: "無法複製", description: "請手動選取料號。", variant: "destructive" });
    }
  };

  const showCollaborativeUnavailableToast = () => {
    const title = collaborationStatus === "error"
      ? "多人同步暫時異常"
      : collaborationStatus === "checking"
        ? "正在檢查共享狀態"
        : "多人同步未啟用";
    toast({
      title,
      description: collaborationStatusMeta.bannerText || collaborationStatusMeta.description,
      variant: "destructive",
    });
  };

  const showDatasetSyncingToast = () => {
    toast({
      title: "完整資料仍在背景同步",
      description: "目前已可先查看料號；完整資料到齊後會自動開放新增、修改與上傳。",
    });
  };

  const handleWorkbookImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    const boundSeriesId = uploadTargetSeriesRef.current;
    uploadTargetSeriesRef.current = null;
    if (files.length === 0) return;
    if (!canEditModuleAccess) {event.target.value = ""; return;}
    if (!isCollaborativeReady) {
      event.target.value = "";
      showCollaborativeUnavailableToast();
      return;
    }
    if (!isFullDatasetLoaded) {
      event.target.value = "";
      showDatasetSyncingToast();
      return;
    }

    setIsImporting(true);
    try {
      // Parsing only. Nothing is written until the user confirms which series each file belongs to.
      const uploads: PendingBomUpload[] = [];
      for (const file of files) {
        const { importNotes, ...payload } = await parseMaterialWorkbookFile(file);
        const boundSeries = boundSeriesId ? seriesList.find((series) => series.id === boundSeriesId) ?? null : null;
        const inferred = boundSeries ?? inferBomSeriesForFile(file.name, seriesList);
        uploads.push({
          key: `${file.name}:${file.size}:${file.lastModified}:${uploads.length}`,
          file,
          payload,
          importNotes,
          checks: checkBomUploadRows(payload.records),
          target: inferred?.id ?? NEW_BOM_SERIES_TARGET,
          seriesName: inferred?.name ?? bomFileBaseName(file.name),
        });
      }
      setPendingUploads(uploads);
      setBomManagerOpen(false);
      setUploadDialogOpen(true);
    } catch (error) {
      toast({
        title: "Excel 讀取失敗",
        description: error instanceof Error ? error.message : "請確認欄位格式。",
        variant: "destructive",
      });
    } finally {
      setIsImporting(false);
      event.target.value = "";
    }
  };

  const loadVersionRecords = async (workspaceId: string) => {
    if (workspaceId === activeWorkspace.id && isFullDatasetLoaded) return activeWorkspace.payload.records;
    return loadBomWorkspaceRecords(workspaceId);
  };

  // AI column review of a staged upload, with the model set up in API 管理 (an OpenAI one first). Loaded on demand.
  // Only the batches named in onlyBatches when retrying the ones that failed.
  const reviewBomUpload: BomUploadReview = async (records, onProgress, signal, onlyBatches) => {
    const { pickBomReviewModel, reviewBomRowsWithAi } = await import("./bomUploadAiReview");
    const model = await pickBomReviewModel();
    signal.throwIfAborted();
    if (!model) return null;
    const result = await reviewBomRowsWithAi(records, model, { onProgress, signal, onlyBatches });
    return { modelLabel: model.label, ...result };
  };

  const confirmBomUploads = async (meta: BomUploadMeta) => {
    const uploads = pendingUploads;
    if (uploads.length === 0) return;
    ownVersionChangeUntilRef.current = Date.now() + 120_000;
    let writeScope;
    try {writeScope = captureBomWrite();} catch {return;}
    if (!isCollaborativeReady) {
      showCollaborativeUnavailableToast();
      return;
    }

    setIsImporting(true);
    const actor = user?.displayName || user?.username || "";
    const importProject = toBomWorkspaceProject(activeProject);
    const report: string[] = [];
    // Not warnings: what the upload kept from the previous version (料號 and the like the new Excel left blank).
    const keptNotes: string[] = [];
    const createdSeriesIds = new Set<string>();
    let workspaces = bomWorkspaces;
    let lastWorkspaceId = activeBomId;
    let orphanedTotal = 0;
    let newSeriesCount = 0;
    let newSeriesRecords = 0;
    let newVersionCount = 0;
    let trackedTotal = 0;
    // Every new version of an existing series is compared with the version it replaced; the result toast names each one.
    const comparisons: Array<{ seriesId: string; seriesName: string; before: string; beforeNumber: string; after: string; afterNumber: string; summary: ReturnType<typeof diffBomRecords>["summary"] }> = [];
    try {
      // A new version starts from the board's page progress as stored now; the copies held on this page can lag behind a
      // colleague's save. If it cannot be read, the copies on this page are used.
      const storedPageTrackers = await loadPageTrackerMap().catch(() => null);
      // Which version is current, and the next number, as stored now: a colleague may have switched or uploaded since this
      // page loaded, and carrying from (or un-flagging) a stale "current" mixed versions up between computers (2026-11-23).
      const storedVersions = await loadBomWorkspaceVersions();
      assertBomWriteCurrent(writeScope);
      workspaces = workspaces.map((workspace) => {
        const version = storedVersions.get(workspace.id);
        return version && JSON.stringify(version) !== JSON.stringify(workspace.version ?? null) ? { ...workspace, version } : workspace;
      });
      for (const upload of uploads) {
        assertBomWriteCurrent(writeScope);
        const currentSeriesList = buildBomSeriesList(workspaces);
        const requestedName = upload.seriesName.trim().slice(0, BOM_SERIES_NAME_LIMIT) || bomFileBaseName(upload.file.name);
        // Two files that both start "the same new series" in one batch become V1 and V2 of it.
        const series = upload.target === NEW_BOM_SERIES_TARGET
          ? currentSeriesList.find((candidate) => createdSeriesIds.has(candidate.id) && candidate.name === requestedName) ?? null
          : currentSeriesList.find((candidate) => candidate.id === upload.target) ?? null;
        if (upload.target !== NEW_BOM_SERIES_TARGET && !series) throw new Error(`找不到要加入的 BOM 系列（${upload.file.name}），請重新整理後再試。`);
        const previous = series?.current ?? null;
        const versionNumber = series ? nextBomVersionNumber(series) : 1;
        const seriesId = series ? series.id : createBomSeriesId();
        const seriesName = series?.name ?? requestedName;
        const workspaceId = createBomVersionWorkspaceId(seriesName, versionNumber);
        let records = upload.payload.records;
        let carry: BomWorkspaceVersion["carry"];
        let comparison: ReturnType<typeof diffBomRecords>["summary"] | null = null;
        if (previous) {
          const previousRecords = await loadVersionRecords(previous.workspace.id);
          assertBomWriteCurrent(writeScope);
          const carried = carryBomTracking(previousRecords, upload.payload.records);
          records = carried.records;
          if (carried.fieldsKept > 0) {
            keptNotes.push(`${uploads.length > 1 ? `${upload.file.name}：` : ""}新 Excel 有 ${carried.fieldsKept.toLocaleString()} 顆料的料號、Schematic_Part、Footprint 等欄位是空的，已沿用 ${previous.displayNumber} 同一顆料填好的內容（新 Excel 有寫的以新 Excel 為準）`);
          }
          carry = { matched: carried.matched, tracked: carried.tracked, orphaned: carried.orphaned.length, manual: carried.manual };
          orphanedTotal += carried.orphaned.length;
          trackedTotal += carried.tracked;
          comparison = diffBomRecords(previousRecords, records).summary;
        }
        // Dated after every switch and upload stored for the series, so this new version is current on every computer.
        const stamp = series ? nextBomCurrentStamp(series.versions.map((item) => item.version)) : new Date().toISOString();
        const workspace: BomWorkspace = {
          id: workspaceId,
          name: seriesName,
          payload: { ...upload.payload, records, recordCount: records.length },
          // A new version joins the board's one page progress (its versions' copies combined).
          pageTracker: series ? combineBomPageTrackers(series.versions.map((item) => storedPageTrackers?.get(item.workspace.id) ?? item.workspace.pageTracker)) : undefined,
          tableColorTheme: previous?.workspace.tableColorTheme,
          project: previous?.workspace.project ?? importProject,
          updatedAt: stamp,
        };
        await saveBomWorkspace(workspace, () => assertBomWriteCurrent(writeScope));
        if (!isBomWriteCurrent(writeScope)) return;
        if (workspace.project) {
          await saveBomWorkspaceProject(workspaceId, workspace.project, () => assertBomWriteCurrent(writeScope));
          if (!isBomWriteCurrent(writeScope)) return;
        }
        if (series && !series.current.stored) {
          // A BOM uploaded before versioning gets its metadata stored now, as the earlier versions of this series.
          for (const item of series.versions) {
            await saveBomWorkspaceVersion(item.workspace.id, { ...item.version, seriesId, seriesName, isCurrent: false, currentChangedAt: stamp }, () => assertBomWriteCurrent(writeScope));
          }
        } else if (series) {
          // Every version still flagged current (normally just `previous`; two after a switch this page had not seen yet).
          for (const item of series.versions) {
            if (!item.version.isCurrent) continue;
            await saveBomWorkspaceVersion(item.workspace.id, { ...item.version, isCurrent: false, currentChangedAt: stamp }, () => assertBomWriteCurrent(writeScope));
          }
        }
        if (!isBomWriteCurrent(writeScope)) return;
        let version: BomWorkspaceVersion = {
          seriesId, seriesName, versionNumber,
          label: meta.label.slice(0, BOM_VERSION_LABEL_LIMIT),
          note: meta.note.slice(0, BOM_VERSION_NOTE_LIMIT),
          uploadedAt: stamp, uploadedBy: actor,
          previousWorkspaceId: previous?.workspace.id,
          isCurrent: true, currentChangedAt: stamp, carry,
        };
        await saveBomWorkspaceVersion(workspaceId, version, () => assertBomWriteCurrent(writeScope));
        if (!isBomWriteCurrent(writeScope)) return;
        try {
          const source = await uploadBomSourceFile({ workspaceId, file: upload.file });
          assertBomWriteCurrent(writeScope);
          version = { ...version, source };
          await saveBomWorkspaceVersion(workspaceId, version, () => assertBomWriteCurrent(writeScope));
        } catch (error) {
          if (!isBomWriteCurrent(writeScope)) return;
          report.push(`${upload.file.name}：原始 Excel 未保存（${error instanceof Error ? error.message : "儲存空間無法使用"}），版本本身已建立`);
        }
        void logMaterialWorkspaceAction({
          action: "import",
          actor: user,
          metadata: {
            fileName: upload.file.name,
            projectId: workspace.project?.projectId ?? null,
            recordCount: workspace.payload.recordCount,
            sheetName: workspace.payload.sheetName,
            seriesId, seriesName, versionNumber,
            previousWorkspaceId: previous?.workspace.id ?? null,
            carry: carry ?? null,
            replacedExistingWorkspace: false,
          },
          workspaceId,
        });
        const finalWorkspace: BomWorkspace = { ...workspace, version };
        replaceBomWorkspace(finalWorkspace);
        workspaces = [...workspaces.filter((item) => item.id !== workspaceId).map((item) => {
          const legacy = series && !series.current.stored ? series.versions.find((candidate) => candidate.workspace.id === item.id) : undefined;
          return legacy ? { ...item, version: { ...legacy.version, seriesId, seriesName, isCurrent: false, currentChangedAt: stamp } } : item;
        }), finalWorkspace];
        if (series) newVersionCount += 1;
        else { createdSeriesIds.add(seriesId); newSeriesCount += 1; newSeriesRecords += workspace.payload.recordCount; }
        if (previous && comparison) {
          comparisons.push({ seriesId, seriesName, before: previous.workspace.id, beforeNumber: previous.displayNumber, after: workspaceId, afterNumber: `V${versionNumber}`, summary: comparison });
        }
        lastWorkspaceId = workspaceId;
      }

      await reloadBomWorkspaces(lastWorkspaceId).catch(() => {
        report.push("版本已建立，但清單更新失敗。請重新載入頁面查看新版本。");
      });
      if (!isBomWriteCurrent(writeScope)) return;
      setUploadDialogOpen(false);
      setPendingUploads([]);
      // The new version is the board's current one: this browser follows it from now on.
      followsCurrentRef.current = true;
      saveActiveBomFollowsCurrent(true);
      setActiveBomId(lastWorkspaceId);
      setExpandedKey(null);
      setPage(1);
      if (orphanedTotal > 0) {
        report.push(`${orphanedTotal.toLocaleString()} 筆舊版資料沒有帶到新版，${uploads.length > 1 ? "請在各系列比對的「未帶入」補填" : "按「查看差異」補填"}。`);
      }
      const hasWarnings = report.length > 0;
      const createdTitle = uploads.length === 1 ? "BOM 版本已建立" : `${uploads.length} 個 BOM 版本已建立`;
      const UploadResultIcon = hasWarnings ? TriangleAlert : CircleCheck;
      // 查看差異 opens the series that left data behind first (the one the warning is about), otherwise the last one.
      const comparisonResult = comparisons.find((item) => item.summary.trackingLost > 0) ?? comparisons.at(-1) ?? null;
      const openComparison = comparisonResult ? () => {
        setBomDiffRequest({ token: Date.now(), seriesId: comparisonResult.seriesId, before: comparisonResult.before, after: comparisonResult.after, lostOnly: comparisonResult.summary.trackingLost > 0 });
        setBomManagerOpen(true);
      } : null;
      // Any batch of more than one file names the series, even when only one of them replaced an older version.
      const nameSeries = uploads.length > 1;
      const comparisonLine = (item: (typeof comparisons)[number]) => `${nameSeries ? `${item.seriesName} ` : ""}${item.beforeNumber} → ${item.afterNumber}：新增 ${item.summary.added} · 移除 ${item.summary.removed} · 變更 ${item.summary.changed}${item.summary.trackingLost > 0 ? ` · 未帶入 ${item.summary.trackingLost}` : ""}`;
      toast({
        className: cn("bom-upload-toast", hasWarnings && "bom-upload-toast--warning"),
        title: <span className="bom-upload-toast-heading"><UploadResultIcon aria-hidden="true" />{createdTitle}{hasWarnings && "，有資料待確認"}</span>,
        description: <span className="grid gap-1">
          {comparisons.slice(0, 3).map((item) => <strong key={item.after} data-testid="bom-upload-comparison" className="font-semibold text-foreground">{comparisonLine(item)}</strong>)}
          {comparisons.length > 3 && <span>另有 {comparisons.length - 3} 個系列的新版本，可在 BOM 管理逐一比對。</span>}
          {newSeriesCount > 0 && <span>建立新系列 {newSeriesCount} 個，{newSeriesRecords.toLocaleString()} 筆廠商料明細{importProject ? `，歸入「${importProject.projectName}」` : ""}</span>}
          {newVersionCount > 0 && trackedTotal > 0 && <span>已帶入舊版的追蹤、Note、負責人與 SPEC 附件 {trackedTotal.toLocaleString()} 筆</span>}
          {newVersionCount > 0 && trackedTotal === 0 && orphanedTotal === 0 && <span>舊版沒有需要帶入的追蹤、Note、負責人或 SPEC 附件</span>}
          {keptNotes.map((note, index) => <span key={`kept-${index}`} data-testid="bom-upload-fields-kept">{note}</span>)}
          {report.map((warning, index) => <span key={index}>{warning}</span>)}
        </span>,
        action: openComparison ? <ToastAction altText={`查看「${comparisonResult!.seriesName}」${comparisonResult!.beforeNumber} 與 ${comparisonResult!.afterNumber} 的差異`} onClick={openComparison} title={`打開 BOM 版本管理，直接比對「${comparisonResult!.seriesName}」${comparisonResult!.beforeNumber} → ${comparisonResult!.afterNumber}`}>{nameSeries ? `查看「${comparisonResult!.seriesName}」差異` : "查看差異"}</ToastAction> : undefined,
        duration: hasWarnings || openComparison ? 30_000 : undefined,
      });
    } catch (error) {
      if (writeScope && !isBomWriteCurrent(writeScope)) return;
      await reloadBomWorkspaces(activeBomId).catch(() => undefined);
      if (!isBomWriteCurrent(writeScope)) return;
      const completedVersions = newSeriesCount + newVersionCount;
      toast({
        className: completedVersions > 0 ? "bom-upload-toast bom-upload-toast--warning" : undefined,
        title: completedVersions > 0 ? `已建立 ${completedVersions} 個 BOM 版本，其餘處理中斷` : "BOM 版本建立失敗",
        description: error instanceof Error ? error.message : "請稍後再試。",
        variant: completedVersions > 0 ? undefined : "destructive",
        duration: completedVersions > 0 ? 30_000 : undefined,
      });
    } finally {
      if (!writeScope || isBomWriteCurrent(writeScope)) setIsImporting(false);
    }
  };

  const requestSetCurrentBomVersion = (version: BomSeriesVersion, series: BomSeries) => {
    if (!canEditModuleAccess || version.isCurrent) return;
    // Going back (to check the starting point) never brings the newer version's data along; going forward is opt-in
    // and only fills rows the target has nothing on.
    setCarryOnSwitch(false);
    setPendingCurrent({ version, series });
    setPendingCurrentSwapped(null);
    void loadVersionRecords(version.workspace.id)
      .then((records) => { if (hasSwappedVendorColumns(records)) setPendingCurrentSwapped({ workspaceId: version.workspace.id, rows: records.length }); })
      .catch(() => undefined);
  };

  const applyCurrentBomVersion = async () => {
    const target = pendingCurrent;
    setPendingCurrent(null);
    if (!target) return;
    ownVersionChangeUntilRef.current = Date.now() + 60_000;
    let writeScope;
    try {writeScope = captureBomWrite();} catch {return;}
    if (!isCollaborativeReady) {
      showCollaborativeUnavailableToast();
      return;
    }
    const { version } = target;
    try {
      // Decide from the version metadata as stored now: a colleague may have switched or uploaded since this page loaded
      // (2026-11-23: 「新版跟舊版切換時不同電腦之間常錯亂」). `previous` is the version that is current for everyone right now.
      const storedVersions = await loadBomWorkspaceVersions();
      assertBomWriteCurrent(writeScope);
      const series = withStoredBomVersions(target.series, storedVersions);
      const previous = series.current;
      // Every version still flagged current where it is stored is cleared, and the switch is dated after every stored one,
      // so the last switch wins on every computer whatever their clocks say.
      const plan = planBomCurrentVersionWrites(series.versions.map((item) => ({ workspaceId: item.workspace.id, version: item.version, stored: item.stored })), version.workspace.id, series);
      const stamp = plan.stamp;
      const carry = version.version.carry;
      let repairedRows = 0;
      let carriedRows = 0;
      let carriedManual = 0;
      let unmatchedRows = 0;
      const goingForward = version.version.versionNumber > previous.version.versionNumber;
      const carrying = carryOnSwitch && goingForward && previous.workspace.id !== version.workspace.id;
      const loadedTarget = await loadVersionRecords(version.workspace.id);
      assertBomWriteCurrent(writeScope);
      // A version uploaded with 廠商 and 廠商料號 swapped (read literally before 9dcd9627) is put right in place first, so
      // its parts pair with the other version by vendor and MPN; nothing else in the rows changes.
      const targetRecords = hasSwappedVendorColumns(loadedTarget) ? swapVendorColumns(loadedTarget) : loadedTarget;
      if (targetRecords !== loadedTarget) repairedRows = targetRecords.length;
      // Saving the whole version would also write the 頁數進度 copy held on this page, last, after every record; a colleague
      // saving page progress meanwhile would be undone. The switch leaves page progress alone (pageTracker: undefined is
      // skipped by saveBomWorkspace).
      if (carrying) {
        const previousRecords = await loadVersionRecords(previous.workspace.id);
        assertBomWriteCurrent(writeScope);
        // What was entered on the version being left while it was current reaches the target; nothing the target holds is
        // replaced (new tracking entries are added, blank fields filled, hand-added parts from that time appended).
        const filled = fillForwardBomTracking(previousRecords, targetRecords, previous.version.currentChangedAt);
        await saveBomWorkspace({ ...version.workspace, pageTracker: undefined, payload: { ...version.workspace.payload, records: filled.records, recordCount: filled.records.length }, updatedAt: stamp }, () => assertBomWriteCurrent(writeScope));
        carriedRows = filled.filled;
        carriedManual = filled.manual;
        unmatchedRows = filled.unmatched;
      } else if (repairedRows > 0) {
        await saveBomWorkspace({ ...version.workspace, pageTracker: undefined, payload: { ...version.workspace.payload, records: targetRecords, recordCount: targetRecords.length }, updatedAt: stamp }, () => assertBomWriteCurrent(writeScope));
      }
      if (!isBomWriteCurrent(writeScope)) return;
      for (const write of plan.writes) {
        const isTarget = write.workspaceId === version.workspace.id;
        await saveBomWorkspaceVersion(write.workspaceId, { ...write.version, ...(isTarget && carry ? { carry } : {}) }, () => assertBomWriteCurrent(writeScope));
      }
      if (!isBomWriteCurrent(writeScope)) return;
      void logMaterialWorkspaceAction({
        action: "version.current",
        actor: user,
        metadata: { seriesId: series.id, seriesName: series.name, versionNumber: version.version.versionNumber, previousWorkspaceId: previous.workspace.id, carried: carrying, carriedRows, carriedManual, repairedVendorColumns: repairedRows },
        workspaceId: version.workspace.id,
      });
      await reloadBomWorkspaces(version.workspace.id);
      if (!isBomWriteCurrent(writeScope)) return;
      switchActiveBom(version.workspace.id, { followsCurrent: true });
      toast({
        title: `${series.name} 已切換到 ${version.displayNumber}`,
        description: `${repairedRows > 0 ? `已把填反的廠商與廠商料號兩欄換回來（${repairedRows.toLocaleString()} 列）。` : ""}${carrying
          ? `${carriedRows + carriedManual === 0
            ? `這個版本現在是目前版本；${previous.displayNumber} 當目前版本這段期間沒有可以補到這一版的更新，這一版維持原本的資料。`
            : `這個版本現在是目前版本；已把 ${previous.displayNumber} 的更新補到 ${carriedRows.toLocaleString()} 筆料${carriedManual > 0 ? `，並加入 ${carriedManual.toLocaleString()} 筆手動新增的料` : ""}，這一版原本填的都沒有被蓋掉。`}${unmatchedRows > 0
            ? `另有 ${unmatchedRows.toLocaleString()} 筆 ${previous.displayNumber} 的更新在這一版找不到同一顆料，申請會列在待處理料最下面的「${previous.displayNumber} 的料」。`
            : ""}`
          : goingForward ? "這個版本現在是目前版本，其他人也會看到相同結果。" : `這個版本現在是目前版本，維持原本的樣子，沒有帶入 ${previous.displayNumber} 的資料。`}`,
      });
    } catch (error) {
      if (!isBomWriteCurrent(writeScope)) return;
      await reloadBomWorkspaces(activeBomId).catch(() => undefined);
      toast({ variant: "destructive", title: "切換目前版本失敗", description: error instanceof Error ? error.message : "尚未寫入資料庫，請稍後再試。" });
    }
  };

  // 帶入舊版資料: an earlier upload missed website data whose part is still in the current version (an older
  // matching rule, or a part that moved to another location). Only rows without data of their own are written.
  const recarryBomVersion = async ({ series, before, after }: { series: BomSeries; before: BomSeriesVersion; after: BomSeriesVersion }) => {
    const writeScope = captureBomWrite();
    if (!canEditModuleAccess) throw new Error("沒有編輯權限，無法帶入。");
    if (!isCollaborativeReady) throw new Error("共用資料尚未連線，請稍後再帶入。");
    if (!after.isCurrent) throw new Error(`${after.displayNumber} 不是目前版本，只能帶入目前版本。`);
    // Only from the version this one was uploaded over: an older one could bring back what was cleared since.
    if (after.version.previousWorkspaceId !== before.workspace.id) throw new Error(`只能從 ${after.displayNumber} 的前一版帶入。`);
    const onScreen = after.workspace.id === activeWorkspace.id && isFullDatasetLoaded;
    const [previousRecords, target] = await Promise.all([
      loadVersionRecords(before.workspace.id),
      onScreen ? Promise.resolve(activeWorkspace) : loadBomWorkspaceForWrite(after.workspace),
    ]);
    assertBomWriteCurrent(writeScope);
    const result = recarryBomTracking(previousRecords, target.payload.records);
    let saved = 0;
    let failed = 0;
    let firstError: unknown = null;
    if (result.filled.length > 0) {
      if (onScreen) {
        try {
          ({ failed } = await saveRecordsToActiveBom(result.filled));
        } catch (error) {
          if (!isBomWriteCurrent(writeScope)) throw error;
          failed = result.filled.length;
          firstError = error;
        }
      } else {
        let saving: BomWorkspace = { ...target, payload: { ...target.payload, records: result.records, recordCount: result.records.length } };
        const previousById = new Map(target.payload.records.map((record) => [record.id, record] as const));
        for (const record of result.filled) {
          try {
            const recordMeta = await saveBomWorkspaceRecord(saving, record, () => assertBomWriteCurrent(writeScope));
            void logMaterialRecordChange({
              action: "update",
              actor: user,
              imageCount: countTrackingImages(record),
              previousImageCount: countTrackingImages(previousById.get(record.id)),
              newUpdatedAt: recordMeta.updatedAt,
              previousUpdatedAt: saving.recordMeta?.[record.id]?.updatedAt,
              recordId: record.id,
              workspaceId: saving.id,
            });
            saving = { ...saving, recordMeta: { ...saving.recordMeta, [record.id]: recordMeta } };
          } catch (error) {
            if (!isBomWriteCurrent(writeScope)) throw error;
            failed += 1;
            firstError ??= error;
          }
        }
      }
      saved = result.filled.length - failed;
    }
    assertBomWriteCurrent(writeScope);
    if (saved > 0 || result.filled.length === 0) {
      void logMaterialWorkspaceAction({
        action: "version.recarry",
        actor: user,
        metadata: { seriesId: series.id, seriesName: series.name, fromWorkspaceId: before.workspace.id, filled: saved, failed, remaining: result.remaining },
        workspaceId: after.workspace.id,
      });
    }
    const carry = after.version.carry;
    // The counts on the version row are only rewritten once everything is in; a partial run is counted next time.
    if (carry && failed === 0 && (saved > 0 || carry.orphaned !== result.remaining)) {
      await saveBomWorkspaceVersion(after.workspace.id, {
        ...after.version, seriesId: series.id, seriesName: series.name,
        // Versions from before 2026-11-17 show 「對上 N」 (matched lines); that number stays as it was.
        carry: { ...carry, ...(carry.tracked === undefined ? {} : { tracked: carry.tracked + saved }), orphaned: result.remaining },
      }, () => assertBomWriteCurrent(writeScope));
    }
    await reloadBomWorkspaces(activeBomId).catch(() => undefined);
    if (failed > 0) {
      const busy = firstError instanceof BomRecordConflictError || failed < result.filled.length;
      throw new Error(saved > 0
        ? `已帶入 ${saved} 筆，${failed} 筆${busy ? "有人同時在改" : "寫入失敗"}，沒有寫入。請重新打開比對再帶入一次。`
        : busy ? "有人同時在改這個版本，資料沒有變更。請重新打開比對再帶入一次。" : "帶入失敗，資料沒有變更，請稍後再試。");
    }
    return { filled: saved, remaining: result.remaining };
  };

  // 待處理料's 「從 V15 補回」: the same 帶入舊版資料, run on the version on screen without a detour through the comparison.
  const [fillingFromPrevious, setFillingFromPrevious] = useState(false);
  const previousVersionItem = activeVersionInfo && previousWorkspaceId ? activeVersionInfo.series.versions.find((item) => item.workspace.id === previousWorkspaceId) : undefined;
  const fillFromPreviousVersion = activeVersionInfo && previousVersionItem && activeVersionInfo.version.isCurrent && canEditModuleAccess
    ? async () => {
      if (fillingFromPrevious) return;
      setFillingFromPrevious(true);
      try {
        const { filled, remaining } = await recarryBomVersion({ series: activeVersionInfo.series, before: previousVersionItem, after: activeVersionInfo.version });
        toast({
          variant: "success",
          title: filled > 0 ? `已從 ${previousVersionItem.displayNumber} 補回 ${filled.toLocaleString()} 筆` : "沒有需要補回的資料",
          description: filled > 0
            ? `${activeVersionInfo.version.displayNumber} 空白的料號、Schematic_Part、Footprint 等欄位與沒帶過來的申請，已補成 ${previousVersionItem.displayNumber} 同一顆料的內容；${activeVersionInfo.version.displayNumber} 自己填的都沒有被蓋掉。${remaining > 0 ? `另有 ${remaining.toLocaleString()} 筆在這一版找不到同一顆料，列在最下面的「${previousVersionItem.displayNumber} 的料」。` : ""}`
            : `${activeVersionInfo.version.displayNumber} 的同一顆料都已經有自己的資料。`,
        });
      } catch (error) {
        toast({ variant: "destructive", title: "補回失敗", description: error instanceof Error ? error.message : "資料沒有變更，請稍後再試。" });
      } finally {
        setFillingFromPrevious(false);
      }
    }
    : undefined;

  // 專案總料表: a hand-picked category for one part, written to its rows on every board (each board's current version,
  // on screen or not). Rows someone changed in the meantime are not overwritten (record revisions, as 帶入舊版資料).
  const setProjectPartCategory: SetProjectPartCategory = async (targets, category, onProgress) => {
    const writeScope = captureBomWrite();
    if (!canEditModuleAccess) throw new Error("沒有編輯權限，無法改分類。");
    if (!isCollaborativeReady) throw new Error("共用資料尚未連線，請稍後再改。");
    // Only into versions that are current now: a list built before someone uploaded or switched versions points at a
    // version that is history (read-only), and its row ids are other parts in the new one.
    const currentIds = new Set(seriesList.map((series) => series.current.workspace.id));
    const outdated = targets.filter(({ workspace }) => !currentIds.has(workspace.id));
    if (outdated.length > 0) {
      const names = outdated.map(({ workspace }) => seriesList.find((series) => series.versions.some((version) => version.workspace.id === workspace.id))?.name ?? workspace.name).join("、");
      throw new Error(`${names} 已經換了目前版本，分類沒有寫入；表格會重新載入，載入好再改一次。`);
    }
    // First read every board (rows not on screen come with their revisions) and the version records from the server
    // (another browser may have switched versions a moment ago), then write: nothing is written if a read fails.
    let prepared: Array<{ onScreen: boolean; target: BomWorkspace | null; updates: MaterialWorkbookRecord[]; moved: number }>;
    try {
      const [versions, ...boards] = await Promise.all([
        loadBomWorkspaceVersions(),
        ...targets.map(async ({ workspace, rows }) => {
          const onScreen = workspace.id === activeWorkspace.id && isFullDatasetLoaded;
          const target = onScreen ? null : await loadBomWorkspaceForWrite(workspace);
          // A row whose position, maker or MPN is no longer what was shown is someone else's part now: left alone.
          return { onScreen, target, ...planProjectPartCategory(onScreen ? basePayload.records : target!.payload.records, rows, category) };
        }),
      ]);
      const historical = targets.filter(({ workspace }) => versions.get(workspace.id)?.isCurrent === false);
      if (historical.length > 0) {
        throw new Error(`${historical.map(({ workspace }) => workspace.name).join("、")} 剛被換成歷史版本（別人切換了目前版本），分類沒有寫入；表格會重新載入，載入好再改一次。`);
      }
      prepared = boards;
    } catch (error) {
      if (!isBomWriteCurrent(writeScope)) throw error;
      await reloadBomWorkspaces(activeBomId).catch(() => undefined);
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(message.includes("分類沒有寫入") ? message : `讀取 BOM 失敗，分類沒有寫入（${message}），請稍後再試。`);
    }
    assertBomWriteCurrent(writeScope);
    const total = prepared.reduce((sum, item) => sum + item.updates.length, 0);
    const moved = prepared.reduce((sum, item) => sum + item.moved, 0);
    let saved = 0;
    let failed = 0;
    let boards = 0;
    let firstError: unknown = null;
    onProgress?.(0, total);
    for (const { onScreen, target, updates } of prepared) {
      if (updates.length === 0) continue;
      const savedBefore = saved;
      if (onScreen) {
        try {
          const result = await saveRecordsToActiveBom(updates);
          saved += result.saved;
          failed += result.failed;
        } catch (error) {
          if (!isBomWriteCurrent(writeScope)) throw error;
          failed += updates.length;
          firstError ??= error;
        }
        onProgress?.(saved + failed, total);
      } else if (target) {
        const byId = new Map(updates.map((record) => [record.id, record] as const));
        const records = target.payload.records.map((record) => byId.get(record.id) ?? record);
        let saving: BomWorkspace = { ...target, payload: { ...target.payload, records, recordCount: records.length }, updatedAt: new Date().toISOString() };
        const previousById = new Map(target.payload.records.map((record) => [record.id, record] as const));
        for (const record of updates) {
          try {
            const recordMeta = await saveBomWorkspaceRecord(saving, record, () => assertBomWriteCurrent(writeScope));
            void logMaterialRecordChange({
              action: "update",
              actor: user,
              imageCount: countTrackingImages(record),
              previousImageCount: countTrackingImages(previousById.get(record.id)),
              newUpdatedAt: recordMeta.updatedAt,
              previousUpdatedAt: saving.recordMeta?.[record.id]?.updatedAt,
              recordId: record.id,
              workspaceId: saving.id,
            });
            saving = { ...saving, recordMeta: { ...saving.recordMeta, [record.id]: recordMeta } };
            saved += 1;
          } catch (error) {
            if (!isBomWriteCurrent(writeScope)) throw error;
            failed += 1;
            firstError ??= error;
          }
          onProgress?.(saved + failed, total);
        }
      }
      if (saved > savedBefore) boards += 1;
    }
    await reloadBomWorkspaces(activeBomId).catch(() => undefined);
    if (failed > 0 || moved > 0) {
      const busy = firstError instanceof BomRecordConflictError;
      const parts = [
        saved > 0 && `已存 ${saved} 列`,
        failed > 0 && `${failed} 列${busy ? "有人同時在改" : "寫入失敗"}，沒有寫入`,
        moved > 0 && `${moved} 列在這段時間換成別的料（可能上傳了新版），沒有寫入`,
      ].filter(Boolean);
      throw new Error(`${parts.join("；")}。表格已重新載入，請再改一次。`);
    }
    return { saved, boards };
  };

  const assignBomSeriesProject = async (series: BomSeries, projectId: string | null) => {
    for (const item of series.versions) await assignBomProject(item.workspace.id, projectId);
  };

  const renameBomSeries = async (series: BomSeries, name: string) => {
    const writeScope = captureBomWrite();
    if (!isCollaborativeReady) throw new Error("共用資料尚未連線，請稍後再改名。");
    const trimmed = name.trim().slice(0, BOM_SERIES_NAME_LIMIT);
    if (!trimmed) throw new Error("系列名稱不能空白。");
    for (const item of series.versions) {
      await saveBomWorkspaceVersion(item.workspace.id, { ...item.version, seriesId: series.id, seriesName: trimmed }, () => assertBomWriteCurrent(writeScope));
    }
    assertBomWriteCurrent(writeScope);
    setBomWorkspaces((current) => current.map((workspace) => {
      const item = series.versions.find((candidate) => candidate.workspace.id === workspace.id);
      return item ? { ...workspace, version: { ...item.version, seriesId: series.id, seriesName: trimmed } } : workspace;
    }));
  };

  const updateBomVersionMeta = async (version: BomSeriesVersion, series: BomSeries, patch: { label: string; note: string }) => {
    const writeScope = captureBomWrite();
    if (!isCollaborativeReady) throw new Error("共用資料尚未連線，請稍後再試。");
    const next: BomWorkspaceVersion = { ...version.version, seriesId: series.id, seriesName: series.name, label: patch.label.slice(0, BOM_VERSION_LABEL_LIMIT), note: patch.note.slice(0, BOM_VERSION_NOTE_LIMIT) };
    await saveBomWorkspaceVersion(version.workspace.id, next, () => assertBomWriteCurrent(writeScope));
    assertBomWriteCurrent(writeScope);
    setBomWorkspaces((current) => current.map((workspace) => (workspace.id === version.workspace.id ? { ...workspace, version: next } : workspace)));
  };

  const setBomSeriesArchived = async (series: BomSeries, archived: boolean) => {
    for (const item of series.versions) await setBomArchived(item.workspace.id, archived);
  };

  const requestDeleteBomVersion = (version: BomSeriesVersion, series: BomSeries) => {
    if (version.isCurrent && series.versions.length > 1) {
      toast({ variant: "destructive", title: "目前版本不能直接刪除", description: "請先把另一個版本設為目前版本，再刪除這一版。" });
      return;
    }
    setPendingDelete({
      title: `永久刪除 ${series.name} ${version.displayNumber}？`,
      description: series.versions.length > 1
        ? `這個版本的 ${version.workspace.payload.recordCount.toLocaleString()} 筆料件與追蹤資料會一併移除，這個動作無法復原。系列的其他版本不受影響，整塊板共用的頁數進度也會保留。`
        : `這個版本的 ${version.workspace.payload.recordCount.toLocaleString()} 筆料件、頁數與追蹤資料會一併移除，這個動作無法復原。這是系列的最後一個版本，整個系列會一起消失。`,
      workspaceIds: [version.workspace.id],
    });
  };

  const requestDeleteBomSeries = (series: BomSeries) => {
    const total = series.versions.reduce((sum, item) => sum + item.workspace.payload.recordCount, 0);
    setPendingDelete({
      title: `永久刪除系列「${series.name}」？`,
      description: `${series.versions.length} 個版本、共 ${total.toLocaleString()} 筆料件、頁數與追蹤資料會一併移除，這個動作無法復原。`,
      workspaceIds: series.versions.map((item) => item.workspace.id),
    });
  };

  const openBomSourceFile = async (version: BomSeriesVersion) => {
    if (!version.version.source) return;
    try {
      const url = await createBomSourceUrl(version.version.source);
      window.open(url, "_blank", "noopener");
    } catch (error) {
      toast({ variant: "destructive", title: "無法下載原始 Excel", description: error instanceof Error ? error.message : "請稍後再試。" });
    }
  };

  const openCreate = (group?: MaterialGroup) => {
    if (!canEdit) return;
    const locations = (group as MaterialMainGroup | undefined)?.locations;
    if (locations && locations.length > 1) {
      setExpandedKey(group!.key);
      toast({ title: "請先選擇使用位置", description: "展開各位置後，點選該位置的新增替代料。" });
      return;
    }
    group = locations?.[0] ?? group;
    if (!isCollaborativeReady) {
      showCollaborativeUnavailableToast();
      return;
    }
    if (!isFullDatasetLoaded) {
      showDatasetSyncingToast();
      return;
    }
    setEditorRecord(createRecordTemplate(group));
    setEditorContext({ workspaceId: activeWorkspace.id, accountId: user?.userId });
    setEditorInitialTab("details");
    setEditorSession((current) => current + 1);
    setEditorMode("create");
    setEditorOpen(true);
  };

  const openRecord = (record: MaterialRecord, mode: EditorMode, initialTab: MaterialEditorTab = "details") => {
    if (mode !== "view" && !canEdit) return;
    if (mode !== "view" && !isCollaborativeReady) {
      showCollaborativeUnavailableToast();
      return;
    }
    if (mode !== "view" && !isFullDatasetLoaded) {
      showDatasetSyncingToast();
      return;
    }
    setEditorRecord(toWorkbookRecord(record));
    setEditorContext({ workspaceId: activeWorkspace.id, accountId: user?.userId, recordMeta: activeWorkspace.recordMeta?.[record.id] });
    setEditorInitialTab(initialTab);
    setEditorSession((current) => current + 1);
    setEditorMode(mode);
    setEditorOpen(true);
  };

  // Its tracking history, read-only: the row belongs to the earlier version it was made on.
  const openRetainedRecord = (record: MaterialRecord) => {
    setEditorRecord(toWorkbookRecord(record));
    setEditorContext({ workspaceId: activeWorkspace.id, accountId: user?.userId, recordMeta: undefined });
    setEditorInitialTab("tracking");
    setEditorSession((current) => current + 1);
    setEditorMode("view");
    setEditorOpen(true);
  };

  const openSpecDocument = async (record: Pick<MaterialWorkbookRecord, "specDocument">, download = false) => {
    if (!record.specDocument) return;
    try {
      const url = await createMaterialSpecUrl(record.specDocument.path, download ? record.specDocument.name : undefined);
      if (download) {
        const link = document.createElement("a");
        link.href = url;
        link.download = record.specDocument.name;
        link.click();
      } else window.open(url, "_blank", "noopener");
    } catch (error) {
      toast({ title: "無法開啟 SPEC", description: error instanceof Error ? error.message : "請稍後再試。", variant: "destructive" });
    }
  };

  const openTrackingDialog = (record: MaterialRecord) => {
    openRecord(record, canEdit && isCollaborativeReady && isFullDatasetLoaded ? "edit" : "view", "tracking");
  };

  const openBomPageTrackerDialog = (workspaceId = activeBomId) => {
    if (!canOpenBomPageTracker) {
      showCollaborativeUnavailableToast();
      return;
    }

    setPageTrackerWorkspaceId(workspaceId);
    setPageTrackerDialogOpen(true);
  };

  const saveRecordToActiveBom = (record: MaterialWorkbookRecord, expectedRecordMeta?: BomRecordSyncMeta) => {
    let writeScope;
    try {writeScope = captureBomWrite();} catch (error) {return Promise.reject(error);}
    if (!isCollaborativeReady) {
      return Promise.reject(new Error("Collaborative BOM storage unavailable"));
    }
    if (!isFullDatasetLoaded) {
      showDatasetSyncingToast();
      return Promise.reject(new Error("Full BOM dataset is still loading"));
    }

    const exists = basePayload.records.some((item) => item.id === record.id);
    const previousRecord = basePayload.records.find((item) => item.id === record.id);
    const previousUpdatedAt = activeWorkspace.recordMeta?.[record.id]?.updatedAt;
    const previousImageCount = (previousRecord?.trackingHistory ?? [])
      .reduce((count, entry) => count + (entry.images?.length ?? 0), 0);
    const records = exists
      ? basePayload.records.map((item) => item.id === record.id ? record : item)
      : [...basePayload.records, record];
    const nextWorkspace: BomWorkspace = {
      ...activeWorkspace,
      ...(expectedRecordMeta ? { recordMeta: { ...activeWorkspace.recordMeta, [record.id]: expectedRecordMeta } } : {}),
      payload: { ...basePayload, records, recordCount: records.length },
      updatedAt: new Date().toISOString(),
    };
    replaceBomWorkspace(nextWorkspace);

    return saveBomWorkspaceRecord(nextWorkspace, record, () => assertBomWriteCurrent(writeScope))
      .then((recordMeta) => {
        assertBomWriteCurrent(writeScope);
        setBomWorkspaces((current) => current.map((workspace) => workspace.id === nextWorkspace.id
          ? {
              ...workspace,
              recordMeta: {
                ...workspace.recordMeta,
                [record.id]: recordMeta,
              },
            }
          : workspace));
        void logMaterialRecordChange({
          action: exists ? "update" : "create",
          actor: user,
          imageCount: (record.trackingHistory ?? []).reduce((count, entry) => count + (entry.images?.length ?? 0), 0),
          previousImageCount,
          newUpdatedAt: recordMeta.updatedAt,
          previousUpdatedAt,
          recordId: record.id,
          workspaceId: nextWorkspace.id,
        });
        return recordMeta;
      })
      .catch(async (error) => {
        if (!isBomWriteCurrent(writeScope)) throw error;
        await reloadBomWorkspaces(activeBomId).catch(() => undefined);
        throw error;
      });
  };

  const countTrackingImages = (record?: MaterialWorkbookRecord) =>
    (record?.trackingHistory ?? []).reduce((count, entry) => count + (entry.images?.length ?? 0), 0);

  // Writes several rows in one local replace, then one remote write per row, threading each row's
  // new version into the next write. The first row decides success; the rest are best effort.
  const saveRecordsToActiveBom = async (list: MaterialWorkbookRecord[]): Promise<{ saved: number; failed: number }> => {
    if (list.length === 0) return { saved: 0, failed: 0 };
    const writeScope = captureBomWrite();
    if (!isCollaborativeReady) throw new Error("Collaborative BOM storage unavailable");
    if (!isFullDatasetLoaded) {
      showDatasetSyncingToast();
      throw new Error("Full BOM dataset is still loading");
    }
    const byId = new Map(list.map((item) => [item.id, item] as const));
    const previousById = new Map(basePayload.records.map((item) => [item.id, item] as const));
    const records = [
      ...basePayload.records.map((item) => byId.get(item.id) ?? item),
      ...list.filter((item) => !previousById.has(item.id)),
    ];
    const nextWorkspace: BomWorkspace = {
      ...activeWorkspace,
      payload: { ...basePayload, records, recordCount: records.length },
      updatedAt: new Date().toISOString(),
    };
    replaceBomWorkspace(nextWorkspace);
    const metas: Record<string, BomRecordSyncMeta> = {};
    let failed = 0;
    let savingWorkspace = nextWorkspace;
    for (const [index, item] of list.entries()) {
      try {
        const recordMeta = await saveBomWorkspaceRecord(savingWorkspace, item, () => assertBomWriteCurrent(writeScope));
        assertBomWriteCurrent(writeScope);
        metas[item.id] = recordMeta;
        savingWorkspace = { ...savingWorkspace, recordMeta: { ...savingWorkspace.recordMeta, [item.id]: recordMeta } };
        const previous = previousById.get(item.id);
        void logMaterialRecordChange({
          action: previous ? "update" : "create",
          actor: user,
          imageCount: countTrackingImages(item),
          previousImageCount: countTrackingImages(previous),
          newUpdatedAt: recordMeta.updatedAt,
          previousUpdatedAt: activeWorkspace.recordMeta?.[item.id]?.updatedAt,
          recordId: item.id,
          workspaceId: savingWorkspace.id,
        });
      } catch (error) {
        if (!isBomWriteCurrent(writeScope)) throw error;
        if (index === 0) {
          await reloadBomWorkspaces(activeBomId).catch(() => undefined);
          throw error;
        }
        failed += 1;
      }
    }
    setBomWorkspaces((current) => current.map((workspace) => workspace.id === nextWorkspace.id
      ? { ...workspace, recordMeta: { ...workspace.recordMeta, ...metas } }
      : workspace));
    if (failed > 0) await reloadBomWorkspaces(activeBomId).catch(() => undefined);
    return { saved: list.length - failed, failed };
  };

  // A hand-picked 待處理料 category is written to every row of the part, so it stays put when
  // another row becomes the main row; choosing 依位號自動 removes it from all of them.
  const setPendingCategory = (group: MaterialGroup, category: PendingMaterialCategory | null) => {
    if (!canEdit) return;
    let writeScope;
    try {writeScope = captureBomWrite();} catch {return;}
    if (!isCollaborativeReady) {
      showCollaborativeUnavailableToast();
      return;
    }
    if (!isFullDatasetLoaded) {
      showDatasetSyncingToast();
      return;
    }
    const updates = group.records
      .filter((record) => (record.pendingCategory ?? null) !== category)
      .map((record) => {
        const next = toWorkbookRecord(record);
        if (category) next.pendingCategory = category;
        else delete next.pendingCategory;
        return next;
      });
    if (updates.length === 0) return;
    const label = category ? PENDING_MATERIAL_CATEGORIES.find((item) => item.key === category)?.label ?? category : "依位號自動";
    void saveRecordsToActiveBom(updates).then(() => {
      if (!isBomWriteCurrent(writeScope)) return;
      toast({ title: "分類已更新", description: `${group.displayRef} → ${label}` });
    }).catch(() => {
      if (!isBomWriteCurrent(writeScope)) return;
      toast({ title: "分類更新失敗", description: "這筆分類還沒同步到共用資料，已重新載入最新版本。", variant: "destructive" });
    });
  };

  const setPendingOwner = async (record: MaterialRecord, owner: MaterialRequestOwner | null) => {
    if (!canEdit || !isCollaborativeReady || !isFullDatasetLoaded) throw new Error("尚未同步，請稍後重試。");
    const writeScope = captureBomWrite();
    await saveRecordToActiveBom({ ...toWorkbookRecord(record), requestOwnerId: owner?.id ?? "", requestOwnerName: owner?.name ?? "" }, activeWorkspace.recordMeta?.[record.id]);
    if (!isBomWriteCurrent(writeScope)) return;
    toast({ title: "負責人已儲存", description: `${record.refDes || record.name} → ${owner?.name ?? "未指定"}` });
  };

  const saveMaterialNote: SaveMaterialNote = async (record, note, expectedNote) => {
    if (!canViewModuleAccess || isHistoricalVersion || !isCollaborativeReady || !isFullDatasetLoaded) {
      throw new Error("尚未同步，請稍後重試。");
    }
    const writeScope = captureNoteWrite();
    const workspaceId = activeWorkspace.id;
    const applySnapshot = (snapshot: BomNoteSnapshot) => {
      assertNoteWriteCurrent(writeScope);
      startTransition(() => {
        setBomWorkspaces(current => {
          if (!isNoteWriteCurrent(writeScope)) return current;
          return current.map(workspace => {
            if (workspace.id !== workspaceId) return workspace;
            const updated = applyBomNoteSnapshot(workspace, snapshot);
            if (updated === workspace || Date.parse(workspace.updatedAt) > Date.parse(snapshot.recordMeta.updatedAt)) return updated;
            return { ...updated, updatedAt: snapshot.recordMeta.updatedAt };
          });
        });
      });
    };
    try {
      const saved = await saveBomWorkspaceNote(
        workspaceId, record.id, note.slice(0, MATERIAL_NOTE_MAX_LENGTH), expectedNote,
        () => assertNoteWriteCurrent(writeScope),
      );
      applySnapshot(saved);
    } catch (error) {
      assertNoteWriteCurrent(writeScope);
      if (error instanceof BomRecordConflictError) {
        const latest = await loadBomWorkspaceNoteRecord(workspaceId, record.id).catch(() => null);
        if (latest) applySnapshot(latest);
      }
      throw error;
    }
  };

  const handleSaveRecord = async (record: MaterialWorkbookRecord, addToPending: boolean) => {
    if (editorRetained || record.id.startsWith("retained:")) return;
    if (!isValidBomUsage(record.qty)) {
      toast({ title: "Qty 是單一產品用量，不能為負數", variant: "destructive" });
      throw new Error("Qty 是單一產品用量，不能為負數");
    }
    if (addToPending && (editorMode !== "edit" || record.id !== editorRecord.id || !basePayload.records.some(item => item.id === record.id))) {
      throw new Error("這筆料件已不在目前的 BOM，請重新開啟後再試。");
    }
    try {
      if (editorContext?.workspaceId !== activeWorkspace.id || editorContext.accountId !== user?.userId) throw new WorkspaceMutationScopeChangedError();
      const writeScope = captureBomWrite();
      await saveRecordToActiveBom({
        ...record,
        ...(record.requestOwnerId === undefined && record.requestOwnerName === undefined ? { requestOwnerId: user?.userId, requestOwnerName: user?.displayName || user?.username } : {}),
        requestUrl: normalizeRequestUrl(record.requestUrl ?? ""),
      }, editorContext.recordMeta);
      if (!isBomWriteCurrent(writeScope) || activeBomIdRef.current !== editorContext.workspaceId) return;
      setEditorOpen(false);
      if (addToPending) {
        setReturnToPending(false);
        setPendingRestoreView(false);
        setAddedPendingRecordId(record.id);
        setPendingDialogOpen(true);
      }
      toast({
        title: addToPending ? "已加入待處理料的其他分類" : editorMode === "create" ? "料件已新增" : "料件已更新",
        description: `${record.manufacturer || "未指定廠商"} ${record.manufacturerPartNumber || record.name}`,
        variant: "success",
      });
    } catch (error) {
      if (error instanceof WorkspaceMutationScopeChangedError) throw error;
      toast({
        title: error instanceof BomRecordConflictError ? "偵測到版本衝突" : "同步更新失敗",
        description: error instanceof BomRecordConflictError
          ? "此筆資料已由其他使用者更新，系統沒有覆蓋對方內容；你的表單仍保留，請比對最新資料後再送出。"
          : "這筆料件還沒寫進共用資料，請稍後再試一次。",
        variant: "destructive",
      });
      throw error;
    }
  };

  const saveBomPageTracker = async (workspaceId: string, pageTracker: BomPageTracker) => {
    const writeScope = captureBomWrite();
    const workspace = bomWorkspaces.find((item) => item.id === workspaceId);
    if (!workspace) {
      throw new Error(`Workspace ${workspaceId} not found.`);
    }
    const pageTrackerSummary = getBomPageTrackerSummary(pageTracker);
    // The board's page progress: every version of the board gets the same document.
    const boardIds = boardWorkspaceIds(workspaceId);
    const boardWorkspaces = boardIds.flatMap((id) => {
      const item = bomWorkspaces.find((candidate) => candidate.id === id);
      return item ? [item] : [];
    });
    setBomWorkspaces((current) => current.map((item) => (boardIds.includes(item.id) ? { ...item, pageTracker } : item)));

    let savedVersions = 0;
    try {
      for (const item of boardWorkspaces) {
        await saveBomWorkspacePageTracker(item.id, pageTracker, () => assertBomWriteCurrent(writeScope));
        if (!isBomWriteCurrent(writeScope)) return;
        savedVersions += 1;
      }
      void logMaterialWorkspaceAction({
        action: "page_tracker.update",
        actor: user,
        metadata: {
          completedPages: pageTrackerSummary.completedPages,
          currentPage: pageTrackerSummary.currentPage,
          totalPages: pageTrackerSummary.totalPages,
          boardWorkspaceIds: boardWorkspaces.map((item) => item.id),
        },
        workspaceId,
      });
      toast({
        title: "頁數進度已儲存",
        description: `${workspace.name}${boardWorkspaces.length > 1 ? `（${boardWorkspaces.length} 個版本共用）` : ""} · ${pageTrackerSummary.currentPage > 0 ? `目前第 ${pageTrackerSummary.currentPage} / ${pageTrackerSummary.totalPages} 頁 · ` : ""}已完成 ${pageTrackerSummary.completedPages} 頁`,
      });
    } catch (error) {
      if (!isBomWriteCurrent(writeScope)) throw error;
      await reloadBomWorkspaces(activeBomId).catch(() => undefined);
      toast({
        title: "頁數進度儲存失敗",
        // Some versions may already hold the new document; saving again writes it to all of them.
        description: savedVersions > 0
          ? `只存進 ${savedVersions} / ${boardWorkspaces.length} 個版本，畫面可能還看到舊的頁面狀態。你的修改還留在視窗裡，請再按一次儲存。`
          : "這次沒有存成功。你的修改還留在視窗裡，可以再按一次儲存。",
        variant: "destructive",
      });
      throw error;
    }
  };

  const switchActiveBom = (value: string, options: { followsCurrent?: boolean } = {}) => {
    // A board's current version follows a switch made elsewhere; an older version opened on purpose stays on screen.
    const picked = findBomSeriesByWorkspace(seriesList, value);
    followsCurrentRef.current = options.followsCurrent ?? (!picked || picked.version.isCurrent);
    saveActiveBomFollowsCurrent(followsCurrentRef.current);
    setActiveBomId(value);
    setRemoteSyncFailed(false);
    setQuery("");
    setSearchDraft("");
    setSearchColumn("all");
    setColumnFilters(EMPTY_COLUMN_FILTERS);
    setAvailability("all");
    setShowMarkedOnly(false);
    setExpandedKey(null);
    setPage(1);
  };
  switchActiveBomRef.current = switchActiveBom;

  const setBomArchived = async (workspaceId: string, archived: boolean) => {
    let writeScope;
    try {writeScope = captureBomWrite();} catch {return;}
    const workspace = bomWorkspaces.find((item) => item.id === workspaceId);
    if (!workspace || Boolean(workspace.archive) === archived) return;
    const nextArchive: BomWorkspaceArchive | null = archived
      ? { archivedAt: new Date().toISOString(), archivedBy: user?.displayName || user?.username || "" }
      : null;

    setBomWorkspaces((current) => current.map((item) => (item.id === workspaceId ? { ...item, archive: nextArchive ?? undefined } : item)));
    if (archived && workspaceId === activeBomId) {
      const fallback = orderedBomWorkspaces.find((item) => item.id !== workspaceId && !item.archive);
      if (fallback) switchActiveBom(fallback.id);
    }

    try {
      await saveBomWorkspaceArchive(workspaceId, nextArchive, () => assertBomWriteCurrent(writeScope));
      if (!isBomWriteCurrent(writeScope)) return;
      toast({
        title: archived ? "BOM 已封存" : "BOM 已解除封存",
        description: archived ? `「${workspace.name}」移到封存區，不再出現在切換器與專案分組；資料都還在，隨時可解除。` : `「${workspace.name}」已回到清單。`,
      });
    } catch {
      if (!isBomWriteCurrent(writeScope)) return;
      setBomWorkspaces((current) => current.map((item) => (item.id === workspaceId ? { ...item, archive: workspace.archive } : item)));
      toast({ variant: "destructive", title: archived ? "封存失敗" : "解除封存失敗", description: "尚未寫入資料庫，請稍後再試。" });
    }
  };

  const assignBomProject = async (workspaceId: string, projectId: string | null) => {
    const writeScope = captureBomWrite();
    if (!isCollaborativeReady) throw new Error('共用資料尚未連線，請稍後再指定專案。');
    if (bomProjectAssignmentRef.current && isBomWriteCurrent(bomProjectAssignmentRef.current)) throw new Error('專案正在儲存，請稍候。');
    const workspace = bomWorkspaces.find((item) => item.id === workspaceId);
    if (!workspace) throw new Error('找不到這份 BOM，請重新載入。');
    const project = projectId ? allProjects.find((item) => item.id === projectId) : null;
    if (projectId && !project) throw new Error('找不到選取的專案，請重新選擇。');
    const nextProject = toBomWorkspaceProject(project) ?? null;
    if ((workspace.project?.projectId ?? null) === (nextProject?.projectId ?? null)) return;
    bomProjectAssignmentRef.current = writeScope;
    setAssigningBomProjectId(workspaceId);
    try {
      await saveBomWorkspaceProject(workspaceId, nextProject, () => assertBomWriteCurrent(writeScope));
      assertBomWriteCurrent(writeScope);
      setBomWorkspaces((current) => current.map((item) => (
        item.id === workspaceId ? { ...item, project: nextProject ?? undefined } : item
      )));
      toast({
        title: nextProject ? "BOM 已歸入專案" : "BOM 已移出專案",
        description: nextProject
          ? `「${workspace.name}」現在屬於專案「${nextProject.projectName}」，其他人也會看到相同分組。`
          : `「${workspace.name}」已改為未指定專案。`,
      });
    } catch (error) {
      if (isBomWriteCurrent(writeScope)) toast({
        variant: "destructive",
        title: "專案歸屬儲存失敗",
        description: "分組尚未寫入資料庫，請稍後再試。",
      });
      throw error;
    } finally {
      if (bomProjectAssignmentRef.current === writeScope) bomProjectAssignmentRef.current = null;
      if (isBomWriteCurrent(writeScope)) setAssigningBomProjectId(null);
    }
  };

  const applyAvailabilityFilter = (nextAvailability: AvailabilityFilter) => {
    setQuery("");
    setSearchDraft("");
    setSearchColumn("all");
    setColumnFilters(EMPTY_COLUMN_FILTERS);
    setAvailability((current) => current === nextAvailability ? "all" : nextAvailability);
    setExpandedKey(null);
    setPage(1);
  };

  // 頁數進度 belongs to the board. While its versions' copies still differ (nobody has saved since they were combined), a
  // deleted version would take the pages only its copy finished with it, and the number would change by itself again.
  // The board's combined page progress, as stored now, is first written to the versions that stay.
  const keepBoardPageProgressBeforeDelete = async (targetIds: string[], assertWrite: () => void) => {
    const stored = await loadPageTrackerMap();
    assertWrite();
    for (const series of seriesList) {
      const ids = series.versions.map((item) => item.workspace.id);
      const kept = ids.filter((id) => !targetIds.includes(id));
      if (kept.length === 0 || kept.length === ids.length) continue;
      const board = combineBomPageTrackers(ids.map((id) => stored.get(id)));
      if (!board) continue;
      for (const id of kept) {
        if (sameBomPageTracker(stored.get(id), board)) continue;
        await saveBomWorkspacePageTracker(id, board, assertWrite);
      }
    }
  };

  const deleteBomWorkspaceById = async (target: string | string[]) => {
    let writeScope;
    try {writeScope = captureBomWrite();} catch {return;}
    if (!isCollaborativeReady) {
      showCollaborativeUnavailableToast();
      return;
    }
    const targetIds = Array.isArray(target) ? target : [target];
    const targetWorkspaces = bomWorkspaces.filter((workspace) => targetIds.includes(workspace.id));
    if (targetWorkspaces.length === 0) return;

    const remaining = bomWorkspaces.filter((workspace) => !targetIds.includes(workspace.id));
    const fallbackWorkspace = createDefaultBomWorkspace();
    const nextWorkspaces = remaining.length > 0 ? remaining : [fallbackWorkspace];
    if (!isBomWriteCurrent(writeScope)) return;
    // Deleting the version on screen lands on the same board's current version, not on whichever BOM happens to be first.
    const deletedSeriesId = findBomSeriesByWorkspace(seriesList, activeBomId)?.series.id;
    const sameSeries = deletedSeriesId ? buildBomSeriesList(remaining).find((series) => series.id === deletedSeriesId) : undefined;
    const landingId = sameSeries?.current.workspace.id ?? nextWorkspaces[0].id;

    setBomWorkspaces(nextWorkspaces);
    if (targetIds.includes(activeBomId)) {
      switchActiveBom(landingId);
    }

    try {
      await keepBoardPageProgressBeforeDelete(targetIds, () => assertBomWriteCurrent(writeScope));
      if (!isBomWriteCurrent(writeScope)) return;
      for (const targetWorkspace of targetWorkspaces) {
        await removeBomWorkspace(targetWorkspace.id, () => assertBomWriteCurrent(writeScope));
        if (!isBomWriteCurrent(writeScope)) return;
        void logMaterialWorkspaceAction({
          action: "delete",
          actor: user,
          metadata: {
            deletedWorkspaceId: targetWorkspace.id,
            name: targetWorkspace.name,
            recordCount: targetWorkspace.payload.recordCount,
            seriesId: targetWorkspace.version?.seriesId ?? null,
            versionNumber: targetWorkspace.version?.versionNumber ?? null,
          },
        });
      }
      await reloadBomWorkspaces(targetIds.includes(activeBomId) ? landingId : activeBomId);
      if (!isBomWriteCurrent(writeScope)) return;
      toast({
        title: targetWorkspaces.length > 1 ? `已刪除 ${targetWorkspaces.length} 個 BOM 版本` : "BOM 版本已刪除",
        description: remaining.length === 0 ? "目前沒有共享 BOM，可匯入新檔。本機保留資料不會自動上傳。" : `剩餘 ${remaining.length} 個 BOM 版本。`,
      });
    } catch {
      if (!isBomWriteCurrent(writeScope)) return;
      await reloadBomWorkspaces(activeBomId).catch(() => undefined);
      toast({
        title: "刪除 BOM 失敗",
        description: "請重新整理後再試一次。",
        variant: "destructive",
      });
    }
  };

  const confirmDeleteBom = async () => {
    if (!pendingDelete) return;
    const targetIds = pendingDelete.workspaceIds;
    setPendingDelete(null);
    await deleteBomWorkspaceById(targetIds);
  };

  const toExportRow = ({ group, record, groupIndex }: { group: MaterialGroup; record: MaterialRecord; groupIndex: number }): MaterialReportRow => {
    const latestTrackingEntry = getLatestTrackingEntry(record);
    const requestMeta = getTrackingRequestMeta(record);
    const images = Array.from(
      new Map(
        (record.trackingHistory ?? [])
          .flatMap((entry) => entry.images ?? [])
          .map((image) => [image.id, image]),
      ).values(),
    );

    return {
      assembly: group.assemblyName,
      footprint: record.pcbFootprint,
      images: images.map((image) => ({
        dataUrl: image.dataUrl,
        id: image.id,
        mimeType: image.mimeType,
        name: image.name,
      })),
      internalPartNumber: record.partNumber,
      item: String(getGroupItemValue(group, groupIndex + 1)),
      manufacturer: record.manufacturer,
      manufacturerPartNumber: record.manufacturerPartNumber,
      materialName: record.name,
      note: record.note ?? "",
      partName: record.partName,
      qty: String(record.qty),
      remark: record.remark ?? "",
      specDocumentName: getMaterialSpecDocuments(record).map(document => document.name).join("、"),
      refDes: record.refDes || group.primaryRecord.refDes,
      refGroup: group.displayRef,
      requestInfo: latestTrackingEntry?.requestInfo ?? "",
      requestTicket: requestMeta.ticket,
      requestUrl: requestMeta.url,
      sourcingStatus: record.sourcingStatus,
      partUsageStatus: record.partUsageStatus ?? "",
      phaseOutStatus: record.phaseOutStatus ?? "",
      specification: record.partSpec,
      symbol: record.schematicPart,
      trackingOwner: latestTrackingEntry?.createdBy ?? "",
      trackingStatus: latestTrackingEntry?.status?.trim() || record.trackingStatus?.trim() || "未追蹤",
      trackingSummary: latestTrackingEntry?.note ?? record.trackingNote ?? "",
      trackingUpdatedAt: latestTrackingEntry?.createdAt ?? "",
      tx: record.virtualAlternative ?? "",
    };
  };

  const countExportStatuses = (rows: MaterialReportRow[]) => rows.reduce<Record<string, number>>((counts, row) => {
    const status = row.trackingStatus || "未設定";
    counts[status] = (counts[status] ?? 0) + 1;
    return counts;
  }, {});

  const newExportId = () => typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `material-export-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  // The whole BOM, not the filter on screen: every position that is not a resistor or a capacitor, alternatives included, in Ref Des order.
  const createOtherPartsExport = (timestamp: string, exportedBy: string): MaterialOtherPartsExport => {
    const { mains, resistors, capacitors } = withoutResistorsAndCapacitors(displayGroups);
    const ordered = [...mains].sort((left, right) => REF_COLLATOR.compare(left.displayRef, right.displayRef));
    const rows = ordered.flatMap((main, groupIndex) => main.locations.flatMap(group =>
      getSortedAlternatives(group).map(record => toExportRow({ group, record, groupIndex }))));
    if (!rows.length) return { capacitors, resistors, snapshot: null };
    return {
      capacitors,
      resistors,
      snapshot: {
        dataAsOf: timestamp,
        exportedAt: timestamp,
        exportedBy,
        filteredGroupCount: ordered.length,
        filterSummary: [
          "整份 BOM，不受畫面上的篩選影響",
          `不含電阻 ${resistors} 組、電容 ${capacitors} 組`,
          "電阻、電容依位號判斷：R／PR 是電阻、C／PC 是電容；位號看不出時看品名開頭 RES、CAP、MLCC（CHIP RES、CHIP CAP 也算）",
          "排序：位號",
        ],
        id: newExportId(),
        originalGroupCount: displayGroups.length,
        reportName: `${activeWorkspace.name}_電阻電容以外料件清單`,
        rows,
        sheetName: dataset.meta.sheetName,
        scopeLabel: "整份 BOM，不含電阻、電容",
        sourceFile: dataset.meta.sourceFile,
        statusCounts: countExportStatuses(rows),
        workspaceName: activeWorkspace.name,
      },
    };
  };

  const createExportSnapshot = (openDialog = true) => {
    const rows = orderedRecordRows.map(toExportRow);

    if (!rows.length) {
      toast({ title: "沒有可匯出的資料", description: "請調整搜尋或篩選條件後再試。" });
      return null;
    }

    const timestamp = new Date().toISOString();
    const exportedBy = user?.displayName || user?.username || "未知使用者";
    const activeFilterLabels = activeFilterChips.map((chip) => chip.label);
    const snapshot: MaterialReportSnapshot = {
      dataAsOf: timestamp,
      exportedAt: timestamp,
      exportedBy,
      filteredGroupCount: filteredGroups.length,
      filterSummary: [
        ...(activeFilterLabels.length > 0 ? activeFilterLabels : ["全部資料"]),
        `排序：${sortLabel}`,
      ],
      id: newExportId(),
      originalGroupCount: displayGroups.length,
      reportName: `${activeWorkspace.name}_料號申請篩選報表`,
      rows,
      sheetName: dataset.meta.sheetName,
      scopeLabel: getMaterialExportScopeLabel(activeFilterLabels),
      sourceFile: dataset.meta.sourceFile,
      statusCounts: countExportStatuses(rows),
      workspaceName: activeWorkspace.name,
    };

    if (openDialog) {
      setExportSnapshot(snapshot);
      setOtherPartsExport(createOtherPartsExport(timestamp, exportedBy));
      setExportProgress({ phase: "snapshot" });
      setExportDialogOpen(true);
    }
    return snapshot;
  };

  const [exportingVisibleColumns, setExportingVisibleColumns] = useState(false);
  const exportVisibleColumns = async () => {
    if (exportingVisibleColumns || !isFullDatasetLoaded || isSearchPending || isWorkspaceLoading) return;
    const snapshot = createExportSnapshot(false);
    if (!snapshot) return;
    const columns = MATERIAL_TABLE_COLUMNS.filter(column => columnVisibility[column.key]);
    setExportingVisibleColumns(true);
    try {
      const { exportMaterialVisibleColumns } = await import("./materialRequestExport");
      const fileName = await exportMaterialVisibleColumns(snapshot, columns);
      toast({ title: "顯示欄位已匯出", description: `${columns.length} 欄 · ${snapshot.rows.length} 筆明細 · ${fileName}`, variant: "success" });
    } catch (error) {
      toast({ title: "匯出失敗", description: error instanceof Error ? error.message : "請稍後再試。", variant: "destructive" });
    } finally { setExportingVisibleColumns(false); }
  };

  const prepareExportSnapshot = async () => {
    if (isFullDatasetLoaded) {
      createExportSnapshot();
      return;
    }

    setExportSnapshotRequested(true);
    const requestId = startWorkspaceLoad();
    await reloadBomWorkspaces(activeBomId, {
      forceRefresh: true,
      loadAllRecords: true,
      requestId,
    }).catch(() => undefined).finally(() => {
      finishWorkspaceLoad(requestId);
    });
  };

  const createExportSnapshotRef = useRef(createExportSnapshot);
  createExportSnapshotRef.current = createExportSnapshot;

  useEffect(() => {
    if (!exportSnapshotRequested || !isFullDatasetLoaded || isWorkspaceLoading) return;
    setExportSnapshotRequested(false);
    createExportSnapshotRef.current();
  }, [exportSnapshotRequested, isFullDatasetLoaded, isWorkspaceLoading]);

  const runExport = async (format: "excel" | "html" | "zip") => {
    if (!exportSnapshot || activeExportFormat) return;
    setActiveExportFormat(format);
    setExportProgress({ phase: "snapshot" });

    try {
      const {
        exportMaterialReportExcel,
        exportMaterialReportHtml,
        exportMaterialReportHtmlZip,
      } = await import("./materialRequestExport");
      const fileName = format === "excel"
        ? await exportMaterialReportExcel(exportSnapshot, setExportProgress)
        : format === "html"
          ? await exportMaterialReportHtml(exportSnapshot, setExportProgress)
          : await exportMaterialReportHtmlZip(exportSnapshot, setExportProgress);
      await logMaterialReportExport({
        actor: user,
        fileName,
        format: format === "zip" ? "html_zip" : format,
        snapshot: exportSnapshot,
        workspaceId: activeWorkspace.id,
      });
      toast({
        title: "主管報表已匯出",
        description: `${fileName} · ${exportSnapshot.rows.length.toLocaleString()} 筆明細`,
        variant: "success",
      });
    } catch (error) {
      toast({
        title: "報表匯出失敗",
        description: error instanceof Error ? error.message : "產生報表時發生未預期錯誤。",
        variant: "destructive",
      });
    } finally {
      setActiveExportFormat(null);
    }
  };

  const runOtherPartsExport = async () => {
    const snapshot = otherPartsExport?.snapshot;
    if (!snapshot || activeExportFormat) return;
    setActiveExportFormat("others");
    setExportProgress({ phase: "snapshot" });

    try {
      const { exportMaterialReportExcel } = await import("./materialRequestExport");
      const fileName = await exportMaterialReportExcel(snapshot, setExportProgress);
      await logMaterialReportExport({
        actor: user,
        fileName,
        format: "excel",
        snapshot,
        workspaceId: activeWorkspace.id,
      });
      toast({
        title: "電阻電容以外的清單已匯出",
        description: `${fileName} · 主料 ${snapshot.filteredGroupCount.toLocaleString()} 組、明細 ${snapshot.rows.length.toLocaleString()} 筆`,
        variant: "success",
      });
    } catch (error) {
      toast({
        title: "清單沒有匯出",
        description: `產生 Excel 時出錯${error instanceof Error && error.message ? `（${error.message}）` : ""}，網站上的資料沒有被改動，請再按一次「匯出清單（Excel）」。`,
        variant: "destructive",
      });
    } finally {
      setActiveExportFormat(null);
    }
  };

  const applySearch = async () => {
    const normalizedQuery = searchDraft.normalize("NFKC").replace(/\u3000/g, " ").trim();
    if (isSearchPending || isWorkspaceLoading) return;

    startSearchTransition(() => {
      setNvBomTableLocation(null);
      setQuery(normalizedQuery);
      setExpandedKey(null);
      setPage(1);
    });
  };

  const clearFilters = () => {
    if (locatedBomCandidate) {
      setNvBomTableLocation(null);
      setExpandedKey(null);
      setPage(1);
      return;
    }
    setQuery("");
    setSearchColumn("all");
    setSearchDraft("");
    setColumnFilters(EMPTY_COLUMN_FILTERS);
    setAvailability("all");
    setShowMarkedOnly(false);
    setSortMode("reference");
    setColumnSort(null);
    setExpandedKey(null);
  };

  const removeFilterChip = (key: string) => {
    if (key === "nv-location") {
      setNvBomTableLocation(null);
    } else if (key === "query") {
      setQuery("");
      setSearchDraft("");
    } else if (key === "searchColumn") {
      setSearchColumn("all");
    } else if (key === "availability") {
      setAvailability("all");
    } else if (key === "marked") {
      setShowMarkedOnly(false);
    } else if (key.startsWith("column:")) {
      const columnKey = key.slice("column:".length) as ColumnFilterKey;
      if (FILTER_KEYS.includes(columnKey)) {
        setColumnFilters((current) => ({ ...current, [columnKey]: null }));
      }
    }

    setExpandedKey(null);
    setPage(1);
  };

  const reopenLocatedComparison = () => {
    const returnDiff = locatedBomCandidate?.returnDiff;
    if (returnDiff) setBomDiffRequest({ token: Date.now(), ...returnDiff });
    setBomManagerOpen(true);
  };

  // 到料號表補填 / 在料號表查看 from a version comparison: show that part of the new version in the table.
  const locateBomDiffEntry = ({ workspaceId, record, returnTo }: BomDiffLocateTarget) => {
    const candidate: BomTableLocation = {
      id: record.id,
      workspaceId,
      refDes: record.refDes ?? "",
      mpn: record.manufacturerPartNumber ?? "",
      manufacturer: record.manufacturer ?? "",
      physicalPartNumber: record.partNumber ?? "",
      virtualPartNumber: record.virtualAlternative ?? "",
      sourceRow: record.sourceRow,
      returnDiff: returnTo,
    };
    if (workspaceId === activeWorkspace.id && canMatchNvBom) return locateCurrentBom(candidate);
    if (!bomWorkspaces.some((workspace) => workspace.id === workspaceId)) return false;
    // Still loading the version on screen: wait for it instead of switching, which would wipe the user's filters.
    if (workspaceId !== activeBomId) switchActiveBom(workspaceId);
    setPendingBomLocation(candidate);
    return true;
  };

  const locateCurrentBom = (candidate: BomTableLocation) => {
    const group = canMatchNvBom && candidate.workspaceId === activeWorkspace.id
      ? displayGroups.find(item => item.records.some(record => record.id === candidate.id))
      : undefined;
    if (!group) {
      toast({ title: "無法定位這筆料件", description: "目前 BOM 版本或資料已變更。請回到版本管理重新確認。", variant: "destructive" });
      return false;
    }
    // A location from a link carries only the record id; the chip names the part from the loaded record.
    const record = candidate.refDes ? undefined : group.records.find((item) => item.id === candidate.id);
    setNvBomTableLocation(record ? { ...candidate, refDes: record.refDes ?? "", mpn: record.manufacturerPartNumber ?? "", manufacturer: record.manufacturer ?? "", physicalPartNumber: record.partNumber ?? "", virtualPartNumber: record.virtualAlternative ?? "" } : candidate);
    setExpandedKey(group.key);
    setPage(1);
    if (isCompactLayout) setMobileView("table");
    return true;
  };
  locateCurrentBomRef.current = locateCurrentBom;

  const loadLatestBomData = async () => {
    const requestId = startWorkspaceLoad();
    try {
      await reloadBomWorkspaces(activeBomId, {
        forceRefresh: true,
        loadAllRecords: true,
        requestId,
      });
      setRemoteSyncFailed(false);
      toast({ title: "已載入最新資料", description: "搜尋、篩選與分頁條件皆已保留。", variant: "success" });
    } catch {
      toast({ title: "載入最新資料失敗", description: "目前仍保留畫面中的資料與輸入內容。", variant: "destructive" });
    } finally {
      finishWorkspaceLoad(requestId);
    }
  };

  const toggleMarkedGroup = (groupKey: string) => {
    const key = filteredMarkKeysByGroup.get(groupKey) ?? markKeysByGroup.get(groupKey);
    if (key) void personalMarks.toggle(key);
  };

  const applyTableSettings = async (settings: MaterialTableSettings) => {
    const nextTheme = normalizeBomTableColorTheme(settings.theme);
    const colorsChanged = (Object.keys(nextTheme) as Array<keyof typeof nextTheme>).some(key => nextTheme[key] !== activeTableColorTheme[key]);
    if (colorsChanged) {
      const writeScope = captureBomWrite();
      if (!isCollaborativeReady) throw new Error("尚未連上共享資料，請稍後再套用配色。");
      try {
        await saveBomWorkspaceTableColorTheme(activeWorkspace.id, nextTheme, () => assertBomWriteCurrent(writeScope));
      } catch {
        throw new Error("配色尚未儲存，請保留此視窗並重試。");
      }
      assertBomWriteCurrent(writeScope);
      setBomWorkspaces(current => current.map(workspace => workspace.id === activeWorkspace.id ? { ...workspace, tableColorTheme: nextTheme } : workspace));
    }
    setHiddenColumns(settings.hiddenColumns);
    if (settings.resetWidths) setColumnWidths([...DEFAULT_COLUMN_WIDTHS]);
  };

  // Rows receive one stable actions object; the ref always points at the
  // handlers from the latest render, so memoised rows never call stale closures.
  // Rendered capabilities must be primitive props so memo sees readiness/account changes.
  const canEditNote = canViewModuleAccess && !isHistoricalVersion && isCollaborativeReady && isFullDatasetLoaded;
  const rowActionsRef = useRef<MaterialRowActions | null>(null);
  rowActionsRef.current = {
    toggleMarked: toggleMarkedGroup,
    toggleExpanded,
    copy: (value) => { void handleCopy(value); },
    openCreate,
    openTracking: openTrackingDialog,
    openDetails: record => openRecord(record, canEdit && isCollaborativeReady && isFullDatasetLoaded ? "edit" : "view", "details"),
    openSpec: (record) => { if (getMaterialSpecDocuments(record).length > 1) openRecord(record, canEdit && isCollaborativeReady && isFullDatasetLoaded ? "edit" : "view", "details"); else void openSpecDocument({ specDocument: getMaterialSpecDocuments(record)[0] }); },
    saveNote: saveMaterialNote,
  };
  const rowActions = useMemo<MaterialRowActions>(() => ({
    toggleMarked: (key) => rowActionsRef.current?.toggleMarked(key),
    toggleExpanded: (key) => rowActionsRef.current?.toggleExpanded(key),
    copy: (value) => rowActionsRef.current?.copy(value),
    openCreate: (group) => rowActionsRef.current?.openCreate(group),
    openTracking: (record) => rowActionsRef.current?.openTracking(record),
    openDetails: (record) => rowActionsRef.current?.openDetails(record),
    openSpec: (record) => rowActionsRef.current?.openSpec(record),
    saveNote: (record, note, expectedNote) => rowActionsRef.current?.saveNote(record, note, expectedNote) ?? Promise.reject(new Error("Note editor unavailable")),
  }), []);

  if (isInitialLoading) {
    return (
      <div className="material-sheet-theme min-h-full bg-[#08111f] p-4 text-slate-100 sm:p-5 lg:p-6" aria-live="polite" aria-busy="true">
        <div className="rounded-2xl border border-cyan-300/20 bg-[#102139] p-5">
          <div className="flex items-center gap-3">
            <Skeleton className="h-11 w-11 rounded-xl bg-cyan-200/10" />
            <div className="space-y-2">
              <Skeleton className="h-5 w-40 bg-cyan-200/10" />
              <Skeleton className="h-3 w-72 max-w-[70vw] bg-cyan-200/10" />
            </div>
          </div>
        </div>
        <div className="mt-4 rounded-2xl border border-cyan-300/15 bg-[#0d1b2f] p-4">
          <p className="text-sm font-bold text-cyan-100">正在取得最新料號資料</p>
          <p className="mt-1 text-sm text-slate-400">先載入 BOM 摘要，再載入目前使用中的資料，不會一次下載所有 BOM 與圖片。</p>
          <div className="mt-4 space-y-3">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-14 w-full bg-slate-500/10" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  const selectedMobileFilter = columnFilters[mobileFilterColumn];
  const mobileFilterValueLabel = selectedMobileFilter === null ? "全部" : selectedMobileFilter.length === 1 ? selectedMobileFilter[0] : selectedMobileFilter.length ? `已選 ${selectedMobileFilter.length} 項` : "全不選";
  const searchColumnControl = (
    <Select value={searchColumn} onValueChange={value => { setSearchColumn(value as ColumnFilterKey | "all"); setPage(1); setExpandedKey(null); }}>
      <SelectTrigger aria-label="搜尋篩選工具" className="h-11 w-40 shrink-0 text-sm [&>span]:truncate lg:h-9 lg:text-xs"><SelectValue>{searchColumn === "all" ? "搜尋篩選工具" : COLUMN_FILTER_LABELS[searchColumn]}</SelectValue></SelectTrigger>
      <SelectContent><SelectItem value="all">全部欄位</SelectItem>{FILTER_KEYS.map(key => <SelectItem key={key} value={key}>{COLUMN_FILTER_LABELS[key]}</SelectItem>)}</SelectContent>
    </Select>
  );
  const tableSettingsControl = (
    <Button type="button" variant="outline" size="sm" data-testid="material-column-visibility" aria-haspopup="dialog" aria-expanded={tableSettingsOpen} onClick={() => setTableSettingsOpen(true)} className="h-11 gap-1.5 border-border bg-background/40 px-3 text-sm font-medium text-foreground hover:bg-secondary lg:h-9 lg:px-2.5 lg:text-xs">
      <Columns3 className="h-4 w-4" />{isCompactLayout ? "欄位" : "欄位設定"}
      {hiddenColumns.length > 0 && <span className="rounded bg-secondary px-1.5 text-xs tabular-nums text-muted-foreground">隱藏 {hiddenColumns.length}</span>}
    </Button>
  );
  const activeFilterControls = activeFilterChips.length > 0 && (
    <div data-testid="material-active-filters" className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
      {activeFilterChips.map(chip => <button key={chip.key} type="button" onClick={() => removeFilterChip(chip.key)} aria-label={`移除篩選：${chip.label}`} title={chip.label} className="inline-flex min-h-11 max-w-full items-center gap-1 rounded-md border border-primary/40 bg-primary/15 px-2 text-foreground lg:min-h-8"><span className="max-w-[20rem] truncate">{isCompactLayout && chip.key === "availability" && availability === "required" ? "狀態：料號待補" : chip.label}</span><X className="h-3 w-3 shrink-0" /></button>)}
      {locatedBomCandidate && <Button type="button" variant="outline" size="sm" onClick={reopenLocatedComparison} title={locatedBomCandidate.returnDiff ? "回到剛才的版本比對" : "回到剛才的 NV 原始 BOM 比對"}>{locatedBomCandidate.returnDiff ? "返回比對" : "返回 NV 比對"}</Button>}
      <Button type="button" variant="ghost" size="sm" onClick={clearFilters} className="min-h-11 text-muted-foreground hover:text-foreground lg:min-h-8">全部清除</Button>
    </div>
  );
  return (
    <div className="material-sheet-theme maintenance-workspace min-h-full w-full min-w-0 overflow-x-clip bg-[radial-gradient(circle_at_8%_0%,rgba(34,211,238,0.10),transparent_26rem),radial-gradient(circle_at_88%_2%,rgba(251,191,36,0.08),transparent_24rem),#06111f] p-2 text-slate-100 sm:p-3 lg:p-4">
      <input ref={fileInputRef} type="file" accept=".xlsx,.xls" multiple className="hidden" onChange={handleWorkbookImport} />

      <UploadGuideDialog open={guideOpen} onOpenChange={setGuideOpen} />
      {circuitChangesOpen && canViewModuleAccess && <Suspense fallback={<div role="status" className="fixed inset-0 z-50 grid place-items-center bg-background/90 text-foreground">載入線路修改…</div>}>
        <CircuitChangesWorkspace open onOpenChange={setCircuitChangesOpen} canEdit={canEditModuleAccess}
          userId={user?.userId || ""} userName={user?.displayName || user?.username || ""}
          context={{ seriesId: activeVersionInfo?.series.id || activeWorkspace.id, workspaceId: activeWorkspace.id,
            workspaceName: activeSeriesName, projectId: activeWorkspace.project?.projectId,
            projectName: activeWorkspaceProjectLabel, versionLabel: activeVersionInfo?.version.displayNumber || "V1" }} />
      </Suspense>}
      {bomCompareOpen && <Suspense fallback={<div role="status" className="fixed inset-0 z-50 grid place-items-center bg-background/90 text-foreground">載入 BOM COMPARE…</div>}>
        {/* One BOM COMPARE per board: the same key the PDF 比對 keeps its drawings under, so every version of a board shares it. */}
        <BomCompareDialog key={activeVersionInfo?.series.id || activeWorkspace.id} open board={{ id: activeVersionInfo?.series.id || activeWorkspace.id, name: activeSeriesName }}
          userName={user?.displayName || user?.username || ""} canEdit={canEditModuleAccess} onOpenChange={open => {
          setBomCompareOpen(open);
          // The window is unmounted with its state, so the keyboard goes back to the button that opened it by hand.
          if (!open) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="bom-compare-button"]')?.focus());
        }} />
      </Suspense>}
      {questionsOpen && canViewModuleAccess && user?.userId && <Suspense fallback={<div role="status" className="fixed inset-0 z-50 grid place-items-center bg-background/90 text-foreground">載入問題收集…</div>}>
        <MaterialQuestionsDialog open onOpenChange={closeQuestions} canEdit={canEditModuleAccess}
          currentUser={{ id: user.userId, name: user.displayName || user.username || "未知使用者" }}
          people={questionPeople.owners} peopleError={questionPeople.error} initialQuestionId={linkedQuestionId || undefined}
          context={{ workspaceId: activeWorkspace.id, workspaceName: activeSeriesName, versionLabel: activeVersionInfo?.version.displayNumber, projectName: activeWorkspaceProjectLabel || undefined }}
          onQuestionsChange={questions => setQuestionsWaiting(materialQuestionsWaitingFor(questions, user.userId))} />
      </Suspense>}
      <RlcPriorityDialog key={`${user?.userId}:${activeWorkspace.id}:${rlcProjectId}`} open={rlcPriorityOpen} onOpenChange={setRlcPriorityOpen} projectId={rlcProjectId} projectName={activeWorkspace.project?.projectName ?? ''} workspaceName={activeWorkspace.name} projects={projects.map(project => ({ id: project.id, name: project.name }))} onAssignProject={projectId => assignBomProject(activeWorkspace.id, projectId)} assigningProject={assigningBomProjectId === activeWorkspace.id} groups={dataset.groups} rules={rlcRules.rules} canEdit={canEdit && isCollaborativeReady && isFullDatasetLoaded} loading={rlcRules.loading || !isFullDatasetLoaded} saving={rlcRules.saving} error={rlcRules.error} onSaveRule={rlcRules.saveRule} onReload={rlcRules.reload} />
      <MaterialNonPvlDialog
        key={`non-pvl:${activeWorkspace.id}`}
        isExporting={isExportingDiscouraged}
        open={nonPvlDialogOpen}
        rows={discouragedMaterialRows}
        excludedCount={excludedDiscouragedCount}
        workspaceName={activeWorkspace.name}
        onExportApplyList={parts => void exportNonPvlList(parts)}
        onExportDetail={() => void exportDiscouragedMaterials()}
        onOpenChange={setNonPvlDialogOpen}
      />
      <PendingMaterialsDialog
        key={`${user?.userId}:${activeWorkspace.id}`}
        canEdit={canEdit && isCollaborativeReady && isFullDatasetLoaded}
        canEditNote={canEditNote}
        onSaveNote={rowActions.saveNote}
        groups={pendingMaterialGroups}
        retainedGroups={retainedPendingGroups}
        onOpenRetained={(record) => { setPendingDialogOpen(false); setReturnToPending(true); openRetainedRecord(record); }}
        otherVersions={otherVersions.length === 0 ? undefined : {
          loading: !otherVersionsLinked,
          failed: otherVersionRecords?.failed ?? [],
          onRetry: () => setOtherVersionsAttempt((current) => current + 1),
          recarry: retained.recarryRows ?? retained.recarry,
          recarryFields: retained.fieldRows ?? 0,
          recarryFrom: previousVersionLabel,
          onRecarry: openRecarryComparison,
          onFill: fillFromPreviousVersion,
          filling: fillingFromPrevious,
        }}
        lineHistories={lineHistories}
        versionLabel={activeVersionInfo?.version.displayNumber}
        open={pendingDialogOpen}
        addedRecordId={addedPendingRecordId}
        restoreView={pendingRestoreView}
        recordMeta={activeWorkspace.recordMeta}
        workspaceName={activeWorkspace.name}
        exportedBy={user?.displayName || user?.username || "未知使用者"}
        onOpenChange={setPendingDialogOpen}
        onOpenTracking={(record) => { setPendingDialogOpen(false); setReturnToPending(true); openTrackingDialog(record); }}
        onCopy={value => void handleCopy(value)}
        onOpenWeeklyProgress={includeAlternates => { setWeeklyIncludeAlternates(includeAlternates); setPendingDialogOpen(false); setWeeklyProgressOpen(true); }}
        onOpenSpecFill={records => { setSpecFillContext({ records, accountId: user?.userId, workspaceId: activeWorkspace.id }); specFillNavigation.openSpecFill(); }}
        onSetCategory={setPendingCategory}
        accountId={user?.userId}
        onSetOwner={setPendingOwner}
        markedGroupKeys={markedGroupKeySet}
        onToggleMarked={toggleMarkedGroup}
        marksReady={personalMarks.ready && personalMarks.pendingKeys.size === 0}
      />
      {weeklyProgressOpen && <MaterialWeeklyProgressDialog
        key={`weekly:${user?.userId}:${activeWorkspace.id}`}
        records={weeklyPendingRecords}
        workspaceName={activeWorkspace.name}
        exportedBy={user?.displayName || user?.username || "未知使用者"}
        open={weeklyProgressOpen}
        ready={isFullDatasetLoaded && !isWorkspaceLoading && (otherVersions.length === 0 || otherVersionsLinked)}
        onOpenChange={open => { setWeeklyProgressOpen(open); if (!open) { setPendingRestoreView(true); setPendingDialogOpen(true); } }}
      />}
      {specFillContext && specFillContext.accountId === user?.userId && specFillContext.workspaceId === activeWorkspace.id && canViewModuleAccess && <Suspense fallback={specFillOpen ? <div role="status" className="fixed inset-0 z-50 grid place-items-center bg-background/90">正在開啟依照片填表…</div> : null}><MaterialSpecFillDialog
        key={`spec-fill:${user?.userId}:${activeWorkspace.id}`}
        records={specFillContext.records}
        workspaceName={activeWorkspace.name}
        open={specFillOpen}
        onOpenChange={open => { if (!open) specFillNavigation.closeSpecFill(); }}
      /></Suspense>}
      <MaterialTableSettingsDialog
        key={`table-settings:${activeWorkspace.id}`}
        open={tableSettingsOpen}
        onOpenChange={setTableSettingsOpen}
        workspaceName={activeWorkspace.name}
        hiddenColumns={hiddenColumns}
        theme={activeTableColorTheme}
        canEditColors={canEdit && isCollaborativeReady}
        onApply={applyTableSettings}
      />
      <BomPageTrackerDialog workspace={pageTrackerDialogWorkspace} open={pageTrackerDialogOpen} onOpenChange={setPageTrackerDialogOpen} onSave={saveBomPageTracker}
        loadLatest={async (workspaceId) => { const stored = await loadPageTrackerMap(); return combineBomPageTrackers(boardWorkspaceIds(workspaceId).map((id) => stored.get(id))); }}
        readOnly={!canManageBomPageTracker} versionLabel={pageTrackerVersionLabel} actor={{ name: user?.displayName || user?.username || "", id: user?.userId }} />
      <BomVersionCenter
        open={bomManagerOpen}
        onOpenChange={setBomManagerOpen}
        canEdit={canEditModuleAccess}
        ready={isCollaborativeReady}
        busy={isImporting}
        activeBomId={activeBomId}
        activeProjectId={activeProjectId}
        activeProjectName={activeProject?.name}
        historyAccountId={user?.userId}
        projects={projects}
        projectNames={projectNames}
        seriesList={seriesList}
        exportedBy={user?.displayName || user?.username || ""}
        loadRecords={loadVersionRecords}
        currentBomName={currentNvBomName}
        matchCurrentBom={matchCurrentBom}
        onLocateCurrentBom={locateCurrentBom}
        onLocateDiffEntry={locateBomDiffEntry}
        onRecarry={canEditModuleAccess ? recarryBomVersion : undefined}
        onSetProjectPartCategory={canEditModuleAccess ? setProjectPartCategory : undefined}
        onView={(id) => { switchActiveBom(id); setBomManagerOpen(false); }}
        onSetCurrent={requestSetCurrentBomVersion}
        onUploadVersion={(series) => { uploadTargetSeriesRef.current = series.id; fileInputRef.current?.click(); }}
        onUploadNew={() => { uploadTargetSeriesRef.current = null; fileInputRef.current?.click(); }}
        onAssignProject={assignBomSeriesProject}
        onRenameSeries={renameBomSeries}
        onUpdateVersion={updateBomVersionMeta}
        onSetArchived={(series, archived) => void setBomSeriesArchived(series, archived)}
        onDeleteVersion={requestDeleteBomVersion}
        onDeleteSeries={requestDeleteBomSeries}
        onOpenPageTracker={openBomPageTrackerDialog}
        onDownloadSource={(version) => void openBomSourceFile(version)}
        diffRequest={bomDiffRequest}
      />
      <BomUploadDialog reviewUpload={reviewBomUpload} open={uploadDialogOpen} uploads={pendingUploads} seriesList={seriesList} activeProjectName={activeProject?.name} busy={isImporting} onChange={setPendingUploads} onConfirm={(meta) => void confirmBomUploads(meta)} onCancel={() => { if (!isImporting) { setUploadDialogOpen(false); setPendingUploads([]); } }} />
      <MaterialRecordDialog key={`${user?.userId}:${activeWorkspace.id}:${editorSession}`} canEdit={!editorRetained && canEdit && isCollaborativeReady && isFullDatasetLoaded} open={editorOpen && editorContext?.workspaceId === activeWorkspace.id && editorContext.accountId === user?.userId} mode={editorMode} record={editorRecord} initialTab={editorInitialTab} workspaceId={activeWorkspace.id} uploaderName={user?.displayName || user?.username || undefined} onOpenChange={setEditorOpen} onModeChange={setEditorMode} onOpenSpec={(target, download) => void openSpecDocument(target, download)} onSave={handleSaveRecord} onAddAlternate={editorMode === "create" || editorRetained ? undefined : () => {
        const group = dataset.groups.find((candidate) => candidate.records.some((item) => item.id === editorRecord.id));
        if (group) openCreate(group);
      }} />
      <MaterialExportDialog
        activeFormat={activeExportFormat}
        onExport={(format) => { void runExport(format); }}
        onExportOtherParts={() => { void runOtherPartsExport(); }}
        onOpenChange={setExportDialogOpen}
        open={exportDialogOpen}
        otherParts={otherPartsExport}
        progress={exportProgress}
        snapshot={exportSnapshot}
      />
      {datasheetExportOpen && canViewModuleAccess && user?.userId && <Suspense fallback={<div className="fixed inset-0 z-50 grid place-items-center bg-background/70"><Loader2 className="h-6 w-6 motion-safe:animate-spin" aria-label="載入 Datasheet 匯出" /></div>}>
        <MaterialDatasheetExportDialog
          key={`${user?.userId}:${activeWorkspace.id}`}
          open={datasheetExportOpen}
          onOpenChange={setDatasheetExportOpen}
          records={activeWorkspace.payload.records}
          workspaceName={activeWorkspace.name}
          loading={!isFullDatasetLoaded}
          onLoadRecords={() => loadVersionRecords(activeWorkspace.id)}
        />
      </Suspense>}
      <AlertDialog open={Boolean(pendingDelete)} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <AlertDialogContent data-dialog-tone="danger" className="gap-4 p-5 sm:p-6">
          <AlertDialogHeader>
            <AlertDialogTitle>{pendingDelete?.title ?? "永久刪除這份 BOM？"}</AlertDialogTitle>
            <AlertDialogDescription>{pendingDelete?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>保留 BOM</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => void confirmDeleteBom()}>
              確認永久刪除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={Boolean(pendingCurrent)} onOpenChange={(open) => !open && setPendingCurrent(null)}>
        <AlertDialogContent className="gap-4 p-5 sm:p-6">
          <AlertDialogHeader>
            <AlertDialogTitle>把「{pendingCurrent?.series.name}」切換到 {pendingCurrent?.version.displayNumber}？</AlertDialogTitle>
            <AlertDialogDescription>
              目前版本是 {pendingCurrent?.series.current.displayNumber}。切換後所有人打開這塊板看到的都是 {pendingCurrent?.version.displayNumber}，料件與追蹤改在這一版維護；舊版本仍保留可比對。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {pendingCurrent && pendingCurrent.version.version.versionNumber > pendingCurrent.series.current.version.versionNumber ? (
            <label className="flex items-center gap-2 text-sm text-foreground">
              <Checkbox checked={carryOnSwitch} onCheckedChange={(value) => setCarryOnSwitch(value === true)} aria-label="補入網站資料" />
              也把 {pendingCurrent.series.current.displayNumber} 當目前版本這段期間的更新補到 {pendingCurrent.version.displayNumber}：新的追蹤紀錄、手動新增的料，以及 {pendingCurrent.version.displayNumber} 空白的 Note、負責人、分類與 SPEC 附件（{pendingCurrent.version.displayNumber} 已填的不會被蓋掉）
            </label>
          ) : (
            <p data-testid="bom-current-back" className="text-sm text-muted-foreground">
              {pendingCurrent?.version.displayNumber} 會維持原本的樣子，不會帶入 {pendingCurrent?.series.current.displayNumber} 的資料；{pendingCurrent?.series.current.displayNumber} 的資料都還在，之後切回來就看得到。
            </p>
          )}
          {pendingCurrentSwapped && pendingCurrentSwapped.workspaceId === pendingCurrent?.version.workspace.id && (
            <p data-testid="bom-current-swapped" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground">
              {pendingCurrent?.version.displayNumber} 的原檔把廠商與廠商料號兩欄填反了（{pendingCurrentSwapped.rows.toLocaleString()} 列），切換時會一併換回來，申請與 Note 才對得上。
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void applyCurrentBomVersion()}>設為目前版本</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {isCompactLayout && <section
        data-testid="material-mobile-command-center"
        className="material-mobile-command-center lg:hidden"
      >
        <div className="material-mobile-titlebar flex items-center justify-between gap-2 border-b border-cyan-200/10 px-2.5 py-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold text-foreground">料號申請</h1>
              {(collaborationStatus !== "remote" || !isBomRealtimeConnected) && <span className={cn("material-mobile-sync-badge inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-black", collaborationStatusMeta.badgeClassName)}>
                <span className={cn("h-1.5 w-1.5 rounded-full", collaborationStatusMeta.dotClassName)} />
                <span className="material-mobile-sync-label">{collaborationStatusMeta.label}</span>
              </span>}
            </div>
          </div>
          <div className="material-mobile-bom-control">
            <MaterialMobileBomPicker groups={bomSeriesGroups} value={activeBomId} onValueChange={switchActiveBom} historicalVersion={isHistoricalVersion && activeVersionInfo ? { name: activeSeriesName, version: activeVersionInfo.version } : undefined}>
              <span className="flex min-w-0 items-center gap-2">
                <Layers3 aria-hidden="true" className="material-mobile-bom-icon h-4 w-4 shrink-0 text-primary" />
                <span className="material-mobile-bom-label" aria-hidden="true">BOM</span>
                {activeWorkspaceProjectLabel && <span className="material-mobile-bom-project truncate">{activeWorkspaceProjectLabel} /</span>}
                <span className="min-w-0 truncate" title={activeSeriesName}>{activeSeriesName}{isHistoricalVersion && activeVersionInfo ? ` · ${activeVersionInfo.version.displayNumber}（歷史）` : ""}</span>
              </span>
              <span className="material-mobile-bom-count">{seriesList.length} BOM</span>
            </MaterialMobileBomPicker>
          </div>
          <div className="material-mobile-title-actions flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              onClick={() => openCreate()}
              disabled={!canEdit || !isCollaborativeReady || !isFullDatasetLoaded}
              aria-label="新增料號"
              variant="ghost"
              className="material-mobile-add h-11 gap-1.5 rounded-lg px-3"
            >
              <Plus className="h-4 w-4" />新增
            </Button>
            <Drawer open={mobileToolsOpen} onOpenChange={setMobileToolsOpen} shouldScaleBackground={false}>
              <DrawerTrigger asChild><Button type="button" variant="outline" className="material-mobile-tools-trigger h-11 gap-1.5 rounded-lg px-3" aria-label="排序與工具"><MoreHorizontal className="h-4 w-4" />工具</Button></DrawerTrigger>
              <DrawerContent data-testid="material-mobile-tools" className="material-mobile-tools-sheet" onCloseAutoFocus={event => { if (bomManagerOpen || circuitChangesOpen || questionsOpen || bomCompareOpen || pendingDialogOpen || exportDialogOpen || datasheetExportOpen || nonPvlDialogOpen || pageTrackerDialogOpen || rlcPriorityOpen || guideOpen || tableSettingsOpen) event.preventDefault(); }}>
                <DrawerHeader className="material-mobile-tools-heading">
                  <div><DrawerTitle>排序與工具</DrawerTitle><DrawerDescription>{activeSeriesName}</DrawerDescription></div>
                  <DrawerClose asChild><Button type="button" variant="ghost" className="h-11 w-11 rounded-full p-0" aria-label="關閉排序與工具"><X className="h-5 w-5" /></Button></DrawerClose>
                </DrawerHeader>
                <div className="material-mobile-tools-body">
                  <DrawerClose asChild><Button type="button" variant="outline" data-testid="material-circuit-changes" className="mb-3 h-12 w-full justify-start gap-2" onClick={() => setCircuitChangesOpen(true)} disabled={!isCollaborativeReady}><Pencil className="h-4 w-4 text-primary" />線路修改<ChevronRight className="ml-auto h-4 w-4" /></Button></DrawerClose>
                  <div data-testid="material-mobile-actions" className="material-mobile-tool-list">
                    <DrawerClose asChild><Button type="button" variant="ghost" onClick={openPendingDialog}><TriangleAlert className="text-destructive" />待處理料<span>{pendingApplicationCount.toLocaleString()}</span><ChevronRight /></Button></DrawerClose>
                    <DrawerClose asChild><Button type="button" variant="ghost" onClick={() => fileInputRef.current?.click()} disabled={!canEdit || isImporting || !isCollaborativeReady || !isFullDatasetLoaded}>
                      {isImporting && !uploadDialogOpen ? <Loader2 className="text-success motion-safe:animate-spin" aria-hidden="true" /> : <Upload className="text-success" aria-hidden="true" />}
                      {isImporting && !uploadDialogOpen ? "讀取 Excel…" : "上傳 BOM"}<ChevronRight />
                    </Button></DrawerClose>
                    <DrawerClose asChild><Button type="button" variant="ghost" onClick={() => void prepareExportSnapshot()} disabled={isWorkspaceLoading}><Download className="text-info" />匯出報表<ChevronRight /></Button></DrawerClose>
                    <DrawerClose asChild><Button type="button" variant="ghost" data-testid="material-mobile-datasheet-export" onClick={() => setDatasheetExportOpen(true)}><FileArchive className="text-primary" />匯出 Datasheet<ChevronRight /></Button></DrawerClose>
                    <DrawerClose asChild><Button type="button" variant="ghost" onClick={() => setNonPvlDialogOpen(true)} disabled={isWorkspaceLoading}><FileSpreadsheet className="text-warning" />不建議料匯出<span>{discouragedMaterialCount.toLocaleString()}</span><ChevronRight /></Button></DrawerClose>
                    <DrawerClose asChild><Button type="button" variant="ghost" data-testid="material-mobile-questions" onClick={() => setQuestionsOpen(true)} disabled={!user?.userId}><MessageSquareText className="text-[hsl(24_95%_58%)]" />問題收集<span aria-label={`${questionsWaiting} 個等你回覆`}>{questionsWaiting.toLocaleString()}</span><ChevronRight /></Button></DrawerClose>
                    <DrawerClose asChild><Button type="button" variant="ghost" data-testid="material-mobile-bom-compare" onClick={() => setBomCompareOpen(true)}><ArrowLeftRight className="text-[hsl(322_84%_62%)]" />BOM COMPARE<ChevronRight /></Button></DrawerClose>
                  </div>
                  <div className="material-mobile-tool-settings">
                    <Select value={sortSelectValue} onValueChange={selectTableSort}>
                      <SelectTrigger aria-label="料號排序" className="h-11 text-sm"><SelectValue /></SelectTrigger>
                      <SelectContent>{sortSelectItems}</SelectContent>
                    </Select>
                    {searchColumnControl}
                    <div role="group" aria-label="料件檢視" className="material-mobile-view-switch">
                      <Button type="button" variant="ghost" aria-pressed={mobileView === "cards"} onClick={() => setMobileView("cards")}>清單</Button>
                      <Button type="button" variant="ghost" aria-pressed={mobileView === "table"} onClick={() => setMobileView("table")}>表格</Button>
                    </div>
                  </div>
                  <div className="material-mobile-tool-list">
                    <DrawerClose asChild><Button type="button" variant="ghost" onClick={() => setBomManagerOpen(true)} disabled={!isCollaborativeReady}><Layers3 />BOM 管理<span>{seriesList.length}</span><ChevronRight /></Button></DrawerClose>
                    <DrawerClose asChild><Button type="button" variant="ghost" onClick={() => openBomPageTrackerDialog(activeWorkspace.id)} disabled={!canOpenBomPageTracker}><CircleCheck />頁數進度<ChevronRight /></Button></DrawerClose>
                    <DrawerClose asChild><Button type="button" variant="ghost" onClick={() => setRlcPriorityOpen(true)}><Layers3 />RLC 優先順序<ChevronRight /></Button></DrawerClose>
                    <DrawerClose asChild>{tableSettingsControl}</DrawerClose>
                    <DrawerClose asChild><Button type="button" variant="ghost" onClick={() => void exportVisibleColumns()} disabled={exportingVisibleColumns || !isFullDatasetLoaded || isWorkspaceLoading || isSearchPending}><Download />{exportingVisibleColumns ? "匯出中…" : "匯出顯示欄位"}<ChevronRight /></Button></DrawerClose>
                    <DrawerClose asChild><Button type="button" variant="ghost" onClick={() => setGuideOpen(true)}><CircleHelp />使用說明<ChevronRight /></Button></DrawerClose>
                  </div>
                </div>
              </DrawerContent>
            </Drawer>
          </div>
        </div>

        <div data-mobile-material-primary-controls="true" className="space-y-2 p-2.5">

          <div className="material-mobile-search">
            <div className="relative">
              <Input
                value={searchDraft}
                onChange={(event) => {
                  const nextSearchDraft = event.target.value;
                  const normalizedQuery = nextSearchDraft.normalize("NFKC").replace(/\u3000/g, " ").trim();
                  setSearchDraft(nextSearchDraft);
                  startSearchTransition(() => {
                    setQuery(normalizedQuery);
                    setExpandedKey(null);
                    setPage(1);
                  });
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void applySearch();
                  }
                }}
                enterKeyHint="search"
                placeholder="搜尋料號、MPN 或廠商"
                aria-label="快速搜尋料號"
                className="h-11 rounded-xl pl-11 pr-3 text-base"
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              onClick={() => void applySearch()}
              aria-label={isSearchPending ? "搜尋中" : "搜尋"}
              aria-busy={isSearchPending || undefined}
              className="h-11 w-11 rounded-xl p-0 text-primary"
            >
              {isSearchPending ? <Loader2 aria-hidden="true" className="h-5 w-5 motion-safe:animate-spin" /> : <Search aria-hidden="true" className="h-5 w-5" />}
            </Button>
          </div>

          <div className="material-mobile-scope" role="group" aria-label="料件範圍">
            <button type="button" onClick={clearFilters} aria-pressed={availability === "all" && !showMarkedOnly}>全部 <span>{displayGroups.length.toLocaleString()}</span></button>
            <button type="button" onClick={() => applyAvailabilityFilter("required")} aria-pressed={availability === "required"}>料號待補 <span>{requiredApplicationCount.toLocaleString()}</span></button>
            <button type="button" className="material-personal-marks-button" onClick={() => setShowMarkedOnly((current) => !current)} aria-pressed={showMarkedOnly} disabled={!personalMarks.ready}><Star className={cn("h-3.5 w-3.5", showMarkedOnly && "fill-current")} />我的標記 <span className="material-mark-count">{markedGroupCount}</span></button>
          </div>

          <div data-testid="material-mobile-column-filters" role="group" aria-label="料件欄位篩選" className="material-mobile-column-filters">
            <ExcelFilterPopover filterKey="trackingStatus" getOptions={getColumnFilterOptions} label={COLUMN_FILTER_LABELS.trackingStatus} triggerLabel="進度" optionRowHeight={44} selectedValues={columnFilters.trackingStatus} onSelectedValuesChange={(values) => setColumnFilters(current => ({ ...current, trackingStatus: values }))} activeSort={columnSort} onSortChange={setColumnSort} />
            <div className="material-mobile-field-filter" role="group" aria-label="欄位與篩選值">
              <Select value={mobileFilterColumn} onValueChange={value => setMobileFilterColumn(value as ColumnFilterKey)}>
                <SelectTrigger aria-label="篩選欄位" className="h-11 min-w-0 text-xs [&>span]:truncate"><SelectValue>{mobileFilterColumn === "manufacturer" ? "廠商" : COLUMN_FILTER_LABELS[mobileFilterColumn]}</SelectValue></SelectTrigger>
                <SelectContent>{FILTER_KEYS.filter(key => key !== "trackingStatus").map(key => <SelectItem key={key} value={key}>{COLUMN_FILTER_LABELS[key]}</SelectItem>)}</SelectContent>
              </Select>
              <ExcelFilterPopover filterKey={mobileFilterColumn} getOptions={getColumnFilterOptions} label={COLUMN_FILTER_LABELS[mobileFilterColumn]} triggerLabel={mobileFilterValueLabel} optionRowHeight={44} selectedValues={selectedMobileFilter} onSelectedValuesChange={(values) => setColumnFilters(current => ({ ...current, [mobileFilterColumn]: values }))} activeSort={columnSort} onSortChange={setColumnSort} />
            </div>
            {activeFilterControls}
          </div>
        </div>
      </section>}

      {!isCompactLayout && <header data-material-zone="overview" className="hidden overflow-hidden rounded-xl border border-cyan-300/25 bg-[linear-gradient(120deg,rgba(21,54,77,0.96),rgba(13,34,53,0.98))] px-3 py-2 shadow-[0_18px_48px_-38px_rgba(34,211,238,0.7)] lg:block">
        <div data-material-zone="command-center" className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-8 w-8 flex-none items-center justify-center rounded-lg border border-cyan-300/24 bg-cyan-300/12 text-cyan-100">
              <FileSpreadsheet className="h-4 w-4" />
            </span>
            <h1 className="shrink-0 text-base font-black text-white">料號申請</h1>
            <div data-material-zone="collaboration" className="flex min-w-0 items-center gap-1.5">
              {(collaborationStatus !== "remote" || !isBomRealtimeConnected) && <Badge className={cn("h-6 shrink-0 border px-2 text-[11px] font-black", collaborationStatusMeta.badgeClassName)} title={collaborationStatusMeta.description}>
                <span className={cn("mr-1.5 h-1.5 w-1.5 rounded-full", collaborationStatusMeta.dotClassName)} />
                {collaborationStatusMeta.label}
              </Badge>}
              <span className="h-6 shrink-0 rounded-full border border-emerald-300/20 bg-emerald-400/[0.08] px-2 text-[11px] font-black leading-6 text-emerald-100">
                {onlineUserCount} 人在線
              </span>
              {isPreviewDataset && (
                <span
                  data-testid="material-progressive-status"
                  className="h-6 shrink-0 rounded-full border border-cyan-300/24 bg-cyan-400/10 px-2 text-[11px] font-black leading-6 text-cyan-100"
                >
                  已顯示 {activeWorkspace.payload.records.length.toLocaleString()} 筆，同步中
                </span>
              )}
            </div>
          </div>

          <div data-material-zone="actions" className="ml-auto flex flex-wrap items-center gap-1.5">
            <Button type="button" variant="outline" size="sm" data-testid="pending-materials-button" onClick={openPendingDialog} className={cn("h-9 border-destructive/60 bg-destructive px-3 text-sm font-bold text-destructive-foreground hover:bg-destructive/85 hover:text-destructive-foreground", pendingApplicationCount > 0 && "material-attention")}>
              <TriangleAlert className="mr-1 h-3.5 w-3.5" />待處理料 <strong className="ml-1">{pendingApplicationCount.toLocaleString()}</strong>
            </Button>
            <Button type="button" variant="outline" size="sm" data-testid="discouraged-export-button" onClick={() => setNonPvlDialogOpen(true)} disabled={isWorkspaceLoading} title="查看依專案解除不建議使用料的申請 SOP、預覽並匯出 PLM 申請清單" className="h-9 border-warning/60 bg-warning px-3 text-sm font-bold text-warning-foreground hover:bg-warning/85 hover:text-warning-foreground disabled:cursor-wait disabled:opacity-60">
              <FileSpreadsheet className="mr-1 h-3.5 w-3.5" />{isExportingDiscouraged ? "匯出中…" : "不建議料匯出"} <strong className="ml-1">{discouragedMaterialCount.toLocaleString()}</strong>
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()} disabled={!canEdit || isImporting || !isCollaborativeReady || !isFullDatasetLoaded} className="h-9 border-success/60 bg-success px-3 text-sm font-bold text-success-foreground hover:bg-success/85 hover:text-success-foreground disabled:cursor-not-allowed disabled:opacity-50">
              {isImporting && !uploadDialogOpen ? <Loader2 className="mr-1 h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" /> : <Upload className="mr-1 h-3.5 w-3.5" aria-hidden="true" />}
              {isImporting && !uploadDialogOpen ? "讀取 Excel…" : "上傳 BOM"}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void prepareExportSnapshot()} disabled={isWorkspaceLoading} className="h-9 border-info/60 bg-info px-3 text-sm font-bold text-info-foreground hover:bg-info/85 hover:text-info-foreground disabled:cursor-wait disabled:opacity-60">
              <Download className="mr-1 h-3.5 w-3.5" />匯出報表
            </Button>
            <Button type="button" variant="outline" size="sm" data-testid="material-datasheet-export" onClick={() => setDatasheetExportOpen(true)} title="匯出目前 BOM 全部料件的 SPEC 原檔，依 Pega 實體料號分資料夾並選擇 ZIP 或 7z" className="h-9 border-primary/50 bg-primary/15 px-3 text-sm font-bold text-primary hover:bg-primary/25">
              <FileArchive className="mr-1 h-3.5 w-3.5" />匯出 Datasheet
            </Button>
            <Button type="button" size="sm" onClick={() => openCreate()} disabled={!canEdit || !isCollaborativeReady || !isFullDatasetLoaded} className="h-9 border border-primary/60 bg-primary px-3.5 text-sm font-bold text-primary-foreground hover:bg-primary/85 hover:text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">
              <Plus className="mr-1 h-3.5 w-3.5" />新增料件
            </Button>
            <Button type="button" variant="outline" size="sm" data-testid="rlc-priority-button" onClick={() => setRlcPriorityOpen(true)} className="material-action-highlight h-9 border-primary/40 bg-primary/10 px-3 text-sm font-bold text-primary">RLC 優先順序</Button>
            <Button type="button" variant="outline" size="sm" data-testid="material-questions-button" onClick={() => setQuestionsOpen(true)} disabled={!user?.userId}
              title={questionsWaiting ? `問題收集：有 ${questionsWaiting} 個問題等你回覆；也可以在這裡提問、貼截圖並指定負責人` : "問題收集：提問、貼截圖或附檔，並指定一位負責人回覆"}
              className="h-9 border-[hsl(24_95%_58%/0.6)] bg-[hsl(24_95%_58%)] px-3 text-sm font-bold text-[hsl(222_47%_8%)] hover:bg-[hsl(24_95%_58%/0.85)] hover:text-[hsl(222_47%_8%)] disabled:opacity-50">
              <MessageSquareText className="mr-1 h-3.5 w-3.5" />問題收集{questionsWaiting > 0 && <strong className="ml-1" aria-label={`${questionsWaiting} 個等你回覆`}>{questionsWaiting.toLocaleString()}</strong>}
            </Button>
            <Button type="button" variant="outline" size="sm" data-testid="bom-compare-button" onClick={() => setBomCompareOpen(true)}
              title="把我的 OrCAD BOM 和 NV 給的 BOM 逐個位號對一次，列出規格、廠商料號、上件不一樣的地方；檔案只在這台電腦讀，不會上傳"
              className="h-9 border-[hsl(322_84%_62%/0.6)] bg-[hsl(322_84%_62%)] px-3 text-sm font-bold text-[hsl(222_47%_8%)] hover:bg-[hsl(322_84%_62%/0.85)] hover:text-[hsl(222_47%_8%)]">
              <ArrowLeftRight className="mr-1 h-3.5 w-3.5" />BOM COMPARE
            </Button>
            <Button type="button" variant="outline" size="sm" data-testid="material-guide-button" onClick={() => setGuideOpen(true)} className="material-guide-attention h-9 border-[hsl(var(--platform-violet)/0.6)] bg-[hsl(var(--platform-violet))] px-3 text-sm font-black text-primary-foreground hover:bg-[hsl(var(--platform-violet)/0.85)] hover:text-primary-foreground">
              <CircleHelp className="mr-1 h-3.5 w-3.5" />上傳說明
            </Button>
          </div>
        </div>

        {collaborationStatus !== "remote" && (
          <div className={cn("mt-2 rounded-lg border px-3 py-1.5 text-xs", collaborationStatusMeta.bannerClassName)}>
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                {collaborationStatus === "checking" || collaborationStatus === "reconnecting" ? (
                  <RotateCcw className="h-3.5 w-3.5 flex-none animate-spin" />
                ) : (
                  <TriangleAlert className="h-3.5 w-3.5 flex-none" />
                )}
                <p className="shrink-0 font-black">{collaborationStatusMeta.label}</p>
                <span className="text-current/60">/</span>
                <p className="min-w-0 truncate">{collaborationStatusMeta.bannerText}</p>
              </div>
              {collaborationStatus === "error" && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void retryBomSync(true)}
                  className="h-7 shrink-0 border-rose-300/35 bg-rose-400/10 px-2.5 text-xs text-rose-50 hover:bg-rose-400/20 hover:text-white"
                >
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" />重新連線
                </Button>
              )}
            </div>
          </div>
        )}

        <div data-material-zone="bom-workspace" className="mt-2 flex flex-wrap items-center gap-2 border-t border-cyan-300/15 pt-2">
          <span className="text-xs font-black uppercase tracking-[0.1em] text-cyan-100">BOM</span>
          <Select value={activeBomId} onValueChange={switchActiveBom}>
            <SelectTrigger aria-label="切換 BOM" className="h-8 w-full max-w-[30rem] flex-1 items-center border-cyan-300/35 bg-[#08111d] px-2.5 py-0 text-cyan-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.02)] sm:min-w-[18rem]">
              <span className="block min-w-0 truncate text-left text-[13px] font-bold leading-5 text-cyan-100">
                {activeWorkspaceProjectLabel && <span className="mr-1 font-semibold text-cyan-200/70">{activeWorkspaceProjectLabel} /</span>}
                {activeSeriesName}
                {activeVersionInfo && <span className="ml-1 text-xs font-semibold text-cyan-200/80">{activeVersionInfo.version.displayNumber}{isHistoricalVersion ? "（歷史）" : ""}</span>}
              </span>
            </SelectTrigger>
            <SelectContent className="border-cyan-400/25 bg-[#101a2d] text-slate-100">
              {bomSeriesGroups.filter((group) => group.workspaces.length > 0).map((group) => (
                <SelectGroup key={group.key}>
                  <SelectLabel className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wide text-cyan-200/80">
                    <span className="min-w-0 truncate">{group.label}</span>
                    {group.isActive && <span className="flex-none rounded-full border border-emerald-300/35 bg-emerald-400/15 px-1.5 text-[10px] font-black normal-case leading-4 tracking-normal text-emerald-100">目前專案</span>}
                  </SelectLabel>
                  {group.workspaces.map((series) => (
                    <SelectItem key={series.id} value={series.current.workspace.id}>
                      <span className="flex max-w-[28rem] items-center gap-2 text-left">
                        <span className="min-w-0 truncate font-semibold text-slate-100">{series.name}</span>
                        <span className="flex-none rounded-full border border-cyan-300/35 bg-cyan-400/15 px-1.5 text-[10px] font-black leading-4 text-cyan-100">{series.current.displayNumber}</span>
                        {workspaceHasTrackingActivity(series.current.workspace) && (
                          <span className="flex-none rounded-full border border-amber-300/35 bg-amber-400/16 px-1.5 text-[10px] font-black leading-4 text-amber-100">追蹤</span>
                        )}
                        <span className="flex-none text-xs text-slate-400">{series.recordCount.toLocaleString()} 筆 · {formatTimestamp(series.updatedAt)}</span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
              {isHistoricalVersion && activeVersionInfo && (
                <SelectGroup key="historical">
                  <SelectLabel className="text-[11px] font-black uppercase tracking-wide text-amber-200/80">檢視中的歷史版本</SelectLabel>
                  <SelectItem value={activeBomId}>
                    <span className="flex max-w-[28rem] items-center gap-2 text-left">
                      <span className="min-w-0 truncate font-semibold text-slate-100">{activeVersionInfo.series.name}</span>
                      <span className="flex-none rounded-full border border-amber-300/35 bg-amber-400/16 px-1.5 text-[10px] font-black leading-4 text-amber-100">{activeVersionInfo.version.displayNumber} 歷史</span>
                    </span>
                  </SelectItem>
                </SelectGroup>
              )}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-material-zone="page-progress"
            onClick={() => openBomPageTrackerDialog(activeWorkspace.id)}
            disabled={!canOpenBomPageTracker}
            title={canManageBomPageTracker ? "設定總頁數、目前頁與逐頁狀態" : "查看逐頁狀態、標題與備註"}
            className={cn(
              "material-action-highlight h-8 px-2.5 text-xs font-bold disabled:cursor-not-allowed disabled:border-slate-600 disabled:bg-slate-700/30 disabled:text-slate-500",
              activePageTrackerSummary.totalPages > 0
                ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-100 hover:bg-emerald-400/20 hover:text-emerald-50"
                : "border-slate-400/25 bg-slate-500/10 text-slate-300 hover:bg-slate-500/20 hover:text-slate-100",
            )}
          >
            <CircleCheck className="mr-1.5 h-3.5 w-3.5" />
            {activePageTrackerSummary.totalPages > 0
              ? `${activePageTrackerSummary.currentPage > 0 ? `第 ${activePageTrackerSummary.currentPage}/${activePageTrackerSummary.totalPages} 頁 · ` : ""}已完成 ${activePageTrackerSummary.completedPages}/${activePageTrackerSummary.totalPages} 頁${activePageTrackerSummary.missingPages > 0 ? ` · 缺料 ${activePageTrackerSummary.missingPages}` : ""}`
              : "頁數進度未設定"}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setBomManagerOpen(true)} disabled={!isCollaborativeReady} className="material-action-highlight h-8 border-violet-300/45 bg-violet-400/20 px-2.5 text-xs font-bold text-violet-50 hover:border-violet-200/70 hover:bg-violet-400/30 hover:text-white disabled:cursor-not-allowed disabled:border-violet-950/50 disabled:bg-violet-950/25 disabled:text-violet-100/50">
            <Layers3 className="mr-1.5 h-3.5 w-3.5" />BOM 管理
            <span className="ml-1.5 rounded-full border border-current/25 px-1.5 text-[10px] leading-4">{seriesList.length}</span>
          </Button>
          <Button type="button" variant="outline" size="sm" data-testid="material-circuit-changes" onClick={() => setCircuitChangesOpen(true)} disabled={!isCollaborativeReady} className="material-action-highlight h-8 gap-1.5 px-2.5 text-xs font-bold"><Pencil className="h-3.5 w-3.5" />線路修改</Button>
        </div>
      </header>}

      {isHistoricalVersion && activeVersionInfo && (
        <div data-testid="material-historical-banner" role="status" className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-amber-300/40 bg-amber-400/[0.09] px-3 py-2 text-sm text-amber-100">
          <History className="h-4 w-4 flex-none" aria-hidden="true" />
          <span className="min-w-0 flex-1">正在檢視「{activeVersionInfo.series.name}」{activeVersionInfo.version.displayNumber}（歷史版本，唯讀）；目前版本為 {activeVersionInfo.series.current.displayNumber}。料件與追蹤只能在目前版本修改。</span>
          <Button type="button" variant="outline" size="sm" onClick={() => switchActiveBom(activeVersionInfo.series.current.workspace.id)} className="h-9 border-amber-300/40 bg-amber-400/10 text-amber-50 hover:bg-amber-400/20 lg:h-8">回到目前版本 {activeVersionInfo.series.current.displayNumber}</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => {
            // Same pair as the version row's 比對 button: the older version on the 舊版 side.
            const pair = bomVersionComparePair(activeVersionInfo.series, activeVersionInfo.version);
            if (pair) setBomDiffRequest({ token: Date.now(), seriesId: activeVersionInfo.series.id, before: pair.before.workspace.id, after: pair.after.workspace.id });
            setBomManagerOpen(true);
          }} title={`比對 ${activeVersionInfo.version.displayNumber} 與目前版本 ${activeVersionInfo.series.current.displayNumber}`} className="h-9 text-amber-100 hover:bg-amber-400/15 lg:h-8">比對 {activeVersionInfo.series.current.displayNumber}</Button>
        </div>
      )}
      {remoteSyncFailed && (
        <div className="mt-2 flex flex-col gap-2 rounded-xl border border-amber-300/30 bg-amber-400/[0.09] px-3 py-2 sm:flex-row sm:items-center sm:justify-between" role="status" aria-live="polite">
          <div className="flex min-w-0 items-center gap-2">
            <TriangleAlert className="h-4 w-4 flex-none text-amber-300" />
            <p className="truncate text-sm font-bold text-amber-100">
              資料同步暫時中斷，系統正在背景重試
              <span className="ml-2 font-normal text-amber-100/70">
                正在填寫的內容會保留。
              </span>
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => { void loadLatestBomData(); }} disabled={isWorkspaceLoading} className="h-8 flex-none border-amber-300/35 bg-amber-300/12 text-xs text-amber-50 hover:bg-amber-300/20">
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />重試同步
          </Button>
        </div>
      )}

      {(isWorkspaceLoading || (isCompactLayout && exportingVisibleColumns)) && (
        <div className="mt-2 flex items-center gap-2 rounded-xl border border-info/30 bg-info/10 px-3 py-2 text-sm font-semibold text-info" role="status">
          <Loader2 aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />
          {exportSnapshotRequested ? "正在準備匯出報表…" : isWorkspaceLoading ? "正在載入 BOM 資料…" : "正在匯出顯示欄位…"}
        </div>
      )}

      <div ref={tableResultsRef} data-material-results="true" className={cn("mt-2 transition-opacity motion-reduce:transition-none", isWorkspaceLoading && "pointer-events-none opacity-35")} aria-busy={isWorkspaceLoading}>
        <div className="min-w-0">
      <section
        data-testid="material-table-card"
        data-realtime-connected={isBomRealtimeConnected ? "true" : "false"}
        className="overflow-hidden rounded-[14px] border border-[#2a526f] bg-[#0b1b2d]"
      >
        <h2 className="sr-only">料號總表</h2>

        <div data-testid="material-table-toolbar" className="hidden bg-[#0c1f33] px-3 py-2 lg:block">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[12rem] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cyan-300" />
              <Input
                value={searchDraft}
                onChange={(event) => {
                  const nextSearchDraft = event.target.value;
                  const normalizedQuery = nextSearchDraft.normalize("NFKC").replace(/\u3000/g, " ").trim();
                  setSearchDraft(nextSearchDraft);
                  startSearchTransition(() => {
                    setQuery(normalizedQuery);
                    setExpandedKey(null);
                    setPage(1);
                  });
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void applySearch();
                  }
                }}
                aria-label="搜尋料號"
                placeholder="搜尋主料／替代料：料名、REF DES、MPN、廠商、料號、Note"
                className="h-9 border-[#356985] bg-[#071522] pl-9 pr-9 text-sm text-slate-100 placeholder:text-[#a9c0d1] focus-visible:ring-cyan-400"
              />
              {isSearchPending && (
                <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-info motion-safe:animate-spin" role="status" aria-label="搜尋中" />
              )}
            </div>
            {activeFilterControls}
            {searchColumnControl}
            <div data-material-zone="summary-filters" className="flex items-center gap-1">
              <button type="button" onClick={clearFilters} aria-pressed={availability === "all" && !showMarkedOnly} className={cn("inline-flex h-9 items-center rounded-lg border px-2.5 text-xs font-black transition-colors", availability === "all" ? "border-sky-300/34 bg-sky-400/18 text-sky-50" : "border-slate-500/28 bg-slate-900/42 text-slate-200 hover:border-sky-300/20 hover:bg-sky-400/10 hover:text-sky-100")}>主料 <strong className="ml-1">{displayGroups.length.toLocaleString()}</strong></button>
              <button type="button" onClick={() => applyAvailabilityFilter("required")} aria-pressed={availability === "required"} className={cn("inline-flex h-9 items-center rounded-lg border px-2.5 text-xs font-black transition-colors", availability === "required" ? "border-amber-300/50 bg-amber-400/20 text-amber-50" : "border-amber-300/28 bg-amber-400/10 text-amber-100 hover:bg-amber-400/18 hover:text-amber-50")}>料號待補 <strong className="ml-1">{requiredApplicationCount.toLocaleString()}</strong></button>
            </div>
            <Select value={sortSelectValue} onValueChange={selectTableSort}>
              <SelectTrigger aria-label="排序" className="h-9 w-44 border-[#2a526f] bg-[#071522] text-xs text-slate-200" title={sortLabel}>
                <SelectValue>{sortLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent className="border-cyan-400/15 bg-[#0d1727] text-slate-100">
                {sortSelectItems}
              </SelectContent>
            </Select>
            {tableSettingsControl}
            <Button type="button" variant="outline" size="sm" data-testid="material-export-visible" className="material-action-highlight h-9 gap-1.5 px-2.5 text-xs" disabled={exportingVisibleColumns || !isFullDatasetLoaded || isWorkspaceLoading || isSearchPending} aria-busy={exportingVisibleColumns || undefined} onClick={() => void exportVisibleColumns()} title="依目前顯示欄位與順序匯出所有符合篩選的廠商明細，不受分頁限制；狀態欄匯出文字">
              {exportingVisibleColumns ? <Loader2 aria-hidden="true" className="h-3.5 w-3.5 motion-safe:animate-spin" /> : <Download aria-hidden="true" className="h-3.5 w-3.5" />}
              {exportingVisibleColumns ? "匯出中…" : "匯出顯示欄位"}
            </Button>
            <Button type="button" variant="outline" size="sm" data-testid="material-personal-marks-filter" className="material-personal-marks-button h-9 gap-1.5 px-2.5 text-xs" aria-label={`我的標記（${markedGroupCount}）`} aria-pressed={showMarkedOnly} disabled={!personalMarks.ready} onClick={() => setShowMarkedOnly(value => !value)} title="只顯示目前帳號勾選的料件，其他使用者看不到這些標記"><Star className={cn("h-3.5 w-3.5", showMarkedOnly && "fill-current")} />我的標記 <span className="material-mark-count">{markedGroupCount}</span></Button>
            <span className="material-toolbar-count">
              {isPreviewDataset
                ? <>先顯示 <strong className="text-cyan-200">{visibleGroupRows.length.toLocaleString()}</strong> 個主料，完整清單同步中</>
                : <>顯示 <strong className="text-cyan-200">{filteredGroups.length.toLocaleString()}</strong> / {displayGroups.length.toLocaleString()} 個主料 · {dataset.stats.totalRecords.toLocaleString()} 筆廠商明細</>}
            </span>
          </div>
        </div>
        {personalMarks.error && <div role="alert" className="flex items-center gap-2 px-2 py-1 text-xs text-amber-200">{personalMarks.error}<Button type="button" variant="outline" size="sm" onClick={personalMarks.reload} disabled={personalMarks.pendingKeys.size > 0}>重試個人標記</Button></div>}

        {isCompactLayout && mobileView === "cards" && <div className="material-mobile-list" data-testid="material-mobile-cards">
          <h2 className="sr-only">手機料件清單，點料號查看完整資料</h2>
          {visibleGroupRows.map(({ group, primaryAlternative, virtualAlternativeRecord, secondaryAlternatives, searchAlternativeCount }) => {
            const expanded = expandedKey === group.key;
            const mainRecord = primaryAlternative ?? group.primaryRecord;
            const isMarked = getMaterialMarkKeys(group).some(key => personalMarks.keys.has(key));
            const mustApply = group.requiresApplication;
            const availableAlternativeCount = secondaryAlternatives.filter((record) => record.isPreferred && !record.isRisk).length;
            const mainRisk = group.locations.some(location => location.primaryRecord.isRisk);
            const openMobileRecord = (record: MaterialRecord, mode: EditorMode) => { setExpandedKey(null); openRecord(record, mode); };
            const openMobileTracking = (record: MaterialRecord) => { setExpandedKey(null); openTrackingDialog(record); };
            const openMobileDetails = (record: MaterialRecord) => { setExpandedKey(null); rowActions.openDetails(record); };
            const openMobileCreate = (location: MaterialGroup) => { setExpandedKey(null); openCreate(location); };
            return <div key={`${group.key}:${mainRecord.id}`}>
              <MaterialMobileListRow
                recordId={mainRecord.id}
                virtualNumber={(virtualAlternativeRecord ?? mainRecord).virtualAlternative ?? ""}
                physicalNumber={mainRecord.partNumber ?? ""}
                showVirtual={columnVisibility.virtual}
                showPhysical={columnVisibility.physical}
                manufacturer={mainRecord.manufacturer || ""}
                showManufacturer={columnVisibility.manufacturer}
                status={getTrackingStatusDisplayLabel(getTrackingWorkflowStatus(mainRecord))}
                statusTone={materialTrackingStatusPresentation(getTrackingWorkflowStatus(mainRecord)).text}
                marked={isMarked}
                markDisabled={!personalMarks.ready || getMaterialMarkKeys(group).some(key => personalMarks.pendingKeys.has(key))}
                name={group.name || mainRecord.name || "未命名料件"}
                onToggleMarked={() => toggleMarkedGroup(group.key)}
                onOpen={() => toggleExpanded(group.key)}
                onTracking={() => openTrackingDialog(mainRecord)}
              />
              <Drawer open={expanded} onOpenChange={open => { if (!open) setExpandedKey(null); }} shouldScaleBackground={false}>
                <DrawerContent className="material-mobile-detail-sheet" data-testid="material-mobile-detail" onCloseAutoFocus={event => { if (editorOpen) event.preventDefault(); }}>
                  <DrawerHeader className="material-mobile-detail-heading flex">
                    <div><DrawerTitle>料件詳情</DrawerTitle><DrawerDescription>{group.displayRef || group.name || mainRecord.name}</DrawerDescription></div>
                    <DrawerClose asChild><Button variant="ghost" className="h-11 w-11 shrink-0 p-0" aria-label="關閉料件詳情"><X className="h-5 w-5" /></Button></DrawerClose>
                  </DrawerHeader>
                  <div className="material-mobile-detail-body">
                  <button type="button" onClick={() => openMobileRecord(mainRecord, "view")} className="min-w-0 flex-1 text-left">
                    <p className="line-clamp-2 break-words text-[.9375rem] font-semibold leading-[1.4] text-foreground">{group.name || mainRecord.name || "未命名料件"}</p>
                    <p className="mt-1 truncate text-[.8125rem] text-muted-foreground">{getDisplayMpn(mainRecord) || "尚未填寫 MPN"} · <span>{mainRecord.manufacturer || "未指定廠商"}</span></p>
                    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><PartUsageSummary records={group.locations.map(location => location.primaryRecord)} /><span className="inline-flex min-w-0 items-center gap-1"><span className="text-xs text-slate-500">phase out</span><PhaseOutStatus record={mainRecord} /></span></div>
                  </button>
                <div className="material-mobile-summary">
                  <MaterialApplicationExemptionBadge record={mainRecord} />
                  <Button type="button" variant="outline" onClick={() => openMobileTracking(mainRecord)} aria-label={`查看 ${getDisplayMpn(mainRecord)} 的追蹤紀錄`} className={cn("h-11 shrink-0 rounded-md px-3 text-xs font-semibold", materialTrackingStatusTone(getTrackingWorkflowStatus(mainRecord)))}>{getTrackingStatusDisplayLabel(getTrackingWorkflowStatus(mainRecord))}</Button>
                  <span className={cn("min-w-0 text-xs", mainRisk ? "text-destructive" : mustApply ? "text-warning" : "text-muted-foreground")}>{mainRisk ? "料況需確認" : mustApply ? "未提供虛擬／實體料號" : mainRecord.sourcingStatus || "供應／核准狀態未提供"}</span>
                </div>
                <div className="material-mobile-reference">
                  <span className="min-w-0 flex-1 truncate" title={group.displayRef}>{group.locations.length > 1 ? `${group.locations.length} 個位置 · 用量 ${group.qty}` : `REF ${group.displayRef || "-"}`}</span>
                  {secondaryAlternatives.some(record => record.isRisk) && <span className="shrink-0 text-xs text-warning">替代料含風險</span>}
                  <span className="shrink-0">{searchAlternativeCount ? `命中替代料 ${searchAlternativeCount} 筆` : `替代 ${availableAlternativeCount}/${secondaryAlternatives.length}`}</span>
                </div>

                <details className="material-mobile-note border-b border-border px-3">
                  <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-xs text-muted-foreground"><span className="font-semibold">Note</span><span className="min-w-0 flex-1 truncate">{mainRecord.note || "新增 Note"}</span><ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /></summary>
                  <div className="pb-3">
                  <MaterialNoteCell
                    compact
                    key={`${user?.userId}:${activeWorkspace.id}:${mainRecord.id}`}
                    disabled={!canEditNote}
                    onSave={rowActions.saveNote}
                    record={mainRecord}
                  />
                  </div>
                </details>

                  <div className="space-y-2 border-b border-cyan-200/10 bg-[#071522] p-2.5">
                    <div className="grid grid-cols-2 gap-2" data-testid="material-mobile-record-actions">
                      <Button type="button" variant="outline" disabled={!canEdit || !isCollaborativeReady || !isFullDatasetLoaded} onClick={() => openMobileRecord(mainRecord, "edit")} className="h-11"><Pencil className="mr-1.5 h-4 w-4" />修改這筆</Button>
                      <Button type="button" variant="outline" disabled={!canEdit || !isCollaborativeReady || !isFullDatasetLoaded} onClick={() => openMobileCreate(group)} className="h-11"><Plus className="mr-1.5 h-4 w-4" />新增替代料</Button>
                      <Button type="button" variant="outline" disabled={!getDisplayMpn(mainRecord)} onClick={() => rowActions.copy(getDisplayMpn(mainRecord))} className="h-11"><Copy className="mr-1.5 h-4 w-4" />複製 MPN</Button>
                      <Button type="button" variant="outline" onClick={() => rowActions.copy(mainRecord.refDes || group.displayRef)} className="h-11"><Copy className="mr-1.5 h-4 w-4" />複製 REF DES</Button>
                      {getMaterialSpecDocuments(mainRecord).length > 0 && <Button type="button" variant="outline" onClick={() => rowActions.openSpec(mainRecord)} className="col-span-2 h-11"><Paperclip className="mr-1.5 h-4 w-4" />SPEC 文件（{getMaterialSpecDocuments(mainRecord).length}）</Button>}
                    </div>
                    {group.locations.map(location => <section key={location.key} className="space-y-2 rounded-xl border border-border p-2" data-testid="material-mobile-location">
                    <button type="button" className="flex min-h-11 w-full flex-col items-start text-left" onClick={() => openMobileRecord(location.primaryRecord, "view")}><strong className="break-words text-sm text-foreground">位置：{location.displayRef} · 用量 {location.qty}</strong><span className="text-xs text-muted-foreground">{location.assemblyName || location.sectionName}</span></button>
                    <Button type="button" variant="outline" className="h-11" disabled={!canEdit || !isCollaborativeReady || !isFullDatasetLoaded} onClick={() => openMobileCreate(location)}><Plus className="mr-1 h-4 w-4" />新增替代料</Button>
                    {getSortedAlternatives(location).length > 1 ? getSortedAlternatives(location).slice(1).map((record) => (
                      <div key={record.id} style={{ backgroundColor: blendWithSurface(record.isPreferred && !record.isRisk ? activeTableColorTheme.alternative : activeTableColorTheme.secondary, 0.2) }} className="rounded-xl border border-violet-300/15 p-2">
                        <button type="button" onClick={() => openMobileRecord(record, "view")} className="flex w-full items-center gap-3 px-1 pb-2 text-left">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-300/15 text-xs font-black text-violet-100">ALT</span>
                          <span className="min-w-0 flex-1"><strong className="block truncate text-sm text-white">{getDisplayMpn(record) || "未填 MPN"}</strong><span className="block truncate text-xs text-slate-400">{record.manufacturer || "未指定廠商"}</span><PartUsageSummary records={[record]} /></span>
                          <MaterialApplicationExemptionBadge record={record} />
                          <ChevronRight className="h-4 w-4 text-violet-200" />
                        </button>
                        <div className="mb-2 [&>button]:min-h-11"><TrackingHistoryCell record={record} onOpen={openMobileTracking} onEdit={openMobileDetails} embedded /></div>
                        <MaterialNoteCell key={`${user?.userId}:${activeWorkspace.id}:${record.id}`} compact disabled={!canEditNote} onSave={rowActions.saveNote} record={record} />
                      </div>
                    )) : <p className="rounded-lg border border-dashed border-slate-600/50 px-3 py-2 text-xs text-slate-400">目前沒有替代料</p>}
                    </section>)}
                  </div>

                  </div>
                </DrawerContent>
              </Drawer>
            </div>;
          })}
          {visibleGroupRows.length === 0 && <div className="material-mobile-empty">
            <div className="material-mobile-empty-fields"><span>虛擬料號</span><span>實體料號</span><span>狀態</span></div>
            <p>目前篩選條件沒有符合的料件</p>
          </div>}
        </div>}

        {(!isCompactLayout || mobileView === "table") && <div className="border-t border-[#2a526f]">
        <MaterialTableScroll>
          <table className="material-table-crosshair table-fixed border-collapse text-[13px]" style={{ ...buildMaterialCrosshairStyle(activeTableColorTheme.crosshair), width: `max(100%, ${tableWidth}px)`, minWidth: tableWidth }} onPointerOver={event => markMaterialCrosshair(event.currentTarget, event.target)} onPointerLeave={event => clearMaterialCrosshair(event.currentTarget)} onFocusCapture={event => markMaterialCrosshair(event.currentTarget, event.target)} onBlurCapture={event => { if (!event.currentTarget.matches(":hover") && !event.currentTarget.contains(event.relatedTarget as Node | null)) clearMaterialCrosshair(event.currentTarget); }}>
            <thead className="sticky top-0 z-20">
              <tr className="bg-[#0d2137] text-left text-[13px] font-bold text-white">
                <th className="w-[84px] border-r border-white/20 px-2 text-center" scope="col">個人標記</th>
                {MATERIAL_TABLE_COLUMNS.map((column, columnIndex) => columnVisibility[column.key] && (
                  <ResizableHeader
                    key={column.key}
                    columnKey={column.key}
                    columnLabel={column.label}
                    width={columnWidths[columnIndex]}
                    minWidth={MIN_COLUMN_WIDTHS[columnIndex]}
                    maxWidth={MAX_COLUMN_WIDTHS[columnIndex]}
                    sortDirection={columnSort && columnSort.key === MATERIAL_COLUMN_FILTER_KEYS[column.key] ? columnSort.direction : undefined}
                    onResize={(width) => resizeColumn(columnIndex, width)}
                    onHide={column.locked ? undefined : () => setHiddenColumns(current => normalizeHiddenMaterialColumns([...current, column.key]))}
                    onOpenColumnSettings={() => setTableSettingsOpen(true)}
                  >
                    <span
                      data-testid={column.key === "actions" ? "material-data-update-header" : undefined}
                      className="block truncate"
                      title={MATERIAL_TABLE_COLUMN_HELP[column.key]}
                    >
                      {column.label}
                    </span>
                  </ResizableHeader>
                ))}
              </tr>
              {/* Second header row mirrors row 5 of the CE workbook: the Chinese meaning, or the column filter where one exists. */}
              <tr className="bg-[#10263a] text-slate-100">
                <th className="border-r border-white/20 p-1.5 text-center text-xs font-normal text-muted-foreground">僅本人</th>
                {MATERIAL_TABLE_COLUMNS.map((column) => {
                  if (!columnVisibility[column.key]) return null;
                  const filterKey = MATERIAL_COLUMN_FILTER_KEYS[column.key];
                  if (filterKey) {
                    return (
                      <th key={column.key} data-material-column={column.key} className="border-r border-white/20 p-1.5">
                        <ExcelFilterPopover
                          filterKey={filterKey}
                          getOptions={getColumnFilterOptions}
                          label={column.key === "actions" ? "狀態追蹤" : column.label}
                          selectedValues={columnFilters[filterKey]}
                          onSelectedValuesChange={(values) => setColumnFilters((current) => ({ ...current, [filterKey]: values }))}
                          activeSort={columnSort}
                          onSortChange={setColumnSort}
                        />
                      </th>
                    );
                  }
                  const meaning = MATERIAL_TABLE_COLUMN_MEANING[column.key] ?? "";
                  return (
                    <th key={column.key} className="border-r border-white/20 p-1.5">
                      <div className="flex h-8 items-center justify-center truncate px-1 text-[10px] font-normal leading-4 text-slate-500" title={meaning || undefined}>
                        {meaning || "—"}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            {visibleGroupRows.map((row, rowIndex) => {
              const editingNames = Array.from(new Set(
                row.group.records.flatMap((record) => editorsByRecordId.get(record.id) ?? []),
              )).join("、");
              const latestRecordUpdate = row.group.records
                .map((record) => activeWorkspace.recordMeta?.[record.id]?.updatedAt)
                .filter((value): value is string => Boolean(value))
                .sort((left, right) => new Date(right).getTime() - new Date(left).getTime())[0] ?? "";
              const latestUpdater = row.trackingRecord ? getLatestTrackingEntry(row.trackingRecord)?.createdBy ?? "" : "";

              return (
                <MaterialGroupRow
                  key={`${user?.userId}:${activeWorkspace.id}:${row.group.key}`}
                  row={row}
                  itemValue={getGroupItemValue(row.group, (page - 1) * pageSize + rowIndex + 1)}
                  expanded={expandedKey === row.group.key}
                  locatedRecordId={locatedBomCandidate?.id}
                  editingNames={editingNames}
                  latestRecordUpdate={latestRecordUpdate}
                  latestUpdater={latestUpdater}
                  colorTheme={activeTableColorTheme}
                  columns={columnVisibility}
                  canEditNote={canEditNote}
                  markedLocationIds={JSON.stringify(row.locations.filter(location => getMaterialMarkKeys(location).some(key => personalMarks.keys.has(key))).map(location => location.primaryRecord.id))}
                  markDisabled={!personalMarks.ready || getMaterialMarkKeys(row.group).some(key => personalMarks.pendingKeys.has(key))}
                  actions={rowActions}
                />
              );
            })}
            {visibleGroupRows.length === 0 && (
              <tbody>
                <tr>
                  <td colSpan={visibleColumnCount} className="p-0"><div className="material-table-empty px-6 py-8 text-center text-sm font-bold text-slate-300">目前篩選條件沒有符合的料件</div></td>
                </tr>
              </tbody>
            )}
          </table>
        </MaterialTableScroll>

        </div>}
        <div data-testid="material-pagination" className="flex flex-wrap items-center justify-between gap-2 border-t border-blue-400/15 bg-[#101d33] px-3 py-2 lg:py-1.5 lg:pr-28">
          <div className="flex items-center gap-2 text-xs text-slate-400"><span>每頁</span><Select value={String(pageSize)} onValueChange={(value) => setPageSize(Number(value))}><SelectTrigger aria-label="每頁筆數" className="h-11 w-24 border-blue-400/20 bg-[#0b1527] text-xs text-slate-200 lg:h-8"><SelectValue /></SelectTrigger><SelectContent className="border-blue-400/25 bg-[#101a2d] text-slate-100">{PAGE_SIZE_OPTIONS.map((size) => <SelectItem key={size} value={String(size)}>{size} 列</SelectItem>)}</SelectContent></Select><span>第 {page} / {totalPages} 頁</span></div>
          <div className="flex items-center gap-1.5"><Button type="button" variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((current) => Math.max(1, current - 1))} className="h-11 border-blue-400/20 bg-[#0b1527] px-2.5 text-xs text-slate-300 lg:h-8"><ChevronLeft className="mr-1 h-3.5 w-3.5" />上一頁</Button><Button type="button" variant="outline" size="sm" disabled={page === totalPages} onClick={() => setPage((current) => Math.min(totalPages, current + 1))} className="h-11 border-blue-400/20 bg-[#0b1527] px-2.5 text-xs text-slate-300 lg:h-8">下一頁<ChevronRight className="ml-1 h-3.5 w-3.5" /></Button></div>
        </div>
      </section>
        </div>
      </div>
    </div>
  );
}
import { isValidBomUsage } from "@/lib/inputValidation";

