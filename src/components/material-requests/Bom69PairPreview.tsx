import { ArrowLeftRight, Link2, PanelLeft, PanelRight } from "lucide-react";
import "./bom69PairPreview.css";

export function Bom69PairPreview({ own, nv }: { own: string[]; nv: string[] }) {
  const left = new Set(own.filter(Boolean)), right = new Set(nv.filter(Boolean));
  const groups = [
    { side: "both", title: "兩邊都有", Icon: Link2, refs: [...left].filter(ref => right.has(ref)) },
    { side: "own", title: "只有 69", Icon: PanelLeft, refs: [...left].filter(ref => !right.has(ref)) },
    { side: "nv", title: "只有 NV", Icon: PanelRight, refs: [...right].filter(ref => !left.has(ref)) },
  ];
  const both = groups[0].refs.length;
  return <section className="b69-pairs" aria-label="位號配對預覽">
    {groups.map(({ side, title, Icon, refs }) => (
      <div key={side} data-side={side}>
        <div className="b69-pair-title">
          <Icon size={16} aria-hidden="true" />
          <strong>{title} <b>{refs.length.toLocaleString("zh-TW")} 個</b></strong>
          {side === "both" && <span>位號相同，用料需另行比對</span>}
        </div>
        {side !== "both" && <p className="b69-pair-total">{side === "own" ? "69 BOM" : "NV BOM"} 共 {(refs.length + both).toLocaleString("zh-TW")} 個位號</p>}
        {refs.slice(0, 2).map(ref => (
          <div key={ref} className="b69-pair-example">
            <span>{ref}</span>
            {side === "both" && <><ArrowLeftRight size={14} aria-hidden="true" /><span>{ref}</span></>}
          </div>
        ))}
        {!refs.length && <span className="b69-pair-empty">{side === "both" ? "沒有相同位號" : "無"}</span>}
      </div>
    ))}
  </section>;
}
