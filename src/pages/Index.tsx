import { useModuleNavigation } from "@/hooks/useModuleNavigation";
import { ModuleLoadRecovery } from "@/components/common/ModuleLoadRecovery";
import { recoverableLazy } from "@/components/common/recoverableLazy";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  Bell,
  Boxes,
  Camera,
  CircuitBoard,
  ClipboardList,
  FileText,
  FolderUp,
  GitCompareArrows,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MessageSquareText,
  ServerCog,
  ShieldCheck,
  Target,
  UsersRound,
  Wrench,
} from "lucide-react";

import { useUser } from "@/components/auth/UserContext";
import { PersonalProfileDialog } from "@/components/account/PersonalProfileDialog";
import { OwnCredentialsDialog } from "@/components/account/OwnCredentialsDialog";
import { CollaborationCenter } from "@/components/collaboration/CollaborationCenter";
import { UpdateIndicator } from "@/components/common/UpdateIndicator";
import { WorkspaceRuntimeBoundary } from "@/components/common/WorkspaceRuntimeBoundary";
import { MainWorkspaceHeader, type WorkspaceMenuItem } from "@/components/layout/MainWorkspaceHeader";
import { MobileWorkspaceDock } from "@/components/layout/MobileWorkspaceDock";
import { PermissionGuard } from "@/components/layout/PermissionGuard";
import { Sidebar } from "@/components/layout/Sidebar";
import { WorkspaceEntrance } from "@/components/layout/WorkspaceEntrance";
import { WorkspaceAccessNotice } from "@/components/layout/WorkspaceAccessNotice";
import { Button } from "@/components/ui/button";
import { LoadingStatus } from "@/components/ui/loading-status";
import { MaintenanceLoading as MaintenanceLoadingStatus } from "@/components/maintenance/MaintenanceFeedback";
import "@/components/maintenance/maintenanceShell.css";
import "@/components/maintenance/maintenancePalette.css";
import { ProjectScopeBar } from "@/components/test-projects/ProjectScopeBar";
import { useTestProject } from "@/components/test-projects/TestProjectProvider";
import { useIsCompactLayout } from "@/hooks/use-mobile";
import { usePermissions } from "@/hooks/usePermissions";
import { useUnifiedData } from "@/hooks/useUnifiedData";
import { useUserPresence } from "@/hooks/useUserPresence";
import { cn } from "@/lib/utils";
import { requestCodePreload, scheduleIdleLoads } from "@/lib/idlePreload";
import { MyAssessmentBackupsDialog } from "@/components/performance/MyAssessmentBackupsDialog";

const AdminPanel = recoverableLazy(() =>
  import("@/components/admin/AdminPanel").then((module) => ({ default: module.AdminPanel }))
);
const ApiChatWorkspacePage = recoverableLazy(() =>
  import("@/components/api-management/ApiChatWorkspacePage").then((module) => ({
    default: module.ApiChatWorkspacePage,
  }))
);
const ComparisonWorkspace = recoverableLazy(() =>
  import("@/components/comparison/ComparisonWorkspace")
);
const DeploymentPlanningCenter = recoverableLazy(() =>
  import("@/components/data-center/DeploymentPlanningCenter").then((module) => ({
    default: module.DeploymentPlanningCenter,
  }))
);
const Dashboard = recoverableLazy(() =>
  import("@/components/maintenance/MaintenanceDashboard").then((module) => ({ default: module.MaintenanceDashboard }))
);
const IssueTracker = recoverableLazy(() =>
  import("@/components/maintenance/MaintenanceWorkspace").then((module) => ({
    default: module.MaintenanceWorkspace,
  }))
);
const loadMaterialRequestPage = () => import("@/components/material-requests/MaterialRequestPage");
const MaterialRequestPage = recoverableLazy(() =>
  loadMaterialRequestPage().then((module) => ({
    default: module.MaterialRequestPage,
  }))
);
const PcbDesignerWorkspace = recoverableLazy(() =>
  import("@/components/pcb-designer/PcbDesignerWorkspace").then((module) => ({
    default: module.PcbDesignerWorkspace,
  }))
);
const PerformanceAppraisalPage = recoverableLazy(() =>
  import("@/components/performance/PerformanceAppraisalPage").then((module) => ({
    default: module.PerformanceAppraisalPage,
  }))
);
const FlowInfo = recoverableLazy(() =>
  import("@/components/maintenance/MaintenanceHistory").then((module) => ({ default: module.MaintenanceHistory }))
);
const TestTracker = recoverableLazy(() =>
  import("@/components/maintenance/MaintenanceHistory").then((module) => ({
    default: module.MaintenanceHistory,
  }))
);
const TestPlanWorkspace = recoverableLazy(() =>
  import("@/components/test-plan/TestPlanWorkspace").then((module) => ({
    default: module.TestPlanWorkspace,
  }))
);
const ToolsManagement = recoverableLazy(() =>
  import("@/components/tools/ToolsManagement").then((module) => ({
    default: module.ToolsManagement,
  }))
);

type WorkspaceId =
  | "station-status"
  | "file-uploads"
  | "comparison"
  | "material-requests"
  | "data-center"
  | "pcb-designer"
  | "user-management"
  | "ai-chat"
  | "performance";

type StationModuleId =
  | "dashboard"
  | "test-tracker"
  | "flow-info"
  | "issues"
  | "tools";

type AdminModuleId = "users" | "collaboration" | "api-management";

const stationModuleItems: Array<{
  id: StationModuleId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "issues", label: "故障清單", icon: AlertTriangle },
  { id: "dashboard", label: "問題儀表板", icon: LayoutDashboard },
  { id: "tools", label: "工具與資產", icon: Wrench },
  { id: "test-tracker", label: "舊測試紀錄", icon: ClipboardList },
];

const moduleWorkspaceMap: Record<string, WorkspaceId> = {
  dashboard: "station-status",
  "test-tracker": "station-status",
  "flow-info": "station-status",
  monitor: "station-status",
  issues: "station-status",
  tools: "station-status",
  "test-plan": "file-uploads",
  "file-uploads": "file-uploads",
  "comparison": "comparison",
  users: "user-management",
  collaboration: "user-management",
  "api-management": "user-management",
  "material-requests": "material-requests",
  data: "data-center",
  "data-center": "data-center",
  "pcb-designer": "pcb-designer",
  "ai-chat": "ai-chat",
  performance: "performance",
};

const MODULE_QUERY_KEYS = [
  "attention",
  "assetView",
  "bomDiff",
  "bomBefore",
  "bomAfter",
  "bomDiffLost",
  "bomLocate",
  "bomLocateBom",
  "bomLocateBack",
  "comparisonTab",
  "compareSearch",
  "compareReviewSearch",
  "compareKey",
  "compareGroup",
  "compareRun",
  "compareRule",
  "compareDisposition",
  "compareRevisionStatus",
  "compareStatus",
  "compareOwner",
  "compareSeverity",
  "compareCategory",
  "comparePage",
  "feedbackSearch",
  "feedbackStatus",
  "feedbackOwner",
  "feedbackCategory",
  "feedbackSource",
  "engineer",
  "excludeStatus",
  "flowVersion",
  "flowView",
  "issueSearch",
  "issueStation",
  "issueStatus",
  "issuePriority",
  "issueOwner",
  "issueFollowUp",
  "faultQuery",
  "faultStatus",
  "faultOwner",
  "faultCategory",
  "faultMachine",
  "librarySearch",
  "librarySigned",
  "openIssue",
  "pcbQ",
  "pcbStatus",
  "pcbOwner",
  "pcbSort",
  "sort",
  "station",
  "status",
  "system",
  "trackerSearch",
  "trackerView",
];

function pushWorkspaceLocation(
  workspace: WorkspaceId | null,
  module?: string,
  params?: Record<string, string>
) {
  if (typeof window === "undefined") return true;
  if (!window.dispatchEvent(new Event("workspace-before-navigate", { cancelable: true }))) return false;
  const url = new URL(window.location.href);
  MODULE_QUERY_KEYS.forEach((key) => url.searchParams.delete(key));

  if (workspace) url.searchParams.set("workspace", workspace);
  else url.searchParams.delete("workspace");

  if (module) url.searchParams.set("module", module);
  else url.searchParams.delete("module");

  Object.entries(params ?? {}).forEach(([key, value]) => {
    if (value) url.searchParams.set(key, value);
  });
  pushWorkspaceHistory(url);
  return true;
}

function getRoleLabel(role?: string) {
  switch (role) {
    case "super_admin":
      return "超級管理員";
    case "admin":
      return "管理員";
    default:
      return "一般使用者";
  }
}

function getInitialWorkspace(search?: string): WorkspaceId | null {
  if (typeof window === "undefined") {
    return null;
  }

  const params = new URLSearchParams(search ?? window.location.search);
  const workspace = params.get("workspace");
  const module = params.get("module");

  // Existing shared links keep opening the same files after moving the page.
  if (module === "test-plan" || workspace === "file-uploads") return "file-uploads";
  if (module === "comparison") return "comparison";

  if (module === "users" || module === "collaboration" || module === "api-management") {
    return "user-management";
  }

  if (module === "ai-chat") {
    return "ai-chat";
  }

  if (module === "monitor" || stationModuleItems.some((item) => item.id === module)) {
    return "station-status";
  }

  if (
    workspace === "station-status" ||
    workspace === "comparison" ||
    workspace === "material-requests" ||
    workspace === "data-center" ||
    workspace === "pcb-designer" ||
    workspace === "user-management" ||
    workspace === "ai-chat" ||
    workspace === "performance"
  ) {
    return workspace;
  }

  return null;
}

function getInitialStationModule(search?: string): StationModuleId {
  if (typeof window === "undefined") {
    return "issues";
  }

  const value = new URLSearchParams(search ?? window.location.search).get("module");
  if (
    value === "dashboard" ||
    value === "test-tracker" ||
    value === "flow-info" ||
    value === "issues" ||
    value === "tools"
  ) {
    return value;
  }

  if (value === "monitor") return "test-tracker";

  return "issues";
}

function getInitialAdminModule(): AdminModuleId {
  if (typeof window === "undefined") {
    return "users";
  }

  const value = new URLSearchParams(window.location.search).get("module");
  if (value === "users" || value === "collaboration" || value === "api-management") {
    return value;
  }

  return "users";
}

function preloadWorkspace(workspace: WorkspaceId | null, module?: string) {
  switch (workspace) {
    case "file-uploads": return TestPlanWorkspace.preload();
    case "comparison": return ComparisonWorkspace.preload();
    case "material-requests": return MaterialRequestPage.preload();
    case "data-center": return DeploymentPlanningCenter.preload();
    case "pcb-designer": return PcbDesignerWorkspace.preload();
    case "user-management": return AdminPanel.preload();
    case "ai-chat": return ApiChatWorkspacePage.preload();
    case "performance": return PerformanceAppraisalPage.preload();
    case "station-status":
      switch (module) {
        case "dashboard": return Dashboard.preload();
        case "test-tracker": return TestTracker.preload();
        case "flow-info": return FlowInfo.preload();
        case "tools": return ToolsManagement.preload();
        default: return IssueTracker.preload();
      }
    default: return Promise.resolve();
  }
}

/**
 * Starts loading the workspace named in the URL as soon as this page's code is in, before it renders. Rendering a
 * workspace still waits for the permission check (PermissionGuard); its code is a public file and need not.
 */
export function prepareInitialWorkspace() {
  void preloadWorkspace(getInitialWorkspace(), getInitialStationModule()).catch(() => undefined);
}

const Index = () => {
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceId | null>(
    getInitialWorkspace
  );
  const [activeStationModule, setActiveStationModule] = useState<StationModuleId>(
    getInitialStationModule
  );
  const [activeAdminModule, setActiveAdminModule] = useState<AdminModuleId>(
    getInitialAdminModule
  );
  const { navigate: navigateModule, cancel: cancelModuleNavigation, pending: navigationPending, retry: navigationRetry } = useModuleNavigation();
  const [historyRetry, setHistoryRetry] = useState<(() => void) | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [profileDialogOpen, setProfileDialogOpen] = useState(false);
  const [credentialsDialogOpen, setCredentialsDialogOpen] = useState(false);
  const [assessmentBackupsOpen, setAssessmentBackupsOpen] = useState(false);
  const stationMainRef = useRef<HTMLElement | null>(null);

  const { logout, user } = useUser();
  const { updateCurrentModule } = useUserPresence();
  const { activeProjectId, isSwitchingProject } = useTestProject();
  // Watches only: the test rows load when a page that shows them opens, not with every workspace.
  const { isUpdating } = useUnifiedData({ demand: false });
  const { canViewModule, loading: permissionsLoading, loadFailed: permissionsFailed, reloadPermissions } = usePermissions();
  const isCompactLayout = useIsCompactLayout();
  const isDemoMode =
    import.meta.env.DEV &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("demo") === "admin";

  // A workspace's code is imported when it is selected. A timer preload that imported the BOM page once competed with
  // the active workspace's first render; the background preload further down only downloads, and only when idle.

  const workspaceCatalog = useMemo(
    () => [
      {
        id: "station-status" as const,
        label: "維修中心",
        description: "快速報修、共同處理與交接，集中查看故障歷史、反覆問題與工具資產。",
        icon: LayoutDashboard,
        visible: stationModuleItems.some((item) => canViewModule(item.id)),
      },
      {
        id: "file-uploads" as const,
        label: "檔案上傳",
        description: "集中上傳、分類與共享工程檔案，管理資料夾並預覽文件、試算表與圖檔。",
        icon: FolderUp,
        visible: canViewModule("test-plan"),
      },
      {
        id: "comparison" as const,
        label: "比對系統",
        description: "比較 A／B 版 netlist、BOM 與線路圖，追蹤差異、DRC、Power Tree 與 I²C 檢查結果。",
        icon: GitCompareArrows,
        visible: canViewModule("ai-chat"),
      },
      {
        id: "material-requests" as const,
        label: "料號申請",
        description: "查詢與維護 BOM 主料、替代料及申請狀態，支援圖片追蹤、多人協作與 Excel／HTML 主管報表。",
        icon: Boxes,
        visible: canViewModule("material-requests"),
      },
      {
        id: "data-center" as const,
        label: "Data-center",
        description: "在 3D 數位孿生場景配置不同廠牌機櫃與 L10，檢視冷熱通道、電力、溫度、負載與網路資源。",
        icon: ServerCog,
        visible: canViewModule("data"),
      },
      {
        id: "pcb-designer" as const,
        label: "PCB Designer",
        description: "建立 PCB 專案、管理元件庫，並在同一工作區完成板框、元件配置與設計規則檢查。",
        icon: CircuitBoard,
        visible: canViewModule("pcb-designer"),
      },
      {
        id: "user-management" as const,
        label: "後台管理",
        description: "配置人員帳號、角色與各工作區的檢視／管理權限，並維護 AI 服務商、API 金鑰與系統存取狀態。",
        icon: ShieldCheck,
        visible:
          canViewModule("users") ||
          canViewModule("collaboration") ||
          canViewModule("api-management"),
      },
      {
        id: "ai-chat" as const,
        label: "AI 問答",
        description: "上傳或貼上 PDF、Office、圖片與長文字，透過多家 AI 模型查詢、比較和整理，並用共享提示詞快速執行常用任務。",
        icon: MessageSquareText,
        visible: canViewModule("ai-chat"),
      },
      {
        id: "performance" as const,
        label: "績效考核系統",
        description: "以考核週期管理目標、進度、主管回饋與評分，讓團隊清楚掌握本期工作與下一步。",
        icon: Target,
        visible: canViewModule("performance"),
      },
    ],
    [canViewModule]
  );

  const workspaceItems = useMemo(
    () => [
      { id: "workspace-home", label: "首頁" },
      ...workspaceCatalog
        .filter((item) => item.visible)
        .map(({ id, label }) => ({ id, label })),
    ],
    [workspaceCatalog]
  );

  // Keep the authorized catalog for route validation; account settings use
  // the account menu rather than the daily-work navigation.
  const workspaceNavigationItems = useMemo(
    () => workspaceItems.filter((item) => item.id !== "user-management"),
    [workspaceItems]
  );
  const canOpenAdminWorkspace = workspaceItems.some((item) => item.id === "user-management");

  const entranceItems = useMemo(
    () =>
      workspaceCatalog
        .filter((item) => item.visible && item.id !== "user-management")
        .map(({ id, label, description, icon }) => ({
          id,
          title: id === "comparison" ? "AutoCheck" : label,
          description,
          icon,
        })),
    [workspaceCatalog]
  );

  const availableStationModules = useMemo(
    () => stationModuleItems.filter((item) =>
      item.id === "test-tracker"
        ? canViewModule("test-tracker") || canViewModule("monitor")
        : canViewModule(item.id)
    ),
    [canViewModule]
  );
  const availableAdminModules = useMemo<AdminModuleId[]>(
    () =>
      (["users", "collaboration", "api-management"] as AdminModuleId[]).filter((module) =>
        module === "collaboration" ? canViewModule("users") : canViewModule(module)
      ),
    [canViewModule]
  );

  useEffect(() => {
    if (permissionsLoading) return;
    if (activeWorkspace && !workspaceItems.some((item) => item.id === activeWorkspace)) {
      setActiveWorkspace(null);
    }
  }, [activeWorkspace, permissionsLoading, workspaceItems]);

  // The code of the other workspaces this account may open is downloaded in the background, one workspace per idle
  // period after the page on screen has settled, so switching does not wait for a download. Downloaded only: it runs
  // when the workspace is opened, and no workspace data is fetched. Keyed by the list itself, because the catalog is
  // rebuilt at every permission refresh and would restart the schedule for ever.
  const preloadableWorkspaces = workspaceCatalog.filter((item) => item.visible).map((item) => item.id).join(",");
  useEffect(() => {
    if (permissionsLoading || !preloadableWorkspaces) return;
    const keys = preloadableWorkspaces.split(",").map((id) => (id === "station-status" ? `station:${getInitialStationModule()}` : id));
    return scheduleIdleLoads(keys.map((key) => () => requestCodePreload(key)));
  }, [permissionsLoading, preloadableWorkspaces]);

  useEffect(() => {
    if (permissionsLoading) return;
    if (!availableStationModules.some((item) => item.id === activeStationModule)) {
      setActiveStationModule(availableStationModules[0]?.id ?? "dashboard");
    }
  }, [activeStationModule, availableStationModules, permissionsLoading]);

  useEffect(() => {
    if (permissionsLoading) return;
    if (!availableAdminModules.includes(activeAdminModule)) {
      setActiveAdminModule(availableAdminModules[0] ?? "users");
    }
  }, [activeAdminModule, availableAdminModules, permissionsLoading]);

  useEffect(() => {
    const presenceModule =
      activeWorkspace === null
        ? "workspace-home"
        : activeWorkspace === "station-status"
          ? activeStationModule
          : activeWorkspace === "user-management"
            ? activeAdminModule
            : activeWorkspace;

    updateCurrentModule(presenceModule);
  }, [activeAdminModule, activeStationModule, activeWorkspace, updateCurrentModule]);

  const navigateWorkspace = React.useCallback((target: WorkspaceId | null, module?: string, params?: Record<string, string>) => {
    setHistoryRetry(null);
    void navigateModule(() => preloadWorkspace(target, module), () => {
      if (!pushWorkspaceLocation(target, module, params)) return;
      setActiveWorkspace(target);
      if (target === "station-status") setActiveStationModule((module ?? "issues") as StationModuleId);
      if (target === "user-management") setActiveAdminModule((module ?? "users") as AdminModuleId);
      setSidebarOpen(false);
    });
  }, [navigateModule]);

  useEffect(() => {
    const handleNavigationEvent = (event: CustomEvent<{ module: string; params?: Record<string, string> }>) => {
      const module = event.detail?.module;
      const target = moduleWorkspaceMap[module];
      if (!target) return;
      const normalizedModule = module === "monitor" ? "test-tracker" : module;
      const params = module === "monitor" ? { ...event.detail?.params, trackerView: "board" } : event.detail?.params;
      navigateWorkspace(target, normalizedModule, params);
    };
    window.addEventListener("navigate", handleNavigationEvent as EventListener);
    return () => window.removeEventListener("navigate", handleNavigationEvent as EventListener);
  }, [navigateWorkspace]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);

    if (activeWorkspace) url.searchParams.set("workspace", activeWorkspace);
    else url.searchParams.delete("workspace");

    if (activeWorkspace === "station-status") {
      url.searchParams.set("module", activeStationModule);
    } else if (activeWorkspace === "user-management") {
      url.searchParams.set("module", activeAdminModule);
    } else if (activeWorkspace === "ai-chat") {
      url.searchParams.set("module", "ai-chat");
    } else if (activeWorkspace === "file-uploads") {
      url.searchParams.set("module", "test-plan");
    } else if (activeWorkspace === "comparison") {
      url.searchParams.set("module", "comparison");
    } else {
      url.searchParams.delete("module");
    }

    replaceWorkspaceHistory(url);
  }, [activeAdminModule, activeStationModule, activeWorkspace]);

  useEffect(() => {
    return watchWorkspaceHistory(() => {
      setActiveWorkspace(getInitialWorkspace());
      setActiveStationModule(getInitialStationModule());
      setActiveAdminModule(getInitialAdminModule());
    }, (targetUrl) => preloadWorkspace(getInitialWorkspace(targetUrl.search), getInitialStationModule(targetUrl.search)), (retry) => {
      cancelModuleNavigation();
      setHistoryRetry(() => retry);
    }, () => {
      cancelModuleNavigation();
      setHistoryRetry(null);
    });
  }, [cancelModuleNavigation]);

  useEffect(() => {
    stationMainRef.current?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });
  }, [activeProjectId, activeStationModule]);

  const handleWorkspaceChange = (workspace: string) => {
    const target = workspace === "workspace-home" ? null : workspace as WorkspaceId;
    const module = target === "station-status" ? activeStationModule
      : target === "user-management" ? activeAdminModule
      : target === "file-uploads" ? "test-plan"
      : target === "ai-chat" || target === "comparison" ? target : undefined;
    // Choosing the workspace that is already open changes nothing on screen, so it must not push an entry that
    // drops that page's filters from the URL while the page keeps showing them.
    if (target === activeWorkspace) {
      setSidebarOpen(false);
      return;
    }
    navigateWorkspace(target, module);
  };

  const handleStationNavigation = (module: string, params?: Record<string, string>) => {
    if (module === "test-plan") return navigateWorkspace("file-uploads", "test-plan", params);
    const normalizedModule = module === "monitor" ? "test-tracker" : module;
    const normalizedParams = module === "monitor" ? { ...params, trackerView: "board" } : params;
    navigateWorkspace("station-status", normalizedModule, normalizedParams);
  };

  const renderStationContent = () => {
    switch (activeStationModule) {
      case "dashboard":
        return (
          <PermissionGuard module="dashboard">
            <Dashboard onNavigate={handleStationNavigation} />
          </PermissionGuard>
        );
      case "test-tracker":
        return (
          <PermissionGuard modules={["test-tracker", "monitor"]}>
            <TestTracker />
          </PermissionGuard>
        );
      case "flow-info":
        return (
          <PermissionGuard module="flow-info">
            <FlowInfo />
          </PermissionGuard>
        );
      case "issues":
        return (
          <PermissionGuard module="issues">
            <IssueTracker />
          </PermissionGuard>
        );
      case "tools":
        return (
          <PermissionGuard module="tools">
            <ToolsManagement />
          </PermissionGuard>
        );
      default:
        return null;
    }
  };

  const renderWorkspaceContent = () => {
    if (activeWorkspace === null) {
      // No entrance to show: say why (not read, or nothing opened for this account) instead of an empty page.
      if (!permissionsLoading && entranceItems.length === 0) {
        return <WorkspaceAccessNotice
          problem={permissionsFailed ? "failed" : "none"}
          adminOnly={!permissionsFailed && canOpenAdminWorkspace}
          account={user?.displayName || user?.username || ""}
          onRetry={() => reloadPermissions({ background: true })}
          onLeave={logout}
          onOpenAdmin={() => handleWorkspaceChange("user-management")}
        />;
      }
      return <WorkspaceEntrance items={entranceItems} onSelect={handleWorkspaceChange} showIssues={canViewModule("issues")} onOpenIssue={(issueId) => handleStationNavigation("issues", { openIssue: issueId })} onOpenIssues={() => handleStationNavigation("issues")} />;
    }

    switch (activeWorkspace) {
      case "file-uploads":
        return (
          <PermissionGuard module="test-plan">
            <div className="file-upload-workspace flex min-h-0 flex-1 flex-col gap-4 p-3 sm:p-5" data-file-upload-page="true">
              <TestPlanWorkspace />
            </div>
          </PermissionGuard>
        );
      case "comparison":
        return (
          <PermissionGuard module="ai-chat">
            <ComparisonWorkspace />
          </PermissionGuard>
        );
      case "material-requests":
        return (
          <PermissionGuard module="material-requests">
            <MaterialRequestPage />
          </PermissionGuard>
        );
      case "data-center":
        return (
          <PermissionGuard module="data">
            <WorkspaceRuntimeBoundary label="Data-center">
              <DeploymentPlanningCenter />
            </WorkspaceRuntimeBoundary>
          </PermissionGuard>
        );
      case "pcb-designer":
        return (
          <PermissionGuard module="pcb-designer">
            <PcbDesignerWorkspace />
          </PermissionGuard>
        );
      case "user-management":
        return (
          <PermissionGuard
            module={activeAdminModule === "api-management" ? "api-management" : "users"}
          >
            <AdminPanel initialTab={activeAdminModule} />
          </PermissionGuard>
        );
      case "ai-chat":
        return (
          <PermissionGuard module="ai-chat">
            <ApiChatWorkspacePage />
          </PermissionGuard>
        );
      case "performance":
        return (
          <PermissionGuard module="performance">
            <PerformanceAppraisalPage />
          </PermissionGuard>
        );
      case "station-status":
      default:
        return (
          <div className="maintenance-workspace maintenance-shell">
            <div className="maintenance-shell-frame">
              <div className="shrink-0"><ProjectScopeBar faultMode /></div>

              <div className="maintenance-shell-body">
                <Sidebar
                  activeModule={activeStationModule}
                  onModuleChange={handleStationNavigation}
                  isOpen={sidebarOpen}
                  onToggle={() => setSidebarOpen((value) => !value)}
                  isMobile={isCompactLayout}
                  desktopStickyClass="top-0 h-full"
                />

                <main
                  ref={stationMainRef}
                  className="maintenance-shell-content"
                >
                  {isSwitchingProject ? (
                    <div className="mf-shell-loading"><MaintenanceLoadingStatus label="載入專案資料…" /></div>
                  ) : (
                    <React.Suspense fallback={<div className="mf-shell-loading"><MaintenanceLoadingStatus label="載入維修模組…" /></div>}>
                      <div
                        key={`${activeProjectId ?? "no-project"}:${activeStationModule}`}
                        className="maintenance-shell-module"
                        data-module={activeStationModule}
                      >
                        {renderStationContent()}
                      </div>
                    </React.Suspense>
                  )}
                </main>
              </div>
            </div>
          </div>
        );
    }
  };

  const accountMenuItems: WorkspaceMenuItem[] = [
    ...(canOpenAdminWorkspace ? [{
      id: "admin-workspace", label: "後台管理", icon: <ShieldCheck className="h-4 w-4" />,
      onSelect: () => handleWorkspaceChange("user-management"),
    }] : []),
    ...(isDemoMode ? [] : [
      { id: "assessment-backups", label: "我的自評備份", icon: <Archive className="h-4 w-4" />, onSelect: () => setAssessmentBackupsOpen(true) },
      { id: "personal-profile", label: "編輯大頭貼", icon: <Camera className="h-4 w-4" />, onSelect: () => setProfileDialogOpen(true) },
      { id: "own-credentials", label: "帳號與密碼", icon: <KeyRound className="h-4 w-4" />, onSelect: () => setCredentialsDialogOpen(true) },
    ]),
  ];

  return (
    <div
      data-ai-chat-viewport={activeWorkspace === "ai-chat" ? "true" : undefined}
      data-material-mobile-viewport={activeWorkspace === "material-requests" ? "true" : undefined}
      className={cn(
        "app-shell flex min-h-[100dvh] min-w-0 flex-col bg-background",
        activeWorkspace === "data-center" && "h-[100dvh] overflow-hidden",
        activeWorkspace === "pcb-designer" && "h-[100dvh] overflow-hidden",
        activeWorkspace === "ai-chat" && "h-[100dvh] overflow-hidden",
        activeWorkspace === "performance" && "performance-app-shell",
        activeWorkspace === "user-management" && "h-[100dvh] overflow-hidden",
        activeWorkspace === "station-status" && "lg:h-[100dvh] lg:overflow-hidden",
        activeWorkspace === "file-uploads" && "h-[100dvh] overflow-hidden"
      )}
    >
      <UpdateIndicator isUpdating={isUpdating} />
      {!isDemoMode && <CollaborationCenter />}
      {!isDemoMode ? (
        <>
          <PersonalProfileDialog open={profileDialogOpen} onOpenChange={setProfileDialogOpen} />
          <OwnCredentialsDialog open={credentialsDialogOpen} onOpenChange={setCredentialsDialogOpen} />
          <MyAssessmentBackupsDialog open={assessmentBackupsOpen} onOpenChange={setAssessmentBackupsOpen} />
        </>
      ) : null}

      <MainWorkspaceHeader
        items={workspaceNavigationItems}
        activeItem={activeWorkspace ?? "workspace-home"}
        onSelect={handleWorkspaceChange}
        onLogout={logout}
        onBrandClick={() => handleWorkspaceChange("workspace-home")}
        userName={user?.displayName || user?.username}
        userAvatarPath={user?.avatarPath}
        userRoleLabel={getRoleLabel(user?.role)}
        showOnlineUsers={!isDemoMode}
        showNotifications={!isDemoMode}
        userMenuItems={accountMenuItems}
      />

      <main
        data-mobile-workspace-main="true"
        className={cn(
          "mobile-workspace-main flex w-full min-w-0 flex-1 flex-col",
          activeWorkspace === "data-center"
            ? "min-h-0 overflow-hidden"
            : activeWorkspace === "pcb-designer"
              ? "min-h-0 overflow-hidden"
            : activeWorkspace === "ai-chat"
              ? "min-h-0 overflow-hidden"
            : activeWorkspace === "performance"
              ? "min-h-0"
            : activeWorkspace === "user-management"
              ? "min-h-0 overflow-hidden"
            : activeWorkspace === "file-uploads"
              ? "min-h-0 overflow-hidden"
            : activeWorkspace === "station-status"
              ? "min-h-0 lg:overflow-hidden"
              : "min-h-0"
        )}
      >
        <div key={activeWorkspace ?? "workspace-home"} className="platform-workspace-arrival" aria-hidden="true" />
        {navigationPending && (
          <div data-workspace-switch="pending" className="platform-workspace-pending">
            <LoadingStatus label="正在載入工作區，目前畫面仍可操作" />
            <Button type="button" size="sm" variant="outline" onClick={cancelModuleNavigation}>取消切換</Button>
          </div>
        )}
        {(navigationRetry || historyRetry) && <ModuleLoadRecovery onRetry={navigationRetry ?? historyRetry!} onCancel={() => { cancelModuleNavigation(); setHistoryRetry(null); }} />}
        <React.Suspense
          fallback={
            <div className="platform-workspace-loading"><LoadingStatus label="正在載入工作區" /></div>
          }
        >
          {renderWorkspaceContent()}
        </React.Suspense>
      </main>
      <MobileWorkspaceDock
        activeItem={activeWorkspace ?? "workspace-home"}
        availableItems={workspaceNavigationItems}
        onSelect={handleWorkspaceChange}
        platformActions={activeWorkspace === "ai-chat" || activeWorkspace === "material-requests" ? [
          ...(isDemoMode ? [] : [
            { id: "notifications", label: "通知", icon: <Bell className="h-4 w-4" />, onSelect: () => window.dispatchEvent(new CustomEvent("open-global-collaboration", { detail: { tab: "notifications" } })) },
            { id: "online", label: "線上人員", icon: <UsersRound className="h-4 w-4" />, onSelect: () => window.dispatchEvent(new CustomEvent("open-global-collaboration", { detail: { tab: "online" } })) },
          ]),
          ...accountMenuItems,
          { id: "logout", label: "登出", icon: <LogOut className="h-4 w-4" />, onSelect: logout },
        ] : undefined}
      />
    </div>
  );
};

export default Index;
import { pushWorkspaceHistory, replaceWorkspaceHistory, watchWorkspaceHistory } from "@/lib/workspaceHistory";
