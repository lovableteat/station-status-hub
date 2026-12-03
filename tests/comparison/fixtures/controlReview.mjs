import { jsPDF } from "jspdf";
import { CONTROL_COLUMNS, CONTROL_INTRO } from "../../../src/components/comparison/controlSignals.ts";

export const shortKey = "CTRL_PULL_NONE|CARD_RST";
export const longKey = shortKey + "_N";

export function reviewSession(single = false) {
  const pdf = new jsPDF();
  pdf.text("TEST BOARD", 25, 25);
  for (const net of ["CARD_RST", "CARD_RST_N"]) {
    pdf.addPage();
    pdf.text(net, 25, 25);
    if (net === "CARD_RST") pdf.rect(23, 18, 37, 10);
  }
  const bytes = pdf.output("arraybuffer");
  const waiting = (net, key, n) => ({
    ...Object.fromEntries(CONTROL_COLUMNS.warn.map(column => [column, ""])),
    Net: net, "#": key ? "#" + n : "", 頁: n + 1, _key: key, _status: key ? (single ? "單板" : "NEW") : "",
  });
  const warn = [waiting("CARD_RST", shortKey, 1), waiting("CARD_RST_N", longKey, 2), waiting("FAN_EN", "", 0)];
  const all = warn.map(row => ({
    ...Object.fromEntries(CONTROL_COLUMNS.all.map(column => [column, ""])),
    Net: row.Net, 狀態: "NONE", 分級: "N1", 出板位置: "J1.1", "IC 連接端點": "U1.1",
    頁: row.頁, _key: row._key, _status: row._status,
  }));
  const rows = [shortKey, longKey].map((key, index) => ({
    key, gid: String(index + 1), category: "NETRULE", rule: "CTRL_PULL_NONE", severity: "WARN", status: "NEW",
    page: index + 1, page_title: "TEST", refdes: ["U1", "J1"], pins: [], nets: [key.split("|")[1]],
    title: "確認 " + key.split("|")[1], detail: "請核對本板上下拉。", related: [], dest: "item" + index,
  }));
  const b = { label: "B1", sources: [] };
  const a = single ? b : { label: "A1", sources: [] };
  return {
    version: 1, projectName: "TEST", id: JSON.stringify(["TEST", a.label, b.label]), savedAt: "2026-12-03T01:00:00.000Z",
    replies: {}, history: [], lastReviewKey: longKey,
    result: {
      mode: single ? "single" : "compare", meta: { tool_version: "test", generated: "2026-12-03", a, b },
      findings: [], rows: single ? [] : rows, overview: [], capRows: [], railTodo: [], railDomain: [], powerTree: {}, powerTreeA: {},
      i2cMap: { buses: [{ bid: "Bus 1" }, { bid: "Bus 2" }] }, i2cMapA: {}, inputIssues: [], warnings: [], library: [],
      i2cMissing: [["Bus 1", "U10"], ["Bus 2", "U2"], ["Bus 2", "U10"]].map(([bus, refdes]) =>
        ({ bus, refdes, symbol: "TEST_IO", bom: "", states: "A0=0", note: "庫裡還沒有位址表" })),
      ctrlPull: {
        label: b.label, generated: "2026-12-03", single, summary: "", intro: CONTROL_INTRO,
        coverage: { hit_nodes: 3, NONE: 3, N1: 3, warn: 2, connectors: { J: 3 } },
        limits: [], listTokens: ["GPIO"], gpioComplete: true, listTokensEmpty: false, hasPdf: true,
        annotated: single ? { rows: 2, located: 2, boxed: 1 } : {},
        tables: { warn, gpio: [], unknown: [], all },
      },
      artifacts: [
        { key: "schematic", name: "TEST_schematic_B1.pdf", mime: "application/pdf", bytes },
        { key: "annotations", name: "TEST_schematic_B1.annotations.json", mime: "application/json",
          bytes: new TextEncoder().encode(JSON.stringify({ rows: {
            [shortKey]: { n: 1, pdf_page: 2, boxed: true }, [longKey]: { n: 2, pdf_page: 3, boxed: false },
          } })).buffer },
      ],
    },
  };
}
