import { chosenFile, filePath, inspectRevision, type RevisionSelection } from "./files.ts";
import type { EngineRuntime } from "./runtime.ts";
import type { InputFile } from "./types.ts";
import type { RunOptions } from "./rulePool.ts";

interface Growth { default: number; now: number; added: string[]; more: string[]; sku: string }
export interface DnpWarning extends Growth { side: "A" | "B"; label: string }
interface Side {
  side: "A" | "B"; label: string; files: File[]; selected: RevisionSelection["selected"];
  inputs: InputFile[]; choice?: string;
}

/** Check only the files used to decide population. Use the exact buffers/Blobs already read for this run. */
export async function dnpWarnings(runtime: EngineRuntime, sides: Side[], dsnOnly: boolean, options: RunOptions, config?: File) {
  const warnings: DnpWarning[] = [];
  const generation = runtime.generation;
  const settings = { ruleProfile: options.ruleProfile, isAdmin: options.isAdmin, config: await config?.text() };
  for (const { side, label, files, selected, inputs, choice } of sides) {
    const inventory = inspectRevision(files);
    const input = (role: "dsn" | "pstxprt" | "bom") => {
      const file = chosenFile(inventory, role, selected);
      return file && inputs.find(entry => entry.path === filePath(file));
    };
    const dsn = input("dsn");
    if (!dsn) continue;
    if (generation !== runtime.generation) throw new Error("已取消執行");
    const answer = await runtime.request<{ growth: Growth | null }>("dnp", {
      dsn, pstxprt: dsnOnly ? undefined : input("pstxprt"), bom: input("bom"), choice, options: settings,
    });
    const growth = answer?.growth;
    if (growth === null) continue;
    if (!growth || !Number.isSafeInteger(growth.default) || !Number.isSafeInteger(growth.now)
        || growth.default < 0 || growth.now <= growth.default || typeof growth.sku !== "string"
        || !Array.isArray(growth.added) || !Array.isArray(growth.more) || !growth.more.length
        || !growth.added.every(v => typeof v === "string") || !growth.more.every(v => typeof v === "string"))
      throw new Error(`${side} 版不上件數量核對失敗，請更新比對引擎後再試。`);
    warnings.push({ ...growth, side, label });
  }
  return warnings;
}
