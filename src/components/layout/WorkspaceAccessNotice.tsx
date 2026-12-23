import { useEffect, useRef, useState } from "react";
import { LogOut, RefreshCw, Settings2, ShieldAlert, ShieldOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { accessNoticeCopy, type WorkspaceAccessProblem } from "./workspaceAccessCopy";

/** A read that answers at once would flash the busy state; the button stays busy at least this long. */
const MIN_BUSY_MS = 400;

interface WorkspaceAccessNoticeProps {
  problem: WorkspaceAccessProblem;
  adminOnly?: boolean;
  /** Name of the signed-in account, so the reader can tell an administrator which one it is. */
  account?: string;
  /** Reads the permissions again. The notice goes away by itself once an entrance exists. */
  onRetry: () => Promise<void>;
  onLeave: () => void;
  onOpenAdmin?: () => void;
}

export function WorkspaceAccessNotice({ problem, adminOnly = false, account, onRetry, onLeave, onOpenAdmin }: WorkspaceAccessNoticeProps) {
  const copy = accessNoticeCopy(problem, adminOnly);
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // "Nothing changed" is only true for the problem the retry was asked about.
  const shown = `${problem}:${adminOnly}`;
  const shownNow = useRef(shown);
  shownNow.current = shown;
  useEffect(() => setTries(0), [shown]);

  const retry = async () => {
    if (busy) return;
    const asked = shownNow.current;
    setBusy(true);
    try {
      await Promise.all([onRetry(), new Promise(resolve => setTimeout(resolve, MIN_BUSY_MS))]);
    } finally {
      // A successful read replaces this notice with the entrances, so there is nothing left to update.
      if (mounted.current) {
        setBusy(false);
        if (shownNow.current === asked) setTries(count => count + 1);
      }
    }
  };

  const failed = problem === "failed";
  const Mark = failed ? ShieldAlert : ShieldOff;
  return (
    <section
      className="flex min-h-full w-full min-w-0 flex-1 items-center justify-center px-3 py-6 sm:px-5 lg:px-6"
      data-testid="workspace-access-notice"
      data-problem={problem}
    >
      <div
        className="w-full max-w-xl rounded-[1.35rem] border border-primary/20 bg-[linear-gradient(180deg,rgba(15,24,42,0.94),rgba(9,15,29,0.97))] px-5 py-6 sm:px-7 sm:py-7"
        role={failed ? "alert" : "status"}
      >
        <div className="flex items-start gap-3">
          <Mark aria-hidden="true" className={failed ? "mt-1 h-6 w-6 shrink-0 text-amber-300" : "mt-1 h-6 w-6 shrink-0 text-primary"} />
          <h1 className="text-xl font-black leading-snug tracking-[-0.02em] text-foreground sm:text-2xl">{copy.title}</h1>
        </div>
        <p className="mt-3 text-sm leading-6 text-slate-200">{copy.body}</p>
        <p className="mt-1.5 text-sm leading-6 text-slate-200">{copy.next}</p>
        {account && (
          <p className="mt-3 break-words text-xs leading-5 text-muted-foreground" title="向管理員說明時，可以告訴對方是這個帳號">
            目前登入的帳號：<span className="font-semibold text-slate-200">{account}</span>
          </p>
        )}
        <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
          {adminOnly && onOpenAdmin && (
            <Button type="button" className="w-full sm:w-auto" title="開啟後台管理，可以在那裡調整帳號與工作區權限" onClick={onOpenAdmin}>
              <Settings2 aria-hidden="true" />前往後台管理
            </Button>
          )}
          <Button
            type="button"
            variant={adminOnly ? "outline" : "default"}
            className="w-full sm:w-auto"
            pending={busy}
            title={copy.retryHint}
            onClick={() => void retry()}
          >
            {!busy && <RefreshCw aria-hidden="true" />}{busy ? "讀取中…" : copy.retry}
          </Button>
          <Button type="button" variant="outline" className="w-full sm:w-auto" title={copy.leaveHint} onClick={onLeave}>
            <LogOut aria-hidden="true" />{copy.leave}
          </Button>
        </div>
        <p className="mt-3 min-h-5 text-xs leading-5 text-muted-foreground" role="status" aria-live="polite">
          {tries > 0 && !busy ? copy.retried : ""}
        </p>
      </div>
    </section>
  );
}
