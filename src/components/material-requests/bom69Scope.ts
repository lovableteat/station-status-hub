import type { OwnBom, NvBomRead } from "./bomCompareSources.ts";

function boardType(name: string) {
  if (/(?:^|[^a-z0-9])E1[._-]?S(?:$|[^a-z0-9])/i.test(name)) return "E1.S";
  if (/(?:^|[^a-z0-9])BASE[ _-]?BOARD(?:$|[^a-z0-9])/i.test(name)) return "Baseboard";
  if (/(?:^|[^a-z0-9])CPU[ _-]?MODULE(?:$|[^a-z0-9])/i.test(name)) return "CPU Module";
}

// Treat the board name as a hint only. A partial BOM can legitimately cover one module.
export function check69Scope(own: Pick<OwnBom, "parts" | "name">, nv: Pick<NvBomRead, "items" | "aml">, nvName: string, board = "") {
  const left = new Set(own.parts.map(part => part.ref));
  const right = new Set(nv.items.flatMap(item => item.refs));
  let both = 0;
  for (const ref of left) if (right.has(ref)) both++;
  const smaller = Math.min(left.size, right.size);
  const fileType = boardType(own.name);
  const a = fileType ?? boardType(board);
  const b = boardType(nvName);
  const warning = !both ? "兩份 BOM 沒有共同位號"
    : a && b && a !== b && !nv.aml?.selectedScope ? "板名可能不同，" + (fileType ? "69 檔名" : "目前的板子") + "是 " + a + "，NV 檔案是 " + b
    : both * 2 < smaller ? "共同位號不到較小那份 BOM 的一半" : "";
  return { own: left.size, nv: right.size, both, warning };
}

// Some flat Baseboard sheets contain mechanical notes in Description, e.g.
// "Tmax=0.37mm Tol=0.1". Keep raw evidence for display and ignore these
// unqualified numbers only when parsing 69 vs NV specifications.
export function electricalDescription69(text: string) {
  return text.replace(/\b(?:T(?:max|min)?|Tol(?:erance)?)\s*[:=]\s*(?:±|\+\/-)?\s*(?:\d+(?:\.\d+)?|\.\d+)(?:\s*(?:mm|mil|um|µm))?(?![\d.]|\s*%)/gi, " ").trim();
}
