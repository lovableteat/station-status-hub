import type { Confirmations, RuleProfile } from "./rulePool.ts";
import type { RuleFileHistory } from "./ruleFile.ts";

export interface ComparisonRecord {
  projectName?: string;
  selectedA?: Record<string, string>;
  selectedB?: Record<string, string>;
  extraInputs?: boolean;
  id: string;
  aLabel: string;
  bLabel: string;
  mode: "compare" | "single";
  savedAt: string;
  aHandle?: FileSystemDirectoryHandle;
  bHandle?: FileSystemDirectoryHandle;
}
export interface ProfileState {
  previous?: { activeId: string | null; draft: RuleProfile | null };
  ruleFiles?: RuleFileHistory;
  profiles: RuleProfile[];
  activeId: string | null;
  draft: RuleProfile | null;
  confirmations: Confirmations;
  records: ComparisonRecord[];
}
const blank = (): ProfileState => ({ profiles: [], activeId: null, draft: null, confirmations: {}, records: [] });

/** Independent database so older tabs can continue opening the v1 sessions database.
 * One structured clone per account preserves directory handles without serializing them to JSON. */
function transaction(accountId: string, edit?: (state: ProfileState) => void): Promise<ProfileState> {
  return new Promise((resolve, reject) => {
    if (!accountId?.trim() || accountId.length > 256) throw new Error("請先登入再讀取設定組。");
    const open = indexedDB.open("work-platform:comparison:profiles", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("accounts");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("accounts", edit ? "readwrite" : "readonly");
      db.close();
      const store = tx.objectStore("accounts");
      const request = store.get(accountId);
      let state: ProfileState;
      tx.oncomplete = () => resolve(state);
      tx.onabort = () => reject(tx.error ?? new Error("無法讀寫設定組，請確認瀏覽器可以使用本機儲存。"));
      request.onsuccess = () => {
        try {
          state = request.result ?? blank();
          if (edit) {
            edit(state);
            store.put(state, accountId);
          }
        } catch (error) { tx.abort(); reject(error); }
      };
    };
  });
}
export const readProfiles = (accountId: string) => transaction(accountId);
export function saveProfile(accountId: string, profile: RuleProfile, activate = false, confirmations: Confirmations = {}) {
  return transaction(accountId, state => {
    if (activate || state.previous?.activeId === profile.profile_id) delete state.previous;
    state.profiles = [...state.profiles.filter(p => p.profile_id !== profile.profile_id), profile];
    Object.assign(state.confirmations, confirmations);
    if (activate) state.activeId = profile.profile_id;
    if (state.draft?.profile_id === profile.profile_id) state.draft = null;
  });
}
export function deleteProfile(accountId: string, id: string) {
  return transaction(accountId, state => {
    if (state.activeId === id || state.previous?.activeId === id) delete state.previous;
    state.profiles = state.profiles.filter(p => p.profile_id !== id);
    if (state.activeId === id) state.activeId = null;
    if (state.draft?.profile_id === id) state.draft = null;
    for (const k of Object.keys(state.confirmations)) if (k.startsWith(id + "|")) delete state.confirmations[k];
  });
}
export function setActiveProfile(accountId: string, id: string | null) {
  return transaction(accountId, state => {
    if (id !== null && !state.profiles.some(p => p.profile_id === id)) throw new Error("找不到這個設定組，請重新選擇。");
    if (id !== state.activeId) {
      state.previous = { activeId: state.activeId, draft: state.draft };
      state.draft = null;
      state.activeId = id;
    }
  });
}
export function saveDraft(accountId: string, draft: RuleProfile | null) {
  return transaction(accountId, state => { state.draft = draft; });
}
export function saveComparisonRecord(accountId: string, record: ComparisonRecord) {
  return transaction(accountId, state => {
    state.records = [record, ...state.records.filter(r => r.id !== record.id)]
      .sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt)).slice(0, 30);
  });
}
export function deleteComparisonRecord(accountId: string, id: string) {
  return transaction(accountId, state => { state.records = state.records.filter(r => r.id !== id); });
}
export function clearComparisonRecords(accountId: string) {
  return transaction(accountId, state => { state.records = []; });
}

/** Commit an editor action and its active selection together. A stale tab must not replace another draft. */
export function applyProfileEdit(accountId: string, expected: ProfileState, edit: {
  draft: RuleProfile | null; activeId: string | null; save?: RuleProfile; confirmations?: Confirmations;
  undo?: boolean;
  ruleFiles?: RuleFileHistory;
}) {
  return transaction(accountId, state => {
    if (state.activeId !== expected.activeId || JSON.stringify(state.draft) !== JSON.stringify(expected.draft)
        || JSON.stringify(state.profiles) !== JSON.stringify(expected.profiles)
        || JSON.stringify(state.previous) !== JSON.stringify(expected.previous)
        || state.ruleFiles?.revision !== expected.ruleFiles?.revision
        || JSON.stringify(state.confirmations) !== JSON.stringify(expected.confirmations))
      throw new Error("另一個分頁已修改設定組，請重新讀取後再試。");
    const profile = edit.save;
    if (profile) {
      if (state.profiles.some(p => p.name === profile.name && p.profile_id !== profile.profile_id))
        throw new Error("已有同名設定組，請換一個名稱。");
      state.profiles = [...state.profiles.filter(p => p.profile_id !== profile.profile_id), profile];
    }
    Object.assign(state.confirmations, edit.confirmations);
    if (edit.ruleFiles) state.ruleFiles = edit.ruleFiles;
    if (edit.activeId !== null && !state.profiles.some(p => p.profile_id === edit.activeId))
      throw new Error("找不到這個設定組，請重新選擇。");
    if (edit.undo) {
      if (!state.previous || state.draft || state.previous.activeId !== edit.activeId ||
          JSON.stringify(state.previous.draft) !== JSON.stringify(edit.draft))
        throw new Error("設定已變更，無法復原。請重新讀取後再試。");
      delete state.previous;
    } else if (edit.activeId !== state.activeId) {
      // Save-and-switch uses the just-saved revision. A discarded draft is restored only on undo.
      state.previous = { activeId: state.activeId, draft: profile?.profile_id === state.activeId ? null : state.draft };
    } else if (profile && profile.profile_id === state.previous?.activeId) {
      delete state.previous;
    }
    state.activeId = edit.activeId;
    state.draft = edit.draft;
  });
}
