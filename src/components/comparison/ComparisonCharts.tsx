import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ZoomIn, ZoomOut, Download, ExternalLink, PencilLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { downloadLocal } from "./downloads";
import type { Artifact } from "./types";
import { readDiagramViews, type DiagramViews } from "./diagramViews";
import { fitDiagramWidth, MAX_ZOOM, MIN_ZOOM, readDiagramZoom, saveDiagramZoom, stepZoom, type DiagramKind } from "./diagramZoom";

interface ChartProps {
  sourceTools?: React.ReactNode;
  switcher?: React.ReactNode;
  hidden?: boolean;
  artifact?: Artifact;
  drawioArtifact?: Artifact;
  pdfUrl?: string;
  schematicName?: string;
  pageLimit?: number;
  legacyPages?: Map<string, number>;
  bomBanner?: string;
  sourceLabel?: string;
  canEdit?: boolean;
  onEdit?: (kind: "power" | "i2c") => void;
}

const headings = { power: "Power Tree", i2c: "I²C Map", "i2c-block": "I²C map 陽春版" };

function originalSize(svg: SVGSVGElement) {
  const viewBox = svg.viewBox?.baseVal;
  const pixels = (name: string) => Number((svg.getAttribute(name) ?? "").match(/^(\d+(?:\.\d+)?)(?:px)?$/)?.[1]) || 0;
  return { width: pixels("width") || viewBox?.width || 300, height: pixels("height") || viewBox?.height || 150 };
}

function DiagramPanel({ kind, views, sourceTools, switcher, hidden, artifact, drawioArtifact, pdfUrl, pageLimit, bomBanner, sourceLabel, canEdit, onEdit }: ChartProps & { kind: DiagramKind; views: DiagramViews }) {
  const [expanded, setExpanded] = useState<Artifact>();
  const internal = Boolean(views.expanded && expanded === artifact);
  const rendered = internal ? views.expanded : views.compact;
  const diagram = useRef<HTMLDivElement>(null);
  const original = useRef<{ svg: SVGSVGElement; width: number; height: number } | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(() => readDiagramZoom(kind));
  const hasDrawing = Boolean(rendered);
  useLayoutEffect(() => {
    const svg = diagram.current?.querySelector("svg");
    if (!svg) { original.current = null; return; }
    if (original.current?.svg !== svg) original.current = { svg, ...originalSize(svg) };
    const { width, height } = original.current;
    if (!svg.hasAttribute("viewBox")) svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("width", String(Math.round(width * zoom)));
    svg.setAttribute("height", String(Math.round(height * zoom)));
  }, [rendered, zoom]);
  useEffect(() => { saveDiagramZoom(kind, zoom); }, [kind, zoom]);
  useEffect(() => {
    const container = scroll.current;
    if (!container) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      if (event.deltaY || event.deltaX) setZoom(value => stepZoom(value, event.deltaY < 0, 1.1));
    };
    container.addEventListener("wheel", wheel, { passive: false });
    return () => container.removeEventListener("wheel", wheel);
  }, [hasDrawing]);
  const fitWidth = () => {
    if (original.current && scroll.current) setZoom(fitDiagramWidth(scroll.current.clientWidth, original.current.width));
  };

  const [focusTarget, setFocusTarget] = useState<{ key: string; artifact?: Artifact } | null>(null);
  useEffect(() => {
    if (!internal || !focusTarget || focusTarget.artifact !== artifact) return;
    const box = Array.from(diagram.current?.querySelectorAll<SVGGElement>("g[data-key]") ?? [])
      .find(node => node.getAttribute("data-key") === focusTarget.key);
    box?.scrollIntoView({ block: "center", inline: "center" });
    box?.setAttribute("tabindex", "-1");
    box?.focus({ preventScroll: true });
    if (!box) return;
    box.setAttribute("data-diagram-located", "");
    const timer = window.setTimeout(() => box.removeAttribute("data-diagram-located"), 1600);
    return () => { window.clearTimeout(timer); box.removeAttribute("data-diagram-located"); };
  }, [internal, focusTarget, rendered, artifact]);
  const activateNode = (target: Element) => {
    const key = target.closest?.("[data-diagram-internal]")?.getAttribute("data-key");
    if (views.expanded && key) {
      setExpanded(artifact);
      setFocusTarget({ key, artifact });
      return true;
    }
    const page = Number(target.closest?.("[data-pdf-page]")?.getAttribute("data-pdf-page"));
    if (!pdfUrl || !Number.isSafeInteger(page) || page < 1 || (pageLimit !== undefined && page > pageLimit)) return false;
    window.open(`${pdfUrl}#page=${page}`, "_blank", "noopener,noreferrer");
    return true;
  };
  const heading = headings[kind];
  const notes = [...new Set([...views.notes, ...(kind === "power" && bomBanner ? [bomBanner] : [])])];
  return <section hidden={hidden} className="comparison-section comparison-diagram" aria-label={heading}>
    <details className="ac-legend">
      <summary title="展開看圖上的顏色、線條代表什麼，以及這張圖怎麼產生">圖例與讀圖說明<ChevronDown /></summary>
    <div className="ac-legend-body">
    <div className="comparison-section-heading"><div>
      <h2>{heading}</h2>
      {views.title && <p className="comparison-diagram-subtitle">{views.title}</p>}
      {sourceLabel && <p className="comparison-source-path">{sourceLabel}</p>}
      {kind === "power" && <p>這張圖依照接腳與電阻網路推導電源上下游。A／B 比對的 B 版圖也在 Excel 追蹤表的「Power tree 圖」分頁。重新執行檢查就能看到新圖。</p>}
      {kind === "i2c" && !views.noI2c && <p>I²C 檢查目前是測試狀態，規則全部 INFO。A／B 比對的 B 版資料也在 Excel 追蹤表的「I2C map」分頁，內含逐列對照。</p>}
    </div></div>
    {(views.instructions.length > 0 || views.legend.length > 0) && <div className="comparison-report-hints">
      {views.instructions.map((line, i) => <p key={i}>{line}</p>)}
      {views.legend.length > 0 && <ul className="comparison-help">{views.legend.map((line, i) => <li key={i}>{views.samples[i] && <i aria-hidden="true" className={`comparison-legend-sample ${views.samples[i]}`} />}{line}</li>)}</ul>}
    </div>}
    {notes.map(note => <p key={note} className="comparison-notice">{note}</p>)}
    </div></details>
    <div className="ac-chart-row">{sourceTools}{switcher}
    {artifact && <div className="comparison-diagram-tools" role="group" aria-label={`${heading} 圖表工具`}>
      {rendered && <>
        <Button variant="outline" size="icon" title="將這張圖縮小為目前的 1／1.25 倍。" aria-label="縮小圖表" disabled={zoom <= MIN_ZOOM} onClick={() => setZoom(value => stepZoom(value, false))}><ZoomOut /></Button>
        <span aria-label="目前倍率">{Math.round(zoom * 100)}%</span>
        <Button variant="outline" size="icon" title="將這張圖放大為目前的 1.25 倍。" aria-label="放大圖表" disabled={zoom >= MAX_ZOOM} onClick={() => setZoom(value => stepZoom(value, true))}><ZoomIn /></Button>
        <Button variant="outline" title="把圖還原成原始大小" onClick={() => setZoom(1)}>100%</Button>
        <Button variant="outline" title="依照可用寬度調整這張圖，最多放大至 150%。" onClick={fitWidth}>符合寬度</Button>
        {views.expanded && <Button variant="outline" aria-pressed={internal} title="切換整張圖的轉換元件內部 net。" onClick={() => { setFocusTarget(null); setExpanded(internal ? undefined : artifact); }}>顯示 converter 內部 net（{views.internalCount}）</Button>}
      </>}
      <Button variant="outline" title={`下載 ${heading} 的原始 HTML 檔案。`} onClick={() => downloadLocal(artifact.bytes, artifact.name, artifact.mime)}><Download />下載 HTML</Button>
      {drawioArtifact && <Button variant="outline" title={`下載 ${heading} 可編輯的 DRAWIO 檔案。`} onClick={() => downloadLocal(drawioArtifact.bytes, drawioArtifact.name, drawioArtifact.mime)}><Download />下載 DRAWIO</Button>}
      {rendered && <>
        {kind !== "i2c" && <Button variant="outline" disabled={!canEdit || !onEdit} title="在圖表編輯器開啟這一版的圖稿。" onClick={() => { if (canEdit) onEdit?.(kind === "power" ? "power" : "i2c"); }}><PencilLine />編輯此圖</Button>}
        {pdfUrl && <Button asChild variant="outline"><a href={pdfUrl} target="_blank" rel="noopener noreferrer" title="在新分頁開啟這一版的標註線路圖。"><ExternalLink />開啟標註線路圖</a></Button>}
      </>}
    </div>}
    </div>
    {rendered ? <>
      <div ref={scroll} className="comparison-diagram-scroll" onClick={event => { if (activateNode(event.target as Element)) event.preventDefault(); }}
        onKeyDown={event => { if ((event.key === "Enter" || event.key === " ") && activateNode(event.target as Element)) event.preventDefault(); }}>
        <div ref={diagram} className="comparison-svg" dangerouslySetInnerHTML={{ __html: rendered }} />
      </div>
      <p className="sr-only">圖表可以水平捲動。在圖面按住 Ctrl 並滾動滾輪即可縮放。有頁碼連結的節點可以開啟對應的線路圖。</p>
    </> : <div className="comparison-chart-empty">{views.noI2c
      ? views.noI2c.map((line, index) => <p key={index}>{line}</p>)
      : <p>{artifact ? "這份結果沒有可顯示的方框圖，可以下載原始 HTML 查看內容。" : kind === "power" ? "這次沒有產生 Power Tree。請查看解析與輸出提示。" : "這次沒有 I²C 詳細圖。請查看解析提示，並確認 SDA／SCL 接腳名稱與規則設定。"}</p>}</div>}

  </section>;
}

export function ComparisonCharts({ kind, blockArtifact, drawioArtifact, schematic, ...props }: ChartProps & { kind: "power" | "i2c"; blockArtifact?: Artifact; schematic?: Artifact }) {
  const [pageCount, setPageCount] = useState<{ file: Artifact; count: number }>();
  useEffect(() => {
    if (!schematic) return;
    let active = true;
    let destroy: (() => Promise<void>) | undefined;
    void (async () => {
      const { loadComparisonPdfReader } = await import("./pdfResources");
      const openPdf = await loadComparisonPdfReader();
      if (!active) return;
      const task = openPdf(schematic.bytes);
      destroy = () => task.destroy();
      try {
        const pdf = await task.promise;
        if (active) setPageCount({ file: schematic, count: pdf.numPages });
      } finally {
        if (active) { destroy = undefined; await task.destroy(); }
      }
    })().catch(() => { if (active) setPageCount({ file: schematic, count: 0 }); });
    return () => { active = false; void destroy?.().catch(() => {}); };
  }, [schematic]);
  const pageLimit = schematic ? pageCount?.file === schematic ? pageCount.count : 0 : props.pageLimit;
  const { artifact, schematicName, legacyPages } = props;
  const views = useMemo(() => readDiagramViews(artifact, schematicName, kind, legacyPages, pageLimit),
    [artifact, schematicName, kind, legacyPages, pageLimit]);
  const blockViews = useMemo(() => kind === "i2c" && blockArtifact && !views.noI2c
    ? readDiagramViews(blockArtifact, schematicName, "i2c-block", legacyPages, pageLimit) : undefined,
  [kind, blockArtifact, views.noI2c, schematicName, legacyPages, pageLimit]);
  const [simple, setSimple] = useState(false);
  const showBlock = !!blockViews && (simple || !artifact);
  const switcher = kind === "i2c" && <div className="ac-chart-switch">
    <Button variant="outline" aria-pressed={!showBlock} disabled={!artifact && !!blockViews} title={!artifact && !!blockViews ? "這份結果沒有詳細圖，只有陽春版" : "顯示每條匯流排、裝置與位址的完整圖"} onClick={() => setSimple(false)}>詳細圖</Button>
    <Button variant="outline" aria-pressed={showBlock} disabled={!blockViews} title={!blockViews ? "這份結果沒有陽春版" : "只畫匯流排與裝置的簡化方塊圖，可以帶到圖表編輯器修改"} onClick={() => setSimple(true)}>陽春版</Button>
  </div>;
  return <>
    <DiagramPanel hidden={showBlock} switcher={switcher} key={kind} kind={kind} views={views} {...props} pageLimit={pageLimit} drawioArtifact={kind === "power" ? drawioArtifact : undefined} />
    {kind === "i2c" && (blockViews ? <DiagramPanel hidden={!showBlock} switcher={switcher} kind="i2c-block" views={blockViews} {...props} pageLimit={pageLimit} artifact={blockArtifact} drawioArtifact={drawioArtifact} />
      : props.artifact && <section className="ac-block-unavailable" aria-label={headings["i2c-block"]}>

        <p className="comparison-help">{views.noI2c ? "這次沒有 I2C map，所以也沒有陽春版。" : "這份結果沒有可開啟的陽春版。"}</p>
      </section>)}
  </>;
}
