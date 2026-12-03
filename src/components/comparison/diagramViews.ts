import DOMPurify from "dompurify";
import type { Artifact } from "./types";
import type { DiagramKind } from "./diagramZoom";

export interface DiagramViews {
  title: string;
  compact: string;
  expanded: string;
  internalCount: number;
  notes: string[];
  instructions: string[];
  legend: string[];
  samples: string[];
  noI2c?: string[];
}

/** Earlier A diagrams omitted links. Use only the saved A model and its own physical-page index. */
export function legacyDiagramPages(index?: Artifact, tree?: Record<string, unknown>, map?: Record<string, unknown>): Map<string, number> {
  const pages = new Map<string, number>();
  if (!index || index.bytes.byteLength > 32 * 1024 * 1024) return pages;
  try {
    const physical = JSON.parse(new TextDecoder().decode(index.bytes))?.page_map;
    if (!physical || typeof physical !== "object") return pages;
    const add = (key: string, logical: unknown) => {
      if (typeof logical !== "number" && typeof logical !== "string") return;
      const page = physical[logical];
      if (Number.isSafeInteger(page) && page > 0 && !pages.has(key)) pages.set(key, page);
    };
    if (Array.isArray(tree?.edges)) for (const edge of tree.edges) {
      if (typeof edge?.conv === "string" && typeof edge.rail_out === "string") add(["conv", edge.conv, edge.rail_out].join("|"), edge.page);
    }
    if (map?.devices && typeof map.devices === "object") for (const [ref, device] of Object.entries(map.devices)) {
      if (device && typeof device === "object" && "page" in device) add(ref, device.page);
    }
  } catch { /* An old or unreadable annotation index provides no verifiable page. */ }
  return pages;
}

/** Keep engine diagrams as inert SVG; React provides every interactive action. */
export function readDiagramViews(artifact?: Artifact, schematicName?: string, kind: DiagramKind = "power", legacyPages?: Map<string, number>, pageLimit = Number.MAX_SAFE_INTEGER): DiagramViews {
  const views: DiagramViews = { title: "", compact: "", expanded: "", internalCount: 0, notes: [], instructions: [], legend: [], samples: [] };
  if (!artifact) return views;
  const document = new DOMParser().parseFromString(new TextDecoder().decode(artifact.bytes), "text/html");
  if (kind === "i2c" && document.body.hasAttribute("data-autocheck-no-i2c")) {
    views.title = document.querySelector("body > h3")?.textContent?.trim() ?? "";
    views.noI2c = Array.from(document.querySelectorAll("body > p"), item => item.textContent?.trim() ?? "").filter(Boolean);
    return views;
  }
  for (const node of document.querySelectorAll("script, style, template, noscript, iframe, object")) node.remove();
  views.title = document.querySelector("body > h1")?.textContent?.trim() ?? "";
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
      const guide = single ? text.replace(single + "；", "").replace(single, "").trim() : text;
      if (guide) views.instructions.push(guide);
    }
  }
  for (const item of document.querySelectorAll("body > div > .lg")) {
    const text = item.textContent?.trim();
    if (text) {
      views.legend.push(text);
      const styles: [RegExp, string][] = kind === "power"
        ? [[/^一般/, "normal"], [/灰框/, "dnp"], [/diode/, "diode"], [/^綠/, "added"], [/^黃/, "changed"], [/紅虛線/, "removed"], [/粗框/, "orphan"]]
        : [[/^SDA$/, "sda"], [/^SCL$/, "scl"], [/^接點/, "junction"], [/電阻 DNP/, "resistor-dnp"], [/元件 DNP/, "i2c-dnp"], [/位址衝突/, "conflict"]];
      views.samples.push(styles.find(([label]) => label.test(text))?.[1] ?? "");
    }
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
      if (/^[1-9]\d*$/.test(page) && Number.isSafeInteger(Number(page)) && Number(page) <= pageLimit) {
        anchor.setAttribute("data-pdf-page", page);
        anchor.setAttribute("tabindex", "0");
        anchor.setAttribute("role", "link");
        anchor.setAttribute("aria-label", `查看線路圖第 ${page} 頁`);
      }
    }
    if (schematicName && legacyPages?.size && !svg.querySelector("[data-pdf-page]")) {
      const boxes = kind === "power" ? svg.querySelectorAll("g.box[data-key]") : kind === "i2c"
        ? svg.querySelectorAll("g.box > text:first-of-type") : svg.querySelectorAll('rect + text[text-anchor="middle"]');
      for (const node of boxes) {
        const ref = kind === "power" ? node.getAttribute("data-key") : node.textContent?.trim().split(/\s+/)[0];
        const page = ref && legacyPages.get(ref);
        if (!page || page > pageLimit) continue;
        node.setAttribute("data-pdf-page", String(page));
        node.setAttribute("tabindex", "0");
        node.setAttribute("role", "link");
        node.setAttribute("aria-label", `查看線路圖第 ${page} 頁`);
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
