import type { ReactNode } from "react";
import { ChevronDown, LogOut } from "lucide-react";

import { UserAvatar } from "@/components/account/UserAvatar";
import { PlatformLogoMark } from "@/components/brand/PlatformLogoMark";
import { Button } from "@/components/ui/button";
import { CollaborationIndicator } from "@/components/common/CollaborationIndicator";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

import { WebsiteQrButton } from "./WebsiteQrButton";

export interface WorkspaceNavItem {
  id: string;
  label: string;
}

export interface WorkspaceMenuItem extends WorkspaceNavItem {
  icon?: ReactNode;
  onSelect: () => void;
}

interface MainWorkspaceHeaderProps {
  items: WorkspaceNavItem[];
  activeItem?: string;
  onSelect: (id: string) => void;
  onLogout: () => void;
  onBrandClick?: () => void;
  userName?: string;
  userAvatarPath?: string | null;
  userRoleLabel?: string;
  showOnlineUsers?: boolean;
  showNotifications?: boolean;
  userMenuItems?: WorkspaceMenuItem[];
}

export function MainWorkspaceHeader({
  items,
  activeItem,
  onSelect,
  onLogout,
  onBrandClick,
  userName,
  userAvatarPath,
  userRoleLabel,
  showOnlineUsers = true,
  showNotifications = true,
  userMenuItems = [],
}: MainWorkspaceHeaderProps) {
  const preserveMaterialHeader = activeItem === "material-requests";
  const compactItems = items.slice(0, 4);
  const activeCompactItem = items.find((item) => item.id === activeItem && !compactItems.some((visible) => visible.id === item.id));
  if (activeCompactItem) compactItems.push(activeCompactItem);
  const overflowItems = items.filter((item) => !compactItems.some((visible) => visible.id === item.id));
  const brand = (
    <>
      <PlatformLogoMark className="interactive-lift h-9 w-9 text-primary sm:h-11 sm:w-11" />
      <div className="min-w-0 text-left">
        <div className="truncate text-base font-semibold tracking-[-0.03em] text-foreground sm:text-[1.35rem] 2xl:text-[1.5rem]">
          工作平台
        </div>
      </div>
    </>
  );
  const brandPositionClassName =
    "absolute left-[max(0.625rem,env(safe-area-inset-left))] top-1/2 z-10 flex min-w-0 max-w-[calc(100%-4.5rem)] -translate-y-1/2 items-center gap-2.5 text-left sm:gap-3 sm:max-w-[min(75vw,360px)] lg:static lg:max-w-[210px] lg:translate-y-0 2xl:max-w-none";

  return (
    <header data-mobile-app-header="true" className="platform-color-field relative sticky top-0 z-50 shrink-0 border-b border-border">
      <div className={cn(
        "mx-auto grid min-h-[var(--mobile-header-height)] w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-3 py-1.5 sm:min-h-[72px] sm:gap-x-3 sm:py-3 lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:gap-x-3",
        preserveMaterialHeader ? "px-2.5 sm:px-4 xl:px-5 2xl:px-6" : "workspace-page-gutters",
      )}>
        <span aria-hidden="true" data-platform-grid-placeholder="brand" className="invisible h-9 min-w-0 sm:h-11 lg:hidden" />

        {onBrandClick ? (
          <button
            type="button"
            data-platform-brand="top-left"
            onClick={onBrandClick}
            className={brandPositionClassName}
          >
            {brand}
          </button>
        ) : (
          <div data-platform-brand="top-left" className={brandPositionClassName}>{brand}</div>
        )}

        <nav data-platform-nav="true" aria-label="工作區導覽" className="glass-strip hidden min-w-0 max-w-full items-center justify-self-center overflow-x-auto rounded-2xl border border-primary/15 p-1 shadow-[inset_0_1px_0_hsl(0_0%_100%/0.04)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden 2xl:flex">
          {items.map((item) => {
            const isActive = item.id === activeItem;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className={cn(
                  "interactive-lift min-w-fit shrink-0 rounded-xl px-3 py-2.5 text-sm font-semibold transition-all duration-200 2xl:px-4",
                  isActive
                    ? "bg-primary/15 text-primary"
                    : "text-foreground/80 hover:bg-accent hover:text-foreground"
                )}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <nav data-platform-nav="true" aria-label="工作區導覽" className="glass-strip hidden min-w-0 max-w-full items-center justify-self-center rounded-2xl border border-primary/15 p-1 shadow-[inset_0_1px_0_hsl(0_0%_100%/0.04)] lg:flex 2xl:hidden">
          {compactItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              className={cn(
                "interactive-lift shrink-0 whitespace-nowrap rounded-xl px-2 py-2.5 text-xs font-semibold transition-colors xl:px-3 xl:text-sm",
                item.id === activeItem ? "bg-primary/15 text-primary" : "text-foreground/80 hover:bg-accent hover:text-foreground",
              )}
            >
              {item.label}
            </button>
          ))}
          {overflowItems.length > 0 ? (
            <DropdownMenu modal={preserveMaterialHeader}>
              <DropdownMenuTrigger asChild>
                <button type="button" className="flex shrink-0 items-center gap-1 rounded-xl px-2 py-2.5 text-xs font-semibold text-foreground/80 hover:bg-accent hover:text-foreground xl:px-3 xl:text-sm">
                  更多 <ChevronDown className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-40 rounded-xl border-border bg-popover p-1 text-foreground">
                {overflowItems.map((item) => (
                  <DropdownMenuItem key={item.id} onClick={() => onSelect(item.id)} className="rounded-lg px-3 py-2 text-sm focus:bg-accent focus:text-foreground">
                    {item.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </nav>

        <span
          aria-hidden="true"
          data-platform-grid-placeholder="controls"
          className="invisible h-9 min-w-[200px] sm:h-11 lg:hidden"
        />

        <div
          data-platform-controls="top-right"
          className="absolute right-[max(0.625rem,env(safe-area-inset-right))] top-1/2 z-10 flex min-w-0 -translate-y-1/2 items-center justify-end gap-1.5 sm:gap-2 lg:static lg:translate-y-0 2xl:gap-3"
        >
          {(showNotifications || showOnlineUsers) && (
            <CollaborationIndicator showNotifications={showNotifications} showOnlineUsers={showOnlineUsers} />
          )}

          {/* Phones show it too: people scan it from the user's phone to open the site. */}
          <div className="shrink-0"><WebsiteQrButton /></div>

          <DropdownMenu modal={preserveMaterialHeader}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                title="開啟帳號選單"
                aria-label="開啟帳號選單"
                className="flex h-11 w-[140px] shrink-0 items-center gap-2 rounded-xl border border-border bg-card px-3 text-left text-foreground transition-colors hover:bg-accent max-lg:w-11 max-lg:justify-center max-lg:px-0"
              >
                <span className="relative shrink-0">
                  <UserAvatar
                    avatarPath={userAvatarPath}
                    displayName={userName ?? "Operator"}
                    className="h-8 w-8 border border-primary/20 shadow-[inset_0_1px_0_hsl(0_0%_100%/0.04)]"
                    fallbackClassName="bg-accent text-xs text-primary sm:text-sm"
                  />
                </span>
                <div className="hidden min-w-0 lg:block">
                  <div className="truncate text-sm font-semibold text-foreground">
                    {userName ?? "Operator"}
                  </div>
                  {userRoleLabel && userRoleLabel !== userName ? <div className="truncate text-xs text-muted-foreground">{userRoleLabel}</div> : null}
                </div>
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground max-lg:hidden" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              data-platform-account-menu="true"
              className="w-52 rounded-xl border-border bg-popover p-1 text-foreground"
            >
              <div className="px-2 py-1.5">
                <div className="truncate text-sm font-semibold text-foreground">
                  {userName ?? "Operator"}
                </div>
                {userRoleLabel && userRoleLabel !== userName ? <div className="truncate text-xs text-muted-foreground">{userRoleLabel}</div> : null}
              </div>
              <DropdownMenuSeparator className="bg-border" />
              {userMenuItems.map((item) => (
                <DropdownMenuItem
                  key={item.id}
                  onClick={item.onSelect}
                  className="rounded-md px-3 py-2 text-sm text-foreground focus:bg-accent focus:text-foreground"
                >
                  {item.icon ? <span className="mr-2 shrink-0">{item.icon}</span> : null}
                  {item.label}
                </DropdownMenuItem>
              ))}
              {userMenuItems.length > 0 && (
                <DropdownMenuSeparator className="bg-border" />
              )}
              <DropdownMenuItem
                onClick={onLogout}
                className={cn("rounded-md px-3 py-2 text-sm text-foreground focus:bg-accent focus:text-foreground",
                  preserveMaterialHeader && "text-destructive focus:bg-destructive/10 focus:text-destructive")}
              >
                <LogOut className="mr-2 h-4 w-4" />
                登出
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            variant="outline"
            size="sm"
            onClick={onLogout}
            className={cn("hidden h-12 px-4 text-sm 2xl:inline-flex",
              preserveMaterialHeader && "rounded-2xl border-rose-300/30 bg-rose-300/10 text-rose-100 hover:border-rose-200/50 hover:bg-rose-300/18 hover:text-rose-50")}
          >
            <LogOut className="mr-2 h-4 w-4" />
            登出
          </Button>
        </div>
      </div>
    </header>
  );
}
