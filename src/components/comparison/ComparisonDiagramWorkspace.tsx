import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import ComparisonDiagramEditor, { type DiagramEditorProps } from "./ComparisonDiagramEditor";
import DrawioDiagramEditor from "./DrawioDiagramEditor";
import { createBlankDrawioDocument, validateDrawioXml, type DrawioDocument } from "./drawioDocument";
import { diagramToDrawioXml } from "./diagramDrawioExport";
import type { DiagramDocument } from "./diagramModel";

export default function ComparisonDiagramWorkspace(props: DiagramEditorProps) {
  const generated = useMemo(() => {
    if (!props.initialSource || !props.session) return undefined;
    const { kind, revision } = props.initialSource;
    const artifact = props.session.result.artifacts.find(item => item.key === `${kind === "power" ? "power" : "i2c"}_drawio_${revision}`);
    if (!artifact) return undefined;
    try {
      const xml = validateDrawioXml(new TextDecoder("utf-8", { fatal: true }).decode(artifact.bytes));
      return { ...createBlankDrawioDocument(`${props.session.projectName} · ${kind === "power" ? "Power Tree" : "I²C Map"} · ${props.session.result.meta[revision].label}`.slice(0, 240)), xml };
    } catch { return undefined; }
  }, [props.initialSource, props.session]);
  const [engine, setEngine] = useState<"drawio" | "quick">(() => props.initialSource && !generated ? "quick" : "drawio");
  const [converted, setConverted] = useState<DrawioDocument>();
  const [quickSource, setQuickSource] = useState<{ sessionId: string; source: NonNullable<typeof props.initialSource> }>();
  const [consumedSource, setConsumedSource] = useState<typeof props.initialSource>();
  // A new source navigation takes priority over the previously selected editor.
  const incoming = props.initialSource && props.initialSource !== consumedSource;
  const selected = incoming ? generated ? "drawio" : "quick" : engine;
  const openNative = (document: DiagramDocument) => {
    setConverted({ ...createBlankDrawioDocument(document.title), xml: diagramToDrawioXml(document) });
    setEngine("drawio");
  };
  const consume = () => {
    setConsumedSource(props.initialSource);
    props.onSourceConsumed?.();
  };
  const keepSourceForQuickEditor = () => {
    if (incoming && props.initialSource && props.session) {
      setQuickSource({ sessionId: props.session.id, source: props.initialSource });
      consume();
    }
  };
  const pendingQuickSource = quickSource?.sessionId === props.session?.id ? quickSource?.source : undefined;
  return <div className="comparison-diagram-workspace">
    {selected === "quick" && <div className="diagram-engine-tools"><span>快速繪圖</span><Button variant="outline" title="改用 draw.io 編輯器，圖形比較多" onClick={() => { setEngine("drawio"); setConsumedSource(props.initialSource); }}>DRAWIO 完整圖形庫</Button></div>}
    {selected === "drawio" ? <DrawioDiagramEditor key={props.accountId} accountId={props.accountId} canEdit={props.canEdit}
      capturePersistence={props.capturePersistence} initialDocument={incoming ? generated : converted}
      onInitialConsumed={() => { keepSourceForQuickEditor(); setEngine("drawio"); setConverted(undefined); }}
      onQuickEditor={() => { keepSourceForQuickEditor(); setEngine("quick"); }} />
      : <ComparisonDiagramEditor {...props} initialSource={props.initialSource ?? pendingQuickSource}
        onSourceConsumed={() => { setQuickSource(undefined); if (incoming) { setEngine("quick"); consume(); } }}
        onOpenDrawio={openNative} />}
  </div>;
}
