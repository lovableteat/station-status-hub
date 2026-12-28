import { withRelativePath } from "@/lib/droppedFiles";
import { filePath, inspectRevision, type RevisionSelection } from "./files";
import type { InputManifest } from "./types";

type Directory = FileSystemDirectoryHandle & {
  values(): AsyncIterable<FileSystemDirectoryHandle | FileSystemFileHandle>;
  requestPermission?(options: { mode: "read" }): Promise<PermissionState>;
};
type Picker = Window & { showDirectoryPicker?: (options: { mode: "read" }) => Promise<FileSystemDirectoryHandle> };

export function pickDirectory() {
  return (window as Picker).showDirectoryPicker?.({ mode: "read" });
}

export async function directoryFiles(handle: FileSystemDirectoryHandle) {
  const files: File[] = [];
  async function walk(folder: FileSystemDirectoryHandle, prefix: string) {
    for await (const child of (folder as Directory).values()) {
      const path = prefix + "/" + child.name;
      if (child.kind === "directory") await walk(child, path);
      else files.push(withRelativePath(await child.getFile(), path));
    }
  }
  await walk(handle, handle.name);
  if (!files.length || inspectRevision(files).ignored === files.length) throw new Error("資料夾裡沒有可用的工程檔，請重新選擇。");
  return files;
}

export async function reopenDirectory(handle?: FileSystemDirectoryHandle, selected?: RevisionSelection["selected"]) {
  if (!handle) return { files: [], selected: {} };
  const permission = await (handle as Directory).requestPermission?.({ mode: "read" });
  if (permission && permission !== "granted") throw new Error("未取得資料夾讀取權限，請重新選擇。");
  const files = await directoryFiles(handle);
  return { files, handle, selected: selected ?? {}, manual: Object.fromEntries(Object.keys(selected ?? {}).map(k => [k, true])) };
}

/** Never silently replace the previous run with different input after re-opening a folder. */
export async function sameInputs(input: RevisionSelection, manifest?: InputManifest["a"]) {
  if (!manifest || !Object.keys(manifest.files).length) return false;
  for (const [role, expected] of Object.entries(manifest.files)) {
    const path = input.selected[role];
    const file = input.files.find(f => filePath(f) === path);
    if (!file || file.name !== expected.name || file.size !== expected.size) return false;
    // WebCrypto digest requires a contiguous buffer. Reopen large sources for
    // confirmation instead of exhausting memory or auto-running an unverified file.
    if (file.size > 64 * 1024 ** 2) return false;
    const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    if (Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("") !== expected.sha256) return false;
  }
  return true;
}
