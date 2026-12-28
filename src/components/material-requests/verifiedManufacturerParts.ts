import type { BomSpec } from "./bomCompareSpec.ts";

/** Only exact order codes with a dated source from the manufacturer. Values use BomSpec units. */
export const verifiedManufacturerParts: {
  maker: string;
  mpn: string;
  url: string;
  checked: string;
  note?: string;
  spec: BomSpec;
}[] = [
  {
    maker: "WALSIN",
    mpn: "WR04X5761FTLZ",
    url: "https://www.passivecomponent.com/product-search/chipr/?c2VyaWVzPV89VGhpY2sgRmlsbSBHZW5lcmFsIFB1cnBvc2UgQW50aS1TdWxmdXJhdGlvbiBDaGlwLVJlc2lzdG9yIChBdXRvbW90aXZlKQ%3D%3D=&pg=722",
    checked: "2026-12-28",
    spec: { kind: "resistor", value: 5760, tolerance: 1, size: "0402", power: 1 / 16 },
  },
  {
    maker: "SAMSUNG",
    mpn: "CL05X105KA5NQNC",
    url: "https://product.samsungsem.com/mlcc/CL05X105KA5NQN.do",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 1e-6, voltage: 25, tolerance: 10, size: "0402", dielectric: "X6S" },
  },
  {
    maker: "SAMSUNG",
    mpn: "CL21B106KOQNNNE",
    url: "https://product.samsungsem.com/mlcc/CL21B106KOQNNN.do",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 10e-6, voltage: 16, tolerance: 10, size: "0805", dielectric: "X7R" },
  },
  {
    maker: "SAMSUNG",
    mpn: "CL32Y106KCVZNWE",
    url: "https://product.samsungsem.com/mlcc/CL32Y106KCVZNW.do",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 10e-6, voltage: 100, tolerance: 10, size: "1210", dielectric: "X7S" },
  },
  {
    maker: "SAMSUNG",
    mpn: "CL05B104KA5NNNC",
    url: "https://product.samsungsem.com/mlcc/CL05B104KA5NNN.do",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 100e-9, voltage: 25, tolerance: 10, size: "0402", dielectric: "X7R" },
  },
  {
    maker: "SAMSUNG",
    mpn: "CL05C102JB5NNNC",
    url: "https://product.samsungsem.com/mlcc/CL05C102JB5NNN.do",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 1e-9, voltage: 50, tolerance: 5, size: "0402", dielectric: "C0G" },
  },
  {
    maker: "SAMSUNG",
    mpn: "CL10X475KO8NRNC",
    url: "https://product.samsungsem.com/mlcc/CL10X475KO8NRN.do",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 4.7e-6, voltage: 16, tolerance: 10, size: "0603", dielectric: "X6S" },
  },
  {
    maker: "TAIYO",
    mpn: "MSAST105AC6105KFNA01",
    url: "https://ds.yuden.co.jp/TYCOMPAS/or/detail?pn=MSAST105AC6105KFNA01&u=I",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 1e-6, voltage: 25, tolerance: 10, size: "0402", dielectric: "X6S" },
  },
  {
    maker: "TAIYO",
    mpn: "MSASE168BC6475KTNA01",
    url: "https://ds.yuden.co.jp/TYCOMPAS/or/detail?pn=MSASE168BC6475KTNA01&u=M",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 4.7e-6, voltage: 16, tolerance: 10, size: "0603", dielectric: "X6S" },
  },
  {
    maker: "TAIYO",
    mpn: "MSASH32MAC7106KPCA01",
    url: "https://ds.yuden.co.jp/TYCOMPAS/or/detail?pn=MSASH32MAC7106KPCA01&u=I",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 10e-6, voltage: 100, tolerance: 10, size: "1210", dielectric: "X7S" },
  },
  {
    maker: "YAGEO",
    mpn: "PE0603FRE070R005L",
    url: "https://yageogroup.com/component-documentation/download/specsheet/PE0603FRE070R005L",
    checked: "2026-12-28",
    spec: { kind: "resistor", value: 0.005, tolerance: 1, size: "0603", power: 0.1 },
  },
  {
    maker: "YAGEO",
    mpn: "AF0402FR-075K76L",
    url: "https://yageogroup.com/component-documentation/download/specsheet/AF0402FR-075K76L",
    checked: "2026-12-28",
    spec: { kind: "resistor", value: 5760, tolerance: 1, size: "0402", power: 0.063 },
  },
  {
    maker: "YAGEO",
    mpn: "CC0402KRX6S8BB105",
    url: "https://yageogroup.com/component-documentation/download/specsheet/CC0402KRX6S8BB105",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 1e-6, voltage: 25, tolerance: 10, size: "0402", dielectric: "X6S" },
  },
  {
    maker: "YAGEO",
    mpn: "CC0805KKX7R7BB106",
    url: "https://yageogroup.com/component-documentation/download/specsheet/CC0805KKX7R7BB106",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 10e-6, voltage: 16, tolerance: 10, size: "0805", dielectric: "X7R" },
  },
  {
    maker: "YAGEO",
    mpn: "CC0402KRX7R8BB104",
    url: "https://yageogroup.com/component-documentation/download/specsheet/CC0402KRX7R8BB104",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 100e-9, voltage: 25, tolerance: 10, size: "0402", dielectric: "X7R" },
  },
  {
    maker: "YAGEO",
    mpn: "CC0402JRNPO9BN102",
    url: "https://yageogroup.com/component-documentation/download/specsheet/CC0402JRNPO9BN102",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 1e-9, voltage: 50, tolerance: 5, size: "0402", dielectric: "C0G" },
  },
  {
    maker: "SAMSUNG",
    mpn: "CL21X106KOQNNNE",
    url: "https://product.samsungsem.com/mlcc/CL21X106KOQNNN.do",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 10e-6, voltage: 16, tolerance: 10, size: "0805", dielectric: "X6S" },
  },
  {
    maker: "SAMSUNG",
    mpn: "CL32Y106KCV6NWE",
    url: "https://product.samsungsem.com/mlcc/CL32Y106KCV6NW.do",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 10e-6, voltage: 100, tolerance: 10, size: "1210", dielectric: "X7S" },
  },
  {
    maker: "SAMSUNG",
    mpn: "CL05B102KB5NNNC",
    url: "https://product.samsungsem.com/mlcc/CL05B102KB5NNN.do",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 1e-9, voltage: 50, tolerance: 10, size: "0402", dielectric: "X7R" },
  },
  {
    maker: "TAIYO",
    mpn: "LMK107AC6475KA-T",
    url: "https://ds.yuden.co.jp/TYCOMPAS/ut/detail?pn=MSASL168AC6475KTNA01&u=I",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 4.7e-6, voltage: 10, tolerance: 10, size: "0603", dielectric: "X6S" },
  },
  {
    maker: "TAIYO",
    mpn: "EMK105C6105KV-F",
    url: "https://ds.yuden.co.jp/TYCOMPAS/or/detail?pn=MSASE105SC6105KFNA01&u=I",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 1e-6, voltage: 16, tolerance: 10, size: "0402", dielectric: "X6S" },
  },
  {
    maker: "TAIYO",
    mpn: "EMK212BC6106KG-T",
    url: "https://ds.yuden.co.jp/TYCOMPAS/or/detail?pn=MSASE21GBC6106KTNA01&u=M",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 10e-6, voltage: 16, tolerance: 10, size: "0805", dielectric: "X6S" },
  },
  {
    maker: "YAGEO",
    mpn: "CC0805KKX6S7BB106",
    url: "https://yageogroup.com/component-documentation/download/specsheet/CC0805KKX6S7BB106",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 10e-6, voltage: 16, tolerance: 10, size: "0805", dielectric: "X6S" },
  },
  {
    maker: "YAGEO",
    mpn: "CC0402KRX7R9BB102",
    url: "https://yageogroup.com/component-documentation/download/specsheet/CC0402KRX7R9BB102",
    checked: "2026-12-28",
    spec: { kind: "capacitor", value: 1e-9, voltage: 50, tolerance: 10, size: "0402", dielectric: "X7R" },
  },
  {
    maker: "PDC",
    mpn: "FP32X106K101EGG",
    url: "https://www.pdc.com.tw/storage/architecture/product~~19/product~~106/product~~150/FP_Series.pdf#page=3",
    checked: "2026-12-28",
    note: "依原廠第 3 頁編碼表、第 12 頁規格表解讀",
    spec: { kind: "capacitor", value: 10e-6, voltage: 100, tolerance: 10, size: "1210", dielectric: "X7R" },
  },
];
