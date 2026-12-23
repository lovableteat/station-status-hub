/**
 * Why the home page has no entrance to show.
 * "failed": the permissions of this account could not be read, so every workspace stays closed.
 * "none": they were read, and they open no workspace on the home page.
 */
export type WorkspaceAccessProblem = "failed" | "none";

export interface AccessNoticeCopy {
  title: string;
  /** What happened and why. */
  body: string;
  /** What to do next. */
  next: string;
  retry: string;
  retryHint: string;
  /** Said under the buttons after a retry that changed nothing. */
  retried: string;
  leave: string;
  leaveHint: string;
}

/** The words of the notice. adminOnly: nothing on the home page is open, but this account may open 後台管理. */
export function accessNoticeCopy(problem: WorkspaceAccessProblem, adminOnly = false): AccessNoticeCopy {
  if (problem === "failed") {
    return {
      title: "讀不到這個帳號的權限",
      body: "所以暫時不顯示任何工作區。常見原因是登入已經過期，或網路中斷。",
      next: "先按「再試一次」。還是讀不到的話，按「重新登入」再進來一次。",
      retry: "再試一次",
      retryHint: "重新向伺服器讀取這個帳號的權限，不會登出",
      retried: "剛剛又試了一次，還是讀不到。請確認網路後再試，或按「重新登入」。",
      leave: "重新登入",
      leaveHint: "登出並回到登入畫面，重新輸入帳號密碼",
    };
  }
  return {
    title: adminOnly ? "首頁的工作區都還沒有開放給這個帳號" : "這個帳號目前沒有可以進入的工作區",
    body: adminOnly
      ? "這個帳號目前只能進後台管理。需要其他工作區時，請到後台管理開啟。"
      : "請管理員到後台管理確認這個帳號已經啟用，並開啟你需要的工作區。",
    next: adminOnly ? "開好之後回到首頁，按「重新讀取」就會出現。" : "管理員開好之後，按「重新讀取」就會出現。",
    retry: "重新讀取",
    retryHint: "重新向伺服器讀取這個帳號的權限，剛開好的工作區會出現",
    retried: "剛剛重新讀取過，權限沒有變動。",
    leave: "改用其他帳號",
    leaveHint: "登出並回到登入畫面，改用另一個帳號登入",
  };
}
