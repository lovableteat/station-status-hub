import { useState, type ReactNode } from "react";

import { Ellipsis } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useIsCompactLayout } from "@/hooks/use-mobile";
import { MobileCommandBar, MobileToolsSheet, type MobileCommandAction } from "./mobile";

interface WorkspacePageProps {
  title: string;
  tabs?: ReactNode;
  actions?: Pick<MobileCommandAction, "key" | "label" | "icon" | "tone" | "disabled" | "onClick">[];
  children: ReactNode;
  testId?: string;
}

export function WorkspacePage({ title, tabs, actions = [], children, testId }: WorkspacePageProps) {
  const compact = useIsCompactLayout();
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsLabel = `${title}操作`;

  return (
    <section className="workspace-page workspace-page-gutters">
      <header className="workspace-page-header">
        {compact ? (
          <MobileCommandBar
            title={title}
            testId={testId && `${testId}-mobile-bar`}
            onOpenTools={actions.length ? () => setToolsOpen(true) : undefined}
            toolsLabel={toolsLabel}
            toolsIcon={Ellipsis}
          />
        ) : (
          <h1 className="shrink-0 text-xl font-semibold text-foreground">{title}</h1>
        )}
        {tabs && <div className="workspace-page-tabs">{tabs}</div>}
        {!compact && actions.length > 0 && (
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {actions.map(({ key, icon: Icon, label, tone, onClick, disabled }) => (
              <Button key={key} type="button" disabled={disabled} onClick={onClick}
                variant={tone === "primary" ? "default" : tone === "danger" ? "destructive" : "outline"}>
                {Icon && <Icon aria-hidden="true" />}{label}
              </Button>
            ))}
          </div>
        )}
      </header>
      {children}
      {compact && actions.length > 0 && (
        <MobileToolsSheet
          open={toolsOpen}
          onOpenChange={setToolsOpen}
          title={toolsLabel}
          testId={testId && `${testId}-mobile-tools`}
          sections={[{ key: "actions", items: actions.map(action => ({
            key: action.key, label: action.label, icon: action.icon, disabled: action.disabled,
            tone: action.tone === "secondary" ? "default" : action.tone,
            onSelect: action.onClick,
          })) }]}
        />
      )}
    </section>
  );
}
