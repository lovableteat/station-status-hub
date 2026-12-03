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
            [shortKey]: { n: 1, pdf_page: 2, boxed: true, found: ["CARD_RST"] }, [longKey]: { n: 2, pdf_page: 3, boxed: false },
          } })).buffer },
      ],
    },
  };
}

// One invented finding spans ten refs and three tracking keys. One child has a parent in a different finding.
export function findingSession() {
  const session = reviewSession();
  const refs = Array.from({ length: 10 }, (_, i) => "U" + (i + 1));
  const finding = (id, severity, status, category, rule, title, refdes, page) => ({
    id, key: id + "|paper", severity, status, category, rule, title, refdes, page,
    detail: title + "的測試細節", page_title: "測試板", nets: ["PAPER_NET"], pins: ["U1.1", "U1.2"],
  });
  const first = finding("F-1", "WARN", "NEW", "DRC", "PIN_ISOLATED", "請核對測試板的接腳", refs, 7);
  const other = finding("F-10", "ERROR", "CHANGE", "CONN", "NET_SHORTED", "兩條測試線相連", ["J2"], 3);
  const info = finding("F-20", "INFO", "EXISTING", "PART", "PART_ADDED", "既有的測試元件", ["C5"], null);
  session.result.findings = [first, other, info];
  session.result.ruleNames = { PIN_ISOLATED: "接腳孤立", NET_SHORTED: "網路短接", PART_ADDED: "新增元件" };
  const track = (f, key, parent = "", children = []) => ({
    key, gid: f.id, parent, children, title: f.title + " " + key, severity: f.severity, status: f.status, category: f.category,
    rule: f.rule, refdes: f.refdes.slice(0, 1), nets: f.nets, pins: f.pins, page: f.page, page_title: f.page_title, detail: f.detail, related: [], dest: key,
  });
  session.result.rows = [track(other, "outside", "", ["cross"]), track(first, "root", "", ["pin-two"]),
    track(first, "pin-two", "root"), track(first, "cross", "outside"), track(info, "info")];
  session.lastReviewKey = "pin-two";
  session.result.meta.generated = "2026-12-01 13:45:56";
  session.replies.root = { disp: "修改", owner: "測試組", target_rev: "B2", note: "保留原備註", filled: "2026-12-01" };
  const schematic = session.result.artifacts[0];
  const locations = (a) => ({
    key: a ? "annotations_a" : "annotations", name: a ? "paper-a.json" : "paper-b.json", mime: "application/json",
    bytes: new TextEncoder().encode(JSON.stringify({ rows: {
      root: { pdf_page: 2, boxed: true, centre_top: [32, 40] },
      "pin-two": { pdf_page: a ? null : 3, boxed: false },
      outside: { pdf_page: 3, boxed: true }, cross: { pdf_page: null }, info: { pdf_page: null },
    } })).buffer,
  });
  session.result.artifacts = [schematic, { ...schematic, key: "schematic_a", name: "paper-a.pdf" }, locations(true), locations(false)];
  return session;
}

export function wordedFindingSession() {
  const session = findingSession();
  const { result } = session;
  result.wordingMode = "zh";
  result.pdfWording = "no-cjk";
  result.findingWording = [
    { index: 1, tag: "請修改", title: "拆開兩條誤接的測試線", detail: "依假板的接線圖分開兩條線。" },
    { index: 0, tag: "請確認", title: "確認假板接腳的接法", detail: "查閱假板接腳的實際用途。" },
    { index: 2, tag: "備查", title: "記錄假板既有元件", detail: "既有料件保留供查閱。" },
  ];
  for (const row of result.rows) {
    const { tag, title, detail } = result.findingWording.find(item => result.findings[item.index].id === row.gid);
    row.wording = { tag, title: `【${tag}】${title}`, detail };
  }
  return session;
}
