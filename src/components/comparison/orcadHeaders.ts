import { ORCAD_HEAD as diagnosticColumns } from "./failureLog.ts";

/** 0.5.1 also reads the value and package in CIS exports. Keep the original aliases in their original order. */
export const ORCAD_HEAD: Record<string, readonly string[]> = {
  ...diagnosticColumns,
  desc: [...diagnosticColumns.desc, "part description"],
  cname: ["component name"],
  pkgtype: ["package type"],
};

export function orcadColumns(header: readonly string[]) {
  const result: Record<string, number> = {};
  header.forEach((cell, index) => {
    const name = cell.toLowerCase().replace(/[\s_.]+/g, " ").trim();
    for (const [key, aliases] of Object.entries(ORCAD_HEAD)) {
      if (!(key in result) && aliases.includes(name)) result[key] = index;
    }
  });
  return result;
}
