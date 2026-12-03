import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";

let manifest: Promise<string> | undefined;

function loadVersion(): Promise<string> {
  manifest ??= fetch(`${import.meta.env.BASE_URL}comparison/engine/manifest.json`, { cache: "no-cache" })
    .then(async response => {
      if (!response.ok) throw new Error();
      const { version, revision } = await response.json();
      if (typeof version !== "string" || typeof revision !== "string") throw new Error();
      return `引擎 ${version} · ${revision}`;
    })
    .catch(() => { manifest = undefined; return "無法讀取引擎版本。"; });
  return manifest;
}

export function ComparisonEngineVersion() {
  const [version, setVersion] = useState("正在讀取引擎版本…");
  useEffect(() => {
    let active = true;
    void loadVersion().then(value => { if (active) setVersion(value); });
    return () => { active = false; };
  }, []);
  return <Badge variant="outline" className="comparison-engine-badge">{version}</Badge>;
}
