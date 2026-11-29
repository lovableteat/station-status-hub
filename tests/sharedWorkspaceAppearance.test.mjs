import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import postcss from "postcss";
import tailwind from "tailwindcss";
import config from "../tailwind.config.ts";

const source = path => readFile(new URL(path, import.meta.url), "utf8");
const css = postcss.parse(await source("../src/index.css"));

test("Tailwind radii increase across the three sizes and the protected workspaces inherit the old sizes in portals", () => {
  function radii(selector) {
    const tokens = new Map();
    css.walkRules(selector, rule => rule.nodes.forEach(node => tokens.set(node.prop, node.value)));
    return ["md", "lg", "xl", "2xl"].map(key => {
      const value = config.theme.extend.borderRadius[key].replace(/var\((--[\w-]+)\)/g, (_, token) => tokens.get(token));
      assert.match(value, /^[\d.]+rem$/);
      return parseFloat(value) * 16;
    });
  }
  assert.deepEqual(radii(":root"), [8, 12, 12, 16]);
  assert.deepEqual(radii('body:has([data-material-mobile-viewport="true"], .material-sheet-theme, [data-testid="circuit-changes-dialog"])'), [14, 16, 12, 16]);
});

test("card defaults use a neutral one-pixel frame, 12px corners and shared padding", async () => {
  const card = await source("../src/components/ui/card.tsx");
  const base = card.match(/"app-card ([^"]+)"/)?.[1] ?? "";
  assert.match(base, /\brounded-xl border border-border bg-card text-card-foreground\b/);
  assert.doesNotMatch(base, /primary|glow|shadow/);
  assert.match(card, /p-\[var\(--app-panel-padding\)\]/);
  const surface = css.nodes.find(rule => rule.selector?.startsWith(".panel-surface, .panel-surface-soft"));
  assert.ok(surface?.nodes.some(node => node.prop === "box-shadow" && node.value === "none"));
});

test("all four roster counts depend on a successful read and only a successful empty list shows the empty row", async () => {
  const panel = await source("../src/components/admin/AdminPanel.tsx");
  assert.match(panel, /const rosterReady = rosterState.status === "ready"/);
  const metrics = panel.match(/const metrics = \[([\s\S]*?)\];/)?.[1] ?? "";
  assert.deepEqual([...metrics.matchAll(/count: (\w+)/g)].map(match => match[1]),
    ["totalUsers", "activeUsers", "pendingUsers", "workspaceConfiguredUsers"]);
  assert.match(panel, /metrics\.map\(\(\{ label, count \}\)[\s\S]*?\{rosterReady \? count : "—"\}/);
  assert.match(panel, /<TableHeader>[\s\S]*?<TableBody>[\s\S]*?rosterState.status === "error" \?[\s\S]*?rosterState.reason[\s\S]*?loadSystemUsers\(\)\}>重試[\s\S]*?: !rosterReady \?[\s\S]*?: filteredSystemUsers.length === 0 \?[\s\S]*?colSpan=\{3\}[^>]*>找不到符合條件的用戶/);
  assert.match(panel, /aria-label="搜尋帳號"[\s\S]*?<SelectTrigger aria-label="狀態"[\s\S]*?<SelectTrigger aria-label="角色"/);
});

test("the shared control and badge styles compile with the workspace Tailwind configuration", async () => {
  const fixture = '<div class="app-button-outline app-field app-badge app-badge-neutral border-warning/35 text-warning app-tab app-tab-list"></div>';
  const result = await postcss([tailwind({ ...config, content: [{ raw: fixture, extension: "html" }] })])
    .process(css.toString(), { from: undefined });
  assert.match(result.css, /\.app-button-outline\s*\{[^}]*border-color:\s*hsl\(var\(--primary\)/);
  assert.doesNotMatch(result.css, /@apply\s/);
});
