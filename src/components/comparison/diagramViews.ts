import DOMPurify from "dompurify";
import type { Artifact } from "./types";
import type { DiagramKind } from "./diagramZoom";

export interface DiagramViews {
  compact: string;
  expanded: string;
  internalCount: number;
  notes: string[];
  instructions: string[];
  legend: string[];
}

/** Keep engine diagrams as inert SVG; React provides every interactive action. */
export function readDiagramViews(artifact?: Artifact, schematicName?: string, kind: DiagramKind = "power"): DiagramViews {
  const views: DiagramViews = { compact: "", expanded: "", internalCount: 0, notes: [], instructions: [], legend: [] };
  if (!artifact) return views;
  const document = new DOMParser().parseFromString(new TextDecoder().decode(artifact.bytes), "text/html");
  for (const node of document.querySelectorAll("script, style, template, noscript, iframe, object")) node.remove();
  const compact = document.querySelector<SVGSVGElement>("#v-c svg") ?? document.querySelector<SVGSVGElement>("svg");
  const expanded = kind === "power" ? document.querySelector<SVGSVGElement>("#v-e svg") : null;
  // diagram_html.page puts the reading guide first. The detailed I²C renderer
  // follows it with a separate paragraph for the declaration file and its verdicts.
  for (const [index, paragraph] of Array.from(document.querySelectorAll("body > p")).entries()) {
    const text = paragraph.textContent?.trim();
    if (!text) continue;
    if (paragraph.classList.contains("warn") || (kind === "i2c" && index > 0)) {
      views.notes.push(text);
    } else {
      const single = kind === "i2c" && text.match(/單板圖\s*\(沒有比對對象[^)]*\)/)?.[0];
      if (single) views.notes.push(single);
      views.instructions.push(text);
    }
  }
  for (const item of document.querySelectorAll("body > div > .lg")) {
    const text = item.textContent?.trim();
    if (text) views.legend.push(text);
  }
  if (expanded) {
    const toggle = document.querySelector("#showint")?.closest("label")?.textContent;
    const total = toggle?.match(/\((\d+)\)\s*$/);
    // Older drawings may have only the per-converter counts in the compact SVG.
    views.internalCount = total ? Number(total[1]) : Array.from(compact?.querySelectorAll(".intl[data-key]") ?? [])
      .reduce((count, line) => count + Number(line.textContent?.match(/×\s*(\d+)/)?.[1] ?? 0), 0);
  }
  const sanitize = (svg: SVGSVGElement | null) => {
    if (!svg) return "";
    svg.removeAttribute("data-pdf-page");
    svg.removeAttribute("data-diagram-internal");
    for (const node of svg.querySelectorAll("*")) {
      node.removeAttribute("data-pdf-page");
      node.removeAttribute("data-diagram-internal");
    }
    const encodedName = schematicName?.replace(/%/g, "%25").replace(/#/g, "%23");
    for (const anchor of svg.querySelectorAll("a")) {
      const href = anchor.getAttribute("href") || anchor.getAttribute("xlink:href") || "";
      const split = href.lastIndexOf("#page=");
      const filename = href.slice(0, split);
      const page = split >= 0 && schematicName && (filename === schematicName || filename === encodedName)
        ? href.slice(split + "#page=".length) : "";
      if (/^[1-9]\d*$/.test(page) && Number(page) <= 10000) {
        anchor.setAttribute("data-pdf-page", page);
        anchor.setAttribute("tabindex", "0");
        anchor.setAttribute("role", "link");
        anchor.setAttribute("aria-label", `查看線路圖第 ${page} 頁`);
      }
    }
    if (expanded) {
      for (const node of svg.querySelectorAll(".intl[data-key]")) {
        if (!node.getAttribute("data-key")) continue;
        node.setAttribute("data-diagram-internal", "true");
        node.setAttribute("tabindex", "0");
        node.setAttribute("role", "button");
        node.setAttribute("aria-label", "展開並定位這個轉換元件的內部 net");
      }
    }
    return DOMPurify.sanitize(svg.outerHTML, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ["foreignObject", "style", "script"],
      FORBID_ATTR: ["href", "xlink:href"],
      ADD_ATTR: ["data-pdf-page", "data-diagram-internal", "role"],
    });
  };
  views.compact = sanitize(compact);
  views.expanded = sanitize(expanded);
  return views;
}
