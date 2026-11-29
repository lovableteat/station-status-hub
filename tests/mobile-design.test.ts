import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = async (path: string) =>
  readFile(new URL(`../${path}`, import.meta.url), "utf8");

const entranceSource = await read("src/components/layout/WorkspaceEntrance.tsx");
const performanceSource = await read("src/components/performance/PerformanceAppraisalPage.tsx");
const sidebarSource = await read("src/components/layout/Sidebar.tsx");
const dockSource = await read("src/components/layout/MobileWorkspaceDock.tsx");
const metricStripSource = await read("src/components/maintenance/MaintenanceMetricStrip.tsx");
const dashboardSource = await read("src/components/dashboard/Dashboard.tsx");
const aiConsoleSource = await read("src/components/api-management/ApiChatConsole.tsx");
const maintenanceSelectorSource = await read("src/components/api-management/MaintenanceSourceSelector.tsx");
const adminSource = await read("src/components/admin/AdminPanel.tsx");
const globalCssSource = await read("src/index.css");

test("does not embed the platform introduction video in the app", () => {
  assert.doesNotMatch(entranceSource, /PlatformIntroVideo|platform-introduction|uegeSwdfWjQ/);
  assert.doesNotMatch(performanceSource, /PlatformIntroVideo|platform-introduction|uegeSwdfWjQ/);
  assert.equal(
    existsSync(new URL("../public/videos/platform-introduction.mp4", import.meta.url)),
    false,
  );
});

test("uses a dedicated phone workspace list without replacing the desktop grid", () => {
  assert.match(entranceSource, /data-testid="workspace-entrance-mobile-list"/);
  assert.match(entranceSource, /workspace-entrance-mobile-list[^\n]*md:hidden/);
  assert.match(entranceSource, /data-mobile-home-hero="true"/);
  assert.match(entranceSource, /<MobileHomeShortcuts/);
  assert.match(entranceSource, /data-mobile-home-modules="true"/);
  assert.match(entranceSource, /racksArtwork/);
  assert.doesNotMatch(entranceSource, /localStorage|sessionStorage/);
  assert.match(entranceSource, /hidden content-start gap-4 md:grid/);
  assert.match(entranceSource, /工程工作平台/);
  assert.match(entranceSource, /data-workspace-id=\{item\.id\}/);
  assert.match(entranceSource, /workspace-entrance-mobile-chevron/);
  assert.match(entranceSource, /"station-status": "維修中心"/);
  assert.match(entranceSource, /"data-center": "Data Center"/);
});

test("keeps the five-destination mobile dock and an accessible more sheet", () => {
  for (const label of ["首頁", "維修", "料號", "AI 問答", "更多"]) {
    assert.match(dockSource, new RegExp(label));
  }
  assert.match(dockSource, /data-mobile-dock-item="true"/);
  assert.match(dockSource, /data-mobile-dock-id=\{item\.id\}/);
  assert.match(dockSource, /aria-label="關閉更多工作區"/);
  assert.match(dockSource, /data-mobile-more-item="true"/);
});

test("scopes the new shell tokens and surfaces to phone widths", () => {
  assert.match(globalCssSource, /@media \(max-width: 767px\)[\s\S]*--mobile-header-height: 64px/);
  assert.match(globalCssSource, /@media \(max-width: 767px\)[\s\S]*--mobile-dock-height: 64px/);
  assert.equal((globalCssSource.match(/--mobile-header-height:\s*\d+px/g) ?? []).length, 2, "one tablet value in :root and one phone value; no further overrides");
  assert.doesNotMatch(globalCssSource, /--mobile-header-height:\s*76px/);
  assert.match(globalCssSource, /--mobile-active: hsl\(var\(--primary\)\)/);
  assert.match(globalCssSource, /\[data-mobile-workspace-dock='true'\] \{ background: hsl\(var\(--card\)/);
  assert.match(globalCssSource, /\[data-mobile-more-sheet="true"\][\s\S]*border-top-left-radius: var\(--mobile-more-radius\)/);
  assert.match(globalCssSource, /\.workspace-entrance-mobile-row\[data-workspace-id="station-status"\]/);
  assert.match(globalCssSource, /@media \(max-width: 359px\)[\s\S]*min-height: 68px/);
});

test("only the current workspace receives the mobile dock active style", () => {
  assert.doesNotMatch(globalCssSource, /\[data-mobile-dock-id="material-requests"\][\s\S]*background:/);
  assert.match(dockSource, /const activeDockClasses =/);
  assert.match(dockSource, /active \? activeDockClasses :/);
  assert.match(dockSource, /moreActive \? activeDockClasses :/);
});

test("keeps mobile AI controls thumb-friendly and visually consistent", () => {
  assert.match(aiConsoleSource, /data-mobile-ai-command-bar="true"/);
  assert.match(maintenanceSelectorSource, /data-mobile-ai-source-toggle="true"/);
  assert.match(globalCssSource, /\[data-mobile-ai-command-bar="true"\] :is\(button, \[role="combobox"\]\)[\s\S]*min-height: 44px/);
  assert.match(globalCssSource, /\[data-mobile-ai-source-toggle="true"\][\s\S]*background:/);
});

test("keeps mobile maintenance navigation on one scrollable row and metrics without horizontal rails", () => {
  assert.match(sidebarSource, /data-mobile-maintenance-module=\{item\.id\}/);
  assert.match(sidebarSource, /flex-nowrap/);
  assert.match(sidebarSource, /overflow-x-auto/);
  assert.match(metricStripSource, /grid-cols-2/);
  assert.doesNotMatch(metricStripSource, /overflow-x-auto/);
});

test("uses a responsive dashboard grid and a persistent filter area above account results", () => {
  assert.match(dashboardSource, /data-mobile-dashboard-kpis="true"[^>]*className="grid grid-cols-2/);
  assert.doesNotMatch(dashboardSource, /data-mobile-dashboard-kpis="true"[^>]*className="[^"]*overflow-x-auto/);
  assert.match(adminSource, /data-admin-zone="filters"[\s\S]*?data-admin-zone="accounts"[\s\S]*?<TableHeader>/);
});

test("keeps the mobile AI composer prompt on one line", () => {
  assert.match(aiConsoleSource, /placeholder="輸入問題"/);
});
