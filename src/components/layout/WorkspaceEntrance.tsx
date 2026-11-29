import { useMemo, useState, type ComponentType } from "react";
import { ArrowRight, Boxes, ChevronRight } from "lucide-react";
import racksArtwork from "@/assets/workspace/racks.webp";
import { WorkspacePreview } from "./WorkspacePreview";
import { MobileHomeShortcuts } from "./mobile/MobileHomeShortcuts";
import { MobileHomeTasks } from "./mobile/MobileHomeTasks";
import { useUser } from "@/components/auth/UserContext";
import { useTestProject } from "@/components/test-projects/TestProjectProvider";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

interface WorkspaceEntranceItem {
  id: string;
  title: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
}

interface WorkspaceEntranceProps {
  items: WorkspaceEntranceItem[];
  onSelect: (id: string) => void;
  /** Phone home lists unresolved issues only for accounts that may open them. */
  showIssues?: boolean;
  onOpenIssue?: (issueId: string) => void;
  onOpenIssues?: () => void;
}

const workspaceToneMap: Record<
  string,
  {
    badge: string;
    description: string;
  }
> = {
  "station-status": {
    badge: "問題追蹤",
    description: "追蹤機台問題、處理狀態、負責人與實際工時。",
  },
  "file-uploads": {
    badge: "工程檔案",
    description: "集中上傳、分類與共享工程檔案，保留資料夾與檔案預覽。",
  },
  comparison: {
    badge: "工程比對",
    description: "比較 A／B 版工程資料，保留審查回覆與完整檢查結果。",
  },
  "material-requests": {
    badge: "BOM 協作",
    description: "查詢與維護 BOM 主料、替代料和申請狀態，保留圖片與完整協作紀錄。",
  },
  "data-center": {
    badge: "海外規劃",
    description: "以 3D 數位孿生配置不同廠牌機櫃與設備，檢視冷熱通道、電力和負載。",
  },
  "pcb-designer": {
    badge: "電路設計",
    description: "規劃板框、元件與走線，集中管理 PCB 專案和 BOM 資料。",
  },
  "user-management": {
    badge: "權限中樞",
    description: "設定帳號、角色與各工作區的檢視或管理權限，集中維護 AI 服務金鑰。",
  },
  "ai-chat": {
    badge: "資料查詢",
    description: "貼上或上傳文件、圖片與長文字，交由多家 AI 模型查詢、比較和整理。",
  },
  performance: {
    badge: "人員發展",
    description: "用考核週期整理目標、進度、主管回饋與評分，讓每個人的下一步清楚可追蹤。",
  },
};

const mobileWorkspaceTitleMap: Record<string, string> = {
  "station-status": "維修中心",
  "file-uploads": "檔案上傳",
  "data-center": "Data Center",
  "ai-chat": "AI 問答",
  performance: "績效考核",
};

const mobileWorkspaceOrder = [
  "station-status",
  "file-uploads",
  "comparison",
  "data-center",
  "pcb-designer",
  "ai-chat",
  "material-requests",
  "performance",
];

export function WorkspaceEntrance({
  items,
  onSelect,
  showIssues = false,
  onOpenIssue,
  onOpenIssues,
}: WorkspaceEntranceProps) {
  const { user } = useUser();
  const { activeProject } = useTestProject();
  const showMobileShortcuts = useIsMobile();
  // Decided once at mount: only a phone mounts the issue summary, so desktop adds no request.
  const [isPhone] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 767px)").matches);
  const isFiveItemLayout = items.length === 5;
  const isSixItemLayout = items.length === 6;
  const gridClass =
    items.length === 1
      ? "mx-auto max-w-xl grid-cols-1"
      : items.length === 2
        ? "grid-cols-1 lg:grid-cols-2"
        : items.length === 4
          ? "grid-cols-1 md:grid-cols-2 xl:grid-cols-4"
          : isFiveItemLayout
            ? "grid-cols-1 md:grid-cols-2 xl:grid-cols-6"
            : isSixItemLayout
              ? "grid-cols-1 md:grid-cols-2 xl:grid-cols-3"
              : "grid-cols-1 md:grid-cols-2 xl:grid-cols-3";
  const orderedMobileItems = useMemo(
    () => [
      ...mobileWorkspaceOrder
        .map((id) => items.find((item) => item.id === id))
        .filter((item): item is WorkspaceEntranceItem => Boolean(item)),
      ...items.filter((item) => !mobileWorkspaceOrder.includes(item.id)),
    ].map((item) => ({ ...item, title: mobileWorkspaceTitleMap[item.id] ?? item.title })),
    [items],
  );

  return (
    <section
      className="workspace-page-gutters relative flex min-h-full w-full min-w-0 flex-1 flex-col py-4"
      data-testid="workspace-entrance"
    >
      <div className="flex w-full flex-1 flex-col">
        <div className="workspace-entrance-header mb-4 hidden items-center justify-between gap-4 md:flex">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-black tracking-[-0.04em] text-foreground sm:text-3xl">
              選擇要進入的工作區
            </h1>
          </div>
          <div className="hidden w-fit items-center rounded-md border border-border bg-card px-3 py-1.5 text-sm font-semibold text-muted-foreground md:inline-flex">
            {items.length} 個入口
          </div>
        </div>

        <div
          className="workspace-entrance-mobile-list md:hidden"
          data-testid="workspace-entrance-mobile-list"
        >
          <section
            data-mobile-home-hero="true"
            className="grid min-h-28 grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-center gap-2 rounded-xl border border-border bg-card p-4"
          >
            <div className="min-w-0 break-words">
              <p className="mobile-home-greeting text-sm font-bold leading-snug">你好，{user?.displayName || user?.username || "歡迎回來"}</p>
              {activeProject?.name && <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{activeProject.name}</p>}
              <h1 className="mt-2 text-[1.4rem] font-black leading-tight tracking-[-0.03em] text-foreground">工程工作平台</h1>
            </div>
            <img
              src={racksArtwork}
              alt="三座工程機櫃"
              className="h-[5.5rem] w-full object-contain"
            />
          </section>

          {showMobileShortcuts && (
            <MobileHomeShortcuts key={user?.userId} userId={user?.userId} items={orderedMobileItems} onSelect={onSelect} />
          )}

          <section data-mobile-home-modules="true" aria-labelledby="mobile-module-title">
            <div className="mb-2.5 flex items-center gap-2">
              <Boxes className="h-5 w-5 text-muted-foreground" />
              <h2 id="mobile-module-title" className="text-lg font-black tracking-[-0.03em] text-foreground">工作模組</h2>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {orderedMobileItems.map((item) => {
                const Icon = item.icon;
                const tone = workspaceToneMap[item.id] ?? workspaceToneMap["station-status"];
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-workspace-id={item.id}
                    onClick={() => onSelect(item.id)}
                    className="workspace-entrance-mobile-row mobile-home-module group flex min-w-0 items-center text-left"
                  >
                    <span className="workspace-entrance-mobile-icon grid shrink-0 place-items-center">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-black tracking-[-0.02em] text-foreground">{item.title}</span>
                      <span className="mt-0.5 block truncate text-[10px] font-semibold text-tertiary">{tone.badge}</span>
                    </span>
                    <ChevronRight className="workspace-entrance-mobile-chevron h-4 w-4 shrink-0 text-tertiary transition-transform group-active:translate-x-0.5" />
                  </button>
                );
              })}
            </div>
          </section>

          {isPhone && showIssues && onOpenIssue && onOpenIssues && <MobileHomeTasks onOpenIssue={onOpenIssue} onOpenAll={onOpenIssues} />}

        </div>

        <div
          className={cn(
            "hidden content-start gap-4 md:grid",
            items.length >= 8 && "2xl:grid-cols-4",
            isFiveItemLayout && "xl:auto-rows-fr",
            gridClass,
          )}
          data-testid="workspace-entrance-grid"
        >
          {items.map((item) => {
            const Icon = item.icon;
            const tone = workspaceToneMap[item.id] ?? workspaceToneMap["station-status"];
            const layoutClass = isFiveItemLayout
              ? items.indexOf(item) < 3
                ? "xl:col-span-2"
                : "xl:col-span-3"
              : "";

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                data-workspace-id={item.id}
                className={cn(
                  "workspace-entrance-card interactive-lift group relative flex h-full min-h-[268px] flex-col overflow-hidden rounded-xl border border-border bg-card p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transform-none",
                  layoutClass
                )}
              >
                <div className="workspace-card-heading flex min-w-0 items-center gap-2.5">
                  <div
                    className="workspace-card-icon flex size-9 shrink-0 items-center justify-center text-muted-foreground"
                  >
                    <Icon className="size-5" />
                  </div>
                  <h2 className="min-w-0 flex-1 text-[1.15rem] font-semibold leading-tight tracking-[-0.025em] text-foreground">
                    {item.title}
                  </h2>
                  <span className="workspace-card-badge shrink-0 whitespace-nowrap rounded-md border border-border bg-card px-2 py-1 text-[9px] font-semibold text-muted-foreground">
                    {tone.badge}
                  </span>
                </div>

                <div className="workspace-card-body mt-3 grid min-h-0 gap-3">
                  <div className="flex min-w-0 flex-col">
                    <p className="workspace-card-description max-w-[34rem] text-sm leading-6 text-muted-foreground">
                      {item.description || tone.description}
                    </p>
                  </div>
                  <WorkspacePreview workspaceId={item.id} />
                </div>

                <div className="workspace-card-footer mt-3 flex items-center justify-between border-t border-border pt-2 text-sm font-semibold text-foreground transition-colors group-hover:text-foreground">
                  <span className="inline-flex h-7 items-center rounded-xl px-0">
                    進入工作區
                    <ArrowRight className="ml-2 h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" />
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
