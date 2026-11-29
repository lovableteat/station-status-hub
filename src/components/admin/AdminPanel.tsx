import { listSystemUserProfiles } from "@/lib/systemUserProfiles";
import { watchPermissionRefresh } from "@/lib/permissionRefresh.mjs";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { REALTIME_COLLABORATION_V2_ENABLED } from "@/lib/realtimeCollaborationConfig";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Search, Plus, UserPlus, Shield, LogOut, Users, Clock3, Lock, X, CircleHelp, UserCheck, Camera } from "lucide-react";
import { WorkspacePage } from "@/components/layout/WorkspacePage";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { replaceWorkspaceHistory, WORKSPACE_HISTORY_NAVIGATED } from "@/lib/workspaceHistory";
import { useToast } from "@/hooks/use-toast";
import { usePermissions } from "@/hooks/usePermissions";
import { useUser } from "@/components/auth/UserContext";
import { PersonalProfileDialog } from "@/components/account/PersonalProfileDialog";
import { UserAvatar } from "@/components/account/UserAvatar";
import { ApiManagementPage } from "@/components/api-management/ApiManagementPage";
import { AdminCollaborationPanel } from "@/components/collaboration/AdminCollaborationPanel";
import { formatAdminUserTimestamp } from "./adminUserTime.mjs";
import { UserEditDialog } from "./UserEditDialog";
import { EngineerEditDialog } from "./EngineerEditDialog";
import { UserPermissionsDialog } from "./UserPermissionsDialog";
import { mutateAuthAccount } from "./authAccountSync";
import {
  getWorkspaceLevelLabel,
  readWorkspaceAccess,
  WORKSPACE_LABELS,
} from "@/lib/workspacePermissions";
import "./admin-panel.css";

interface Engineer {
  id: string;
  name: string;
  email: string;
  team: string;
  status: string;
  created_at: string;
}

interface SystemUser {
  id: string;
  username: string;
  role: string;
  status: string | null;
  permissions: unknown;
  created_by: string | null;
  created_at: string;
  display_name?: string | null;
  auth_user_id?: string | null;
  auth_migrated_at?: string | null;
  registration_requested_at?: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
  last_seen_at: string | null;
  avatar_path?: string | null;
}

type AdminTab = "users" | "collaboration" | "api-management";
const ADMIN_TAB_LABELS: Record<AdminTab, string> = { users: "帳號管理", collaboration: "通知與在線", "api-management": "API 管理" };

const SHOW_ENGINEER_ADMIN = false;
type RosterState = { status: "loading" | "ready" } | { status: "error"; reason: string };

const emptyAccountFilters = { accountSearch: "", accountStatus: "all-status", accountRole: "all-roles" };
const accountStatuses = ["pending", "active", "inactive"];
const accountRoles = ["super_admin", "admin", "engineer", "viewer"];

function readAccountFilters() {
  const params = new URLSearchParams(window.location.search);
  const status = params.get("accountStatus") ?? "";
  const role = params.get("accountRole") ?? "";
  return {
    accountSearch: params.get("accountSearch") ?? "",
    accountStatus: accountStatuses.includes(status) ? status : emptyAccountFilters.accountStatus,
    accountRole: accountRoles.includes(role) ? role : emptyAccountFilters.accountRole,
  };
}

function rosterErrorMessage(error: unknown) {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string" && error.message.trim()) {
    return error.message;
  }
  return "無法取得帳號清單，請稍後再試。";
}

export function AdminPanel({ initialTab = "users" }: { initialTab?: AdminTab }) {
  const [engineers, setEngineers] = useState<Engineer[]>([]);
  const [systemUsers, setSystemUsers] = useState<SystemUser[]>([]);
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);
  const [rosterState, setRosterState] = useState<RosterState>({ status: "loading" });
  const [searchTerm, setSearchTerm] = useState("");
  const [filterTeam, setFilterTeam] = useState("all-teams");
  const [accountFilters, setAccountFilters] = useState(readAccountFilters);
  const { accountSearch: userSearchTerm, accountStatus: userStatusFilter, accountRole: userRoleFilter } = accountFilters;
  useEffect(() => {
    const restore = () => setAccountFilters(readAccountFilters());
    window.addEventListener(WORKSPACE_HISTORY_NAVIGATED, restore);
    return () => window.removeEventListener(WORKSPACE_HISTORY_NAVIGATED, restore);
  }, []);

  function updateAccountFilters(change: Partial<typeof emptyAccountFilters>) {
    const next = { ...accountFilters, ...change };
    const url = new URL(window.location.href);
    for (const key of Object.keys(next) as (keyof typeof next)[]) {
      if (next[key] === emptyAccountFilters[key]) url.searchParams.delete(key);
      else url.searchParams.set(key, next[key]);
    }
    replaceWorkspaceHistory(url);
    setAccountFilters(next);
  }
  const [isEngineerDialogOpen, setIsEngineerDialogOpen] = useState(false);
  const [isUserDialogOpen, setIsUserDialogOpen] = useState(false);
  const [newEngineer, setNewEngineer] = useState({ name: "", email: "", team: "ME" });
  const [newUser, setNewUser] = useState({ username: "", password: "", role: "engineer", displayName: "" });
  const [permissionsDialogOpen, setPermissionsDialogOpen] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<string>("");
  const [selectedUsername, setSelectedUsername] = useState<string>("");
  const [profileDialogOpen, setProfileDialogOpen] = useState(false);
  const { toast } = useToast();
  const { isRealtimeAuthenticated, logout, user } = useUser();
  const { canEditModule, canViewModule, loading: permissionsLoading } = usePermissions();
  const rosterRequest = useRef(0);
  const rosterActor = useRef(user?.userId);
  rosterActor.current = user?.userId;
  const canEditUsers = canEditModule("users");
  const canViewApiManagement = canViewModule("api-management");

  useEffect(() => {
    if (permissionsLoading) return;
    setActiveTab(
      initialTab === "api-management" && !canViewApiManagement ? "users" : initialTab
    );
  }, [canViewApiManagement, initialTab, permissionsLoading]);

  const rejectUserMutation = () => {
    if (canEditUsers) return false;
    toast({
      title: "僅限檢視",
      description: "你的帳號沒有後台管理編輯權限。",
      variant: "destructive",
    });
    return true;
  };

  const rejectUnauthenticatedAccountMutation = () => {
    if (isRealtimeAuthenticated) return false;
    toast({
      title: "需要重新驗證登入身分",
      description: "即時工作階段已過期，請重新登入後再進行帳戶管理。",
      variant: "destructive",
    });
    return true;
  };

  const loadEngineers = async () => {
    try {
      const { data, error } = await supabase
        .from('engineers')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      if (data) setEngineers(data);
    } catch (error) {
      toast({
        title: "載入失敗",
        description: "無法載入工程師資料",
        variant: "destructive"
      });
    }
  };

  const loadSystemUsers = useCallback(async () => {
    const actor = user?.userId;
    if (!actor || actor !== rosterActor.current) return;
    const request = ++rosterRequest.current;
    const isCurrent = () => request === rosterRequest.current && actor === rosterActor.current;
    setRosterState(current => current.status === "error" ? { status: "loading" } : current);
    try {
      const { data, error } = await listSystemUserProfiles();
      if (!isCurrent()) return;

      if (error) throw error;
      if (data) setSystemUsers(data);
      setRosterState({ status: "ready" });
    } catch (error) {
      if (!isCurrent()) return;
      setRosterState({ status: "error", reason: rosterErrorMessage(error) });
    }
  }, [user?.userId]);

  useEffect(() => {
    setSystemUsers([]);
    setRosterState({ status: "loading" });
    void loadSystemUsers();
    return () => { rosterRequest.current += 1; };
  }, [loadSystemUsers]);

  useEffect(() => {
    const refresh = () => void loadSystemUsers();
    const stopRefresh = watchPermissionRefresh({ windowTarget: window, documentTarget: document, refresh });
    window.addEventListener("station-permissions-updated", refresh);
    const channel = supabase
      .channel("admin-system-user-roster")
      .on(
        "postgres_changes",
        { event: "*", schema: "workspace", table: "system_users" },
        () => void loadSystemUsers(),
      )
      .subscribe((status) => { if (status === "SUBSCRIBED") refresh(); });
    return () => {
      stopRefresh();
      window.removeEventListener("station-permissions-updated", refresh);
      void supabase.removeChannel(channel);
    };
  }, [loadSystemUsers]);

  const handleAddEngineer = async () => {
    try {
      const { error } = await supabase
        .from('engineers')
        .insert([newEngineer]);

      if (error) throw error;

      toast({
        title: "新增成功",
        variant: "success",
        description: "工程師已成功新增"
      });

      setIsEngineerDialogOpen(false);
      setNewEngineer({ name: "", email: "", team: "ME" });
      loadEngineers();
    } catch (error) {
      toast({
        title: "新增失敗",
        description: "無法新增工程師",
        variant: "destructive"
      });
    }
  };

  const handleAddUser = async () => {
    if (rejectUserMutation() || rejectUnauthenticatedAccountMutation()) return;

    if (!newUser.username || !newUser.password || !newUser.displayName) {
      toast({
        title: "新增失敗",
        description: "請填寫完整的帳號、密碼和顯示名稱",
        variant: "destructive"
      });
      return;
    }

    if (newUser.password.length < 6) {
      toast({
        title: "初始密碼太短",
        description: "初始密碼至少需要 6 個字元，請重新輸入。",
        variant: "destructive",
      });
      return;
    }

    try {
      const result = await mutateAuthAccount("", {
        action: "create",
        password: newUser.password,
        profile: {
          username: newUser.username,
          role: newUser.role,
          status: "active",
          displayName: newUser.displayName,
        },
      });
      if (!result.success) throw new Error(result.error || "帳號與登入身分建立失敗");
      const createdUserId = result.userId;

      toast({
        title: "新增成功",
        variant: "success",
        description: "帳號已新增，請接著設定此人員可使用的工作區。"
      });

      setIsUserDialogOpen(false);
      if (createdUserId) {
        setSelectedUserId(createdUserId);
        setSelectedUsername(newUser.username);
        setPermissionsDialogOpen(true);
      }
      setNewUser({ username: "", password: "", role: "engineer", displayName: "" });
      loadSystemUsers();
    } catch (error: unknown) {
      console.error('Error adding user:', error);
      toast({
        title: "新增失敗",
        description: error instanceof Error ? error.message : "無法新增帳號",
        variant: "destructive"
      });
    }
  };

  const handleToggleEngineerStatus = async (id: string, currentStatus: string) => {
    try {
      const newStatus = currentStatus === 'active' ? 'inactive' : 'active';
      const { error } = await supabase
        .from('engineers')
        .update({ status: newStatus })
        .eq('id', id);

      if (error) throw error;

      toast({
        title: "狀態更新成功",
        variant: "success",
        description: `工程師狀態已更新為${newStatus === 'active' ? '啟用' : '停用'}`
      });

      loadEngineers();
    } catch (error) {
      toast({
        title: "更新失敗",
        description: "無法更新工程師狀態",
        variant: "destructive"
      });
    }
  };

  const handleToggleUserStatus = async (id: string, currentStatus: string) => {
    if (rejectUserMutation() || rejectUnauthenticatedAccountMutation()) return;

    try {
      const newStatus = currentStatus === 'active' ? 'inactive' : 'active';
      const result = await mutateAuthAccount(id, {
        action: "update",
        profile: { status: newStatus },
      });
      if (!result.success) throw new Error(result.error || "帳號狀態同步失敗");

      toast({
        title: "狀態更新成功",
        variant: "success",
        description: `帳號狀態已更新為${newStatus === 'active' ? '啟用' : '停用'}`
      });

      loadSystemUsers();
    } catch (error) {
      toast({
        title: "更新失敗",
        description: "無法更新帳號狀態",
        variant: "destructive"
      });
    }
  };

  const handleApproveUser = async (id: string) => {
    if (rejectUserMutation() || rejectUnauthenticatedAccountMutation()) return;
    try {
      const { data, error } = await supabase.rpc("approve_system_user", { p_user_id: id });
      if (error) throw error;
      if (!data) throw new Error("帳號已核准或狀態已變更");
      toast({ title: "帳號已核准", description: "使用者現在可用原帳號密碼登入。", variant: "success" });
      await loadSystemUsers();
    } catch (error) {
      const rawMessage = error && typeof error === "object" && "message" in error
        ? String((error as { message?: unknown }).message || "")
        : "";
      const description = rawMessage.includes("Administrator permission required")
        ? "目前帳號沒有核准使用者的後台管理權限。"
        : rawMessage || "無法核准這個帳號";
      toast({
        title: "核准失敗",
        description,
        variant: "destructive",
      });
    }
  };

  const handleDeleteUser = async (userId: string) => {
    if (rejectUserMutation() || rejectUnauthenticatedAccountMutation()) return;

    try {
      const result = await mutateAuthAccount(userId, { action: "delete" });
      if (!result.success) throw new Error(result.error || "帳號刪除同步失敗");

      toast({
        title: "刪除成功",
        variant: "success",
        description: "帳號已刪除"
      });

      loadSystemUsers();
    } catch (error) {
      toast({
        title: "刪除失敗",
        description: "無法刪除帳號",
        variant: "destructive"
      });
    }
  };

  const handleDeleteEngineer = async (engineerId: string) => {
    try {
      const { error } = await supabase
        .from('engineers')
        .delete()
        .eq('id', engineerId);

      if (error) throw error;

      toast({
        title: "刪除成功",
        variant: "success",
        description: "工程師已成功刪除"
      });

      loadEngineers();
    } catch (error) {
      toast({
        title: "刪除失敗",
        description: "無法刪除工程師",
        variant: "destructive"
      });
    }
  };

  const getTeamColor = (team: string) => {
    switch (team) {
      case 'ME': return 'bg-chart-1 text-primary-foreground';
      case 'BIOS/BMC': return 'bg-chart-2 text-primary-foreground';
      case 'EE': return 'bg-chart-3 text-primary-foreground';
      case 'SIT/RAD': return 'bg-chart-4 text-primary-foreground';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  const getRoleLabel = (role: string) => {
    switch (role) {
      case "super_admin":
        return "超級管理員";
      case "admin":
        return "管理員";
      case "engineer":
        return "工程師";
      default:
        return "檢視者";
    }
  };

  const getStatusLabel = (status: string) =>
    status === "active" ? "啟用" : status === "pending" ? "待核准" : "停用";

  const formatCreatedAt = (value: string) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "未提供";
    }

    return date.toLocaleString("zh-TW", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const getWorkspaceBadges = (permissionSettings: unknown) => {
    const workspaceAccess = readWorkspaceAccess(permissionSettings);

    return Object.entries(WORKSPACE_LABELS)
      .filter(([workspaceId]) => workspaceAccess[workspaceId as keyof typeof workspaceAccess] !== "none")
      .map(([workspaceId, label]) => ({
        id: workspaceId,
        label,
        level: getWorkspaceLevelLabel(
          workspaceAccess[workspaceId as keyof typeof workspaceAccess]
        ),
      }));
  };

  const isPerformanceManager = (permissionSettings: unknown) =>
    Boolean(
      permissionSettings &&
        typeof permissionSettings === "object" &&
        !Array.isArray(permissionSettings) &&
        (permissionSettings as { performanceManager?: unknown }).performanceManager === true,
    );

  const isProtectedSystemUser = (systemUser: SystemUser) =>
    systemUser.username === "liu52417" ||
    systemUser.display_name === "管理員" ||
    systemUser.display_name === "Andy";

  const filteredEngineers = engineers.filter(engineer => {
    const matchesSearch = engineer.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                         engineer.email?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesTeam = filterTeam === "all-teams" || engineer.team === filterTeam;
    return matchesSearch && matchesTeam;
  });

  const filteredSystemUsers = systemUsers.filter((systemUser) => {
    const keyword = userSearchTerm.trim().toLowerCase();
    const workspaceBadges = getWorkspaceBadges(systemUser.permissions);
    const matchesSearch =
      keyword.length === 0 ||
      [
        systemUser.username,
        systemUser.display_name,
        systemUser.created_by,
        getRoleLabel(systemUser.role),
        ...workspaceBadges.map((workspace) => workspace.label),
      ]
        .filter(Boolean)
        .some((value) => value?.toLowerCase().includes(keyword));

    const matchesRole =
      userRoleFilter === "all-roles" || systemUser.role === userRoleFilter;
    const matchesStatus =
      userStatusFilter === "all-status" || systemUser.status === userStatusFilter;

    return matchesSearch && matchesRole && matchesStatus;
  });

  const totalUsers = systemUsers.length;
  const activeUsers = systemUsers.filter((item) => item.status === "active").length;
  const pendingUsers = systemUsers.filter((item) => item.status === "pending").length;
  const workspaceConfiguredUsers = systemUsers.filter(
    (item) => getWorkspaceBadges(item.permissions).length > 0
  ).length;

  const rosterReady = rosterState.status === "ready";
  const metrics = [
    { label: "全部帳號", count: totalUsers },
    { label: "正常啟用", count: activeUsers },
    { label: "待核准註冊", count: pendingUsers },
    { label: "已配置工作區", count: workspaceConfiguredUsers },
  ];
  const filterChips = [
    { key: "accountSearch", label: "搜尋", value: userSearchTerm },
    { key: "accountStatus", label: "狀態", value: userStatusFilter !== "all-status" && getStatusLabel(userStatusFilter) },
    { key: "accountRole", label: "角色", value: userRoleFilter !== "all-roles" && getRoleLabel(userRoleFilter) },
  ] as const;

  return (
    <div data-admin-surface="control-room" className="maintenance-workspace admin-workspace">
      <PersonalProfileDialog open={profileDialogOpen} onOpenChange={setProfileDialogOpen} />
      <Tabs value={activeTab} onValueChange={value => setActiveTab(value as AdminTab)} className="admin-content">
        <WorkspacePage
          title="後台管理"
          testId="admin"
          tabs={(
            <TabsList aria-label="後台管理分頁" data-admin-zone="navigation">
              <TabsTrigger value="users">{ADMIN_TAB_LABELS.users}</TabsTrigger>
              <TabsTrigger value="collaboration">{ADMIN_TAB_LABELS.collaboration}</TabsTrigger>
              {canViewApiManagement && <TabsTrigger value="api-management">{ADMIN_TAB_LABELS["api-management"]}</TabsTrigger>}
            </TabsList>
          )}
          actions={[
            ...(activeTab === "users" ? [{ key: "create", label: "新增帳號", icon: Plus, tone: "primary" as const, disabled: !canEditUsers, onClick: () => setIsUserDialogOpen(true) }] : []),
            { key: "logout", label: "登出", icon: LogOut, tone: "secondary", onClick: logout },
          ]}
        >
          <TabsContent value="users" className="mt-0 flex min-w-0 flex-col gap-4">
            <Dialog
              open={isUserDialogOpen}
              onOpenChange={setIsUserDialogOpen}
            >
              <DialogContent id="admin-create-user-dialog" className="max-w-2xl">
                <DialogHeader>
                  <DialogTitle>新增帳號</DialogTitle>
                  <DialogDescription>建立登入帳號並設定基本角色；建立後接著配置工作區權限。</DialogDescription>
                </DialogHeader>

                <div className="space-y-5">
                  <div className="text-sm text-muted-foreground">
                    新帳號建立時只輸入一次密碼，系統會立即轉成加密雜湊保存。若後續需要交接，請使用「編輯」直接重設新密碼。
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-2">
                      <Label>帳號</Label>
                      <Input
                        value={newUser.username}
                        onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
                        placeholder="例如 vin、andy、pm_karen"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label>顯示名稱</Label>
                      <Input
                        value={newUser.displayName}
                        onChange={(e) => setNewUser({ ...newUser, displayName: e.target.value })}
                        placeholder="畫面上顯示的名稱"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label>角色</Label>
                      <Select
                        value={newUser.role}
                        onValueChange={(value) => setNewUser({ ...newUser, role: value })}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {user?.role === "super_admin" ? (
                            <SelectItem value="super_admin">超級管理員</SelectItem>
                          ) : null}
                          <SelectItem value="admin">管理員</SelectItem>
                          <SelectItem value="engineer">工程師</SelectItem>
                          <SelectItem value="viewer">檢視者</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-2">
                      <Label>初始密碼</Label>
                      <Input
                        type="password"
                        autoComplete="new-password"
                        minLength={6}
                        maxLength={200}
                        value={newUser.password}
                        onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                        placeholder="至少 6 個字元，建立後不會再顯示"
                      />
                      <p className="text-xs leading-5 text-tertiary">
                        為符合安全登入規則，初始密碼至少需要 6 個字元。
                      </p>
                    </div>
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setIsUserDialogOpen(false)}>
                      取消
                    </Button>
                    <Button onClick={handleAddUser}>建立帳號</Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>

            <dl data-admin-zone="status-overview" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              {metrics.map(({ label, count }) => (
                <div key={label} className="rounded-xl border border-border bg-card p-4">
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className={label === "待核准註冊" && rosterReady && count > 0 ? "text-xl font-semibold text-warning" : "text-xl font-semibold text-foreground"}>
                    {rosterReady ? count : "—"}
                  </dd>
                </div>
              ))}
            </dl>

            <Card>
              <div data-admin-zone="filters" className="space-y-3 border-b border-border p-4">
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-[minmax(0,1fr)_190px_190px]">
                  <div className="relative col-span-2 lg:col-span-1">
                    <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input type="search" className="pl-10" aria-label="搜尋帳號" value={userSearchTerm}
                      onChange={event => updateAccountFilters({ accountSearch: event.target.value })}
                      placeholder="搜尋帳號、顯示名稱、建立者或工作區" />
                  </div>
                  <Select value={userStatusFilter} onValueChange={accountStatus => updateAccountFilters({ accountStatus })}>
                    <SelectTrigger aria-label="狀態"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all-status">全部狀態</SelectItem>
                      {accountStatuses.map(status => <SelectItem key={status} value={status}>{getStatusLabel(status)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Select value={userRoleFilter} onValueChange={accountRole => updateAccountFilters({ accountRole })}>
                    <SelectTrigger aria-label="角色"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all-roles">全部角色</SelectItem>
                      {accountRoles.map(role => <SelectItem key={role} value={role}>{getRoleLabel(role)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                {filterChips.some(chip => chip.value) && (
                  <div className="flex flex-wrap items-center gap-2" aria-label="作用中的篩選條件">
                    {filterChips.map(chip => chip.value && (
                      <Button type="button" size="sm" variant="outline" key={chip.key}
                        aria-label={`清除${chip.label}：${chip.value}`}
                        onClick={() => updateAccountFilters({ [chip.key]: emptyAccountFilters[chip.key] })}>
                        <span className="max-w-48 truncate">{chip.label}：{chip.value}</span><X aria-hidden="true" />
                      </Button>
                    ))}
                    <Button type="button" size="sm" variant="ghost" onClick={() => updateAccountFilters(emptyAccountFilters)}>全部清除</Button>
                  </div>
                )}
                {rosterReady && <p className="text-xs text-tertiary">顯示 {filteredSystemUsers.length} / {totalUsers} 位用戶</p>}
              </div>
              <div data-admin-zone="accounts">
                <Table aria-label="帳號清單" className="admin-roster">
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">帳號與狀態</TableHead>
                      <TableHead scope="col">帳號資訊與工作區</TableHead>
                      <TableHead scope="col">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rosterReady && filteredSystemUsers.map((systemUser) => {
                      const workspaceBadges = getWorkspaceBadges(systemUser.permissions);
                      const isProtected = isProtectedSystemUser(systemUser);
                      const isCurrentUser = systemUser.id === user?.userId;
                      const creatorLabel = systemUser.created_by === "self-registration"
                        ? "使用者自行註冊"
                        : systemUser.created_by || "系統";
                      const lastLoginLabel = formatAdminUserTimestamp(systemUser.last_seen_at, "尚未登入");
                      const permissionsSummary = `網站與工作區權限 · 建立者：${creatorLabel}`;

                      return (
                        <TableRow key={systemUser.id}>
                          <TableCell data-mobile-user-summary="true" className="admin-account-summary align-top">
                            <div className="flex min-w-0 items-center gap-3">
                              <div className="shrink-0">
                                <UserAvatar
                                  avatarPath={isCurrentUser ? user?.avatarPath : systemUser.avatar_path}
                                  displayName={systemUser.display_name || systemUser.username}
                                  className="h-11 w-11 rounded-md border border-border bg-card"
                                  fallbackClassName="rounded-md bg-card text-sm text-foreground"
                                />
                              </div>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h3 className="truncate text-base font-bold text-foreground">
                                    {systemUser.display_name || systemUser.username}
                                  </h3>
                                  <HoverCard openDelay={100} closeDelay={80}>
                                    <HoverCardTrigger asChild>
                                      <button
                                        type="button"
                                        aria-label="帳號說明"
                                        className="inline-flex size-11 items-center justify-center rounded-md text-primary hover:bg-accent"
                                      >
                                        <CircleHelp className="h-3.5 w-3.5" />
                                      </button>
                                    </HoverCardTrigger>
                                    <HoverCardContent
                                      align="start"
                                      className="w-72"
                                    >
                                      <div className="space-y-2">
                                        <div className="text-sm font-semibold">帳號管理說明</div>
                                        <p className="text-sm leading-6 text-muted-foreground">
                                          每列顯示帳號狀態、建立資訊與工作區權限。可從操作欄停用帳號、調整權限或重設密碼。
                                        </p>
                                      </div>
                                    </HoverCardContent>
                                  </HoverCard>
                                  <Badge variant="neutral">{getRoleLabel(systemUser.role)}</Badge>
                                  <Badge variant={systemUser.status === "pending" ? "warning" : "neutral"}>{getStatusLabel(systemUser.status)}</Badge>
                                  {REALTIME_COLLABORATION_V2_ENABLED ? (
                                    <Badge
                                      variant={systemUser.auth_user_id ? "success" : "neutral"}
                                    >
                                      {systemUser.auth_user_id ? "即時身分已連結" : "首次登入後連結"}
                                    </Badge>
                                  ) : null}
                                  {isProtected ? (
                                    <Badge variant="neutral">
                                      保留帳號
                                    </Badge>
                                  ) : null}
                                  {isPerformanceManager(systemUser.permissions) ? (
                                    <Badge variant="neutral">
                                      績效主管
                                    </Badge>
                                  ) : null}
                                </div>
                                <p className="mt-1 truncate text-xs text-tertiary">@{systemUser.username}</p>
                                <p data-mobile-user-last-login="true" className="mt-1.5 hidden items-center gap-1.5 text-xs text-muted-foreground max-sm:flex">
                                  <Clock3 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                                  最後登入：{lastLoginLabel}
                                </p>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="admin-roster-details align-top">
                            <div className="admin-account-metadata grid gap-2">
                              <div className="min-w-0">
                                <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-tertiary">登入帳號</div>
                                <div className="mt-1.5 truncate text-sm font-semibold text-foreground">{systemUser.username}</div>
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-tertiary">
                                  <Clock3 className="h-3 w-3" aria-hidden="true" />
                                  最後登入
                                </div>
                                <div className={`mt-1.5 truncate text-sm font-semibold ${lastLoginLabel === "尚未登入" ? "text-tertiary" : "text-foreground"}`}>
                                  {lastLoginLabel}
                                </div>
                              </div>
                              <div className="min-w-0">
                                <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-tertiary">建立時間</div>
                                <div className="mt-1.5 truncate text-sm font-semibold text-foreground">
                                  {formatCreatedAt(systemUser.created_at)}
                                </div>
                              </div>
                            </div>

                            <div className="admin-account-permissions mt-3 grid gap-2 border-t border-border pt-3">
                              <div className="flex min-w-0 items-center gap-2">
                                <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                                <span
                                  className="min-w-0 truncate text-xs font-semibold text-muted-foreground"
                                  title={permissionsSummary}
                                  aria-label={permissionsSummary}
                                >
                                  {permissionsSummary}
                                </span>
                              </div>

                              <div className="flex min-w-0 flex-wrap gap-1.5">
                                <Badge
                                  variant="outline"
                                  className="text-[10px]"
                                >
                                  {workspaceBadges.length > 0 ? `${workspaceBadges.length} 個工作區` : "未配置"}
                                </Badge>
                                {workspaceBadges.length > 0 ? (
                                  workspaceBadges.map((workspace) => (
                                    <Badge
                                      key={`${systemUser.id}-${workspace.id}`}
                                      variant="outline"
                                    >
                                      {workspace.label} · {workspace.level}
                                    </Badge>
                                  ))
                                ) : (
                                  <span className="text-xs text-tertiary">尚未設定工作區權限</span>
                                )}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="align-top">
                            <div className="admin-account-actions">
                              {isCurrentUser ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setProfileDialogOpen(true)}
                                >
                                  <Camera className="mr-1.5 h-3.5 w-3.5" />
                                  編輯大頭貼
                                </Button>
                              ) : null}
                              {systemUser.status === "pending" ? (
                                <Button
                                  size="sm"
                                  disabled={!canEditUsers}
                                  variant="outline"
                                  onClick={() => void handleApproveUser(systemUser.id)}
                                >
                                  <UserCheck className="mr-1.5 h-3.5 w-3.5" />
                                  核准登入
                                </Button>
                              ) : null}
                              {systemUser.username !== "liu52417" ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={!canEditUsers}
                                  onClick={() => handleToggleUserStatus(systemUser.id, systemUser.status)}
                                >
                                  {systemUser.status === "active"
                                    ? "停用帳號"
                                    : systemUser.status === "pending"
                                      ? "直接啟用"
                                      : "重新啟用"}
                                </Button>
                              ) : (
                                <Button variant="outline" size="sm" disabled>
                                  主系統帳號
                                </Button>
                              )}

                              <Button
                                variant="outline"
                                size="sm"
                                disabled={!canEditUsers}
                                onClick={() => {
                                  setSelectedUserId(systemUser.id);
                                  setSelectedUsername(systemUser.username);
                                  setPermissionsDialogOpen(true);
                                }}
                              >
                                <Shield className="mr-1.5 h-3.5 w-3.5" />
                                網站權限
                              </Button>

                              {canEditUsers ? (
                                <div className="admin-account-edit">
                                  <UserEditDialog
                                    userId={systemUser.id}
                                    username={systemUser.username}
                                    role={systemUser.role}
                                    status={systemUser.status}
                                    displayName={systemUser.display_name}
                                    onUpdate={loadSystemUsers}
                                    onDelete={handleDeleteUser}
                                  />
                                </div>
                              ) : null}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}

                    {rosterState.status === "error" ? (
                      <TableRow>
                        <TableCell colSpan={3}>
                          <div role="alert" className="grid justify-items-start gap-2 py-2">
                            <strong className="text-destructive">帳號資料載入失敗</strong>
                            <p className="break-words text-muted-foreground">{rosterState.reason}</p>
                            <Button type="button" variant="outline" onClick={() => void loadSystemUsers()}>重試</Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : !rosterReady ? (
                      <TableRow><TableCell colSpan={3} role="status">正在載入帳號資料…</TableCell></TableRow>
                    ) : filteredSystemUsers.length === 0 ? (
                      <TableRow><TableCell colSpan={3} className="py-8 text-center">找不到符合條件的用戶</TableCell></TableRow>
                    ) : null}
                  </TableBody>
                </Table>
              </div>
            </Card>
          </TabsContent>

          {/* Engineer Management Tab */}
          {SHOW_ENGINEER_ADMIN ? <TabsContent value="engineers" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-2xl font-bold">工程師管理</h2>
              <Dialog open={isEngineerDialogOpen} onOpenChange={setIsEngineerDialogOpen}>
                <DialogTrigger asChild>
                  <Button>
                    <Plus className="h-4 w-4 mr-2" />
                    新增工程師
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>新增工程師</DialogTitle>
                  </DialogHeader>
                  <div className="space-y-4">
                    <div>
                      <Label>姓名</Label>
                      <Input
                        value={newEngineer.name}
                        onChange={(e) => setNewEngineer({...newEngineer, name: e.target.value})}
                        placeholder="請輸入姓名..."
                      />
                    </div>
                    <div>
                      <Label>電子郵件</Label>
                      <Input
                        value={newEngineer.email}
                        onChange={(e) => setNewEngineer({...newEngineer, email: e.target.value})}
                        placeholder="請輸入電子郵件..."
                      />
                    </div>
                    <div>
                      <Label>團隊</Label>
                      <Select value={newEngineer.team} onValueChange={(value) => setNewEngineer({...newEngineer, team: value})}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="ME">ME TEAM (第0站)</SelectItem>
                          <SelectItem value="BIOS/BMC">BIOS/BMC TEAM (第1站)</SelectItem>
                          <SelectItem value="EE">EE TEAM (第2站)</SelectItem>
                          <SelectItem value="SIT/RAD">SIT/RAD TEAM (第3站)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" onClick={() => setIsEngineerDialogOpen(false)}>
                        取消
                      </Button>
                      <Button onClick={handleAddEngineer}>
                        新增
                      </Button>
                    </div>
                  </div>
                </DialogContent>
              </Dialog>
            </div>

            {/* Filters */}
            <Card>
              <CardContent className="pt-6">
                <div className="flex gap-4">
                  <div className="flex-1">
                    <div className="relative">
                      <Search className="h-4 w-4 absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground" />
                      <Input
                        placeholder="搜尋工程師姓名或郵件..."
                        className="pl-10"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value.trim().slice(0, 100))}
                      />
                    </div>
                  </div>
                  <Select value={filterTeam} onValueChange={setFilterTeam}>
                    <SelectTrigger className="w-48">
                      <SelectValue placeholder="選擇團隊" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all-teams">全部團隊</SelectItem>
                      <SelectItem value="ME">ME TEAM</SelectItem>
                      <SelectItem value="BIOS/BMC">BIOS/BMC TEAM</SelectItem>
                      <SelectItem value="EE">EE TEAM</SelectItem>
                      <SelectItem value="SIT/RAD">SIT/RAD TEAM</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </CardContent>
            </Card>

            {/* Engineers List */}
            <Card>
              <CardContent className="pt-6">
                <div className="space-y-4">
                  {filteredEngineers.map((engineer) => (
                    <div key={engineer.id} className="flex items-center justify-between p-4 border rounded-lg">
                      <div className="flex items-center gap-4">
                        <div className="w-10 h-10 bg-primary/10 rounded-full flex items-center justify-center">
                          <UserPlus className="h-5 w-5 text-primary" />
                        </div>
                        <div>
                          <h3 className="font-semibold">{engineer.name}</h3>
                          <p className="text-sm text-muted-foreground">{engineer.email}</p>
                        </div>
                        <Badge className={getTeamColor(engineer.team)}>
                          {engineer.team} TEAM
                        </Badge>
                        <Badge variant={engineer.status === 'active' ? 'default' : 'secondary'}>
                          {engineer.status === 'active' ? '啟用' : '停用'}
                        </Badge>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleToggleEngineerStatus(engineer.id, engineer.status)}
                        >
                          {engineer.status === 'active' ? '停用' : '啟用'}
                        </Button>
                        <EngineerEditDialog
                          engineerId={engineer.id}
                          name={engineer.name}
                          email={engineer.email}
                          team={engineer.team}
                          status={engineer.status}
                          onUpdate={loadEngineers}
                          onDelete={handleDeleteEngineer}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent> : null}

          <TabsContent value="collaboration" className="mt-0">
            <AdminCollaborationPanel canSend={canEditUsers} />
          </TabsContent>

          {canViewApiManagement ? (
            <TabsContent value="api-management" className="mt-0">
              <ApiManagementPage />
            </TabsContent>
          ) : null}
        </WorkspacePage>
      </Tabs>

      {/* User Permissions Dialog */}
      <UserPermissionsDialog
        isOpen={canEditUsers && permissionsDialogOpen}
        onClose={() => setPermissionsDialogOpen(false)}
        userId={selectedUserId}
        username={selectedUsername}
      />
    </div>
  );
}
