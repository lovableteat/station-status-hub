// A browser cannot identify the Windows host. Use a local alias, never the engine server's name.
const deviceKey = "work-platform:comparison:review-device:v1";
let temporaryName = "";

export function getReviewDevice() {
  try {
    const saved = localStorage.getItem(deviceKey)?.trim();
    if (saved && saved.length <= 64) return saved;
  } catch { /* Private browsing can block storage. */ }
  if (!temporaryName) {
    const id = crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, "0");
    temporaryName = "瀏覽器-" + id.toUpperCase();
    try { localStorage.setItem(deviceKey, temporaryName); } catch { /* Reuse for this page only. */ }
  }
  return temporaryName;
}

export function setReviewDevice(name: string) {
  const value = name.trim();
  if (!value || value.length > 64) throw new Error("電腦名稱請填 1 到 64 個字。");
  try { localStorage.setItem(deviceKey, value); }
  catch { throw new Error("瀏覽器無法儲存名稱，將繼續使用暫時代號。"); }
  return value;
}
