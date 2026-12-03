import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export function engineReports() {
  const script = fileURLToPath(new URL("./diagram_reports.py", import.meta.url));
  return JSON.parse(execFileSync(process.env.AUTOCHECK_PYTHON || "python", [script], {
    encoding: "utf8", env: { ...process.env, PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" },
  }));
}
