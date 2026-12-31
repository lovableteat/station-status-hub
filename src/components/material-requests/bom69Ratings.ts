// An unqualified current or voltage may describe two different ratings.
// Do not infer a device's rating from a similar part number or a reference.
export interface Rating69 {
  note: string;
  confirmed: boolean;
  evidence?: { url: string; checked: string; note: string };
}

const zener = {
  url: "https://www.onsemi.com/download/data-sheet/pdf/nz9f2v4s-d.pdf#page=3",
  checked: "2026-12-31",
  note: "onsemi 第 3 頁，NZ9F3V3ST5G，穩壓 3.32–3.53 V（5 mA），順向壓降上限 0.9 V（10 mA）。",
};

function measurement(text: string, unit: "A" | "V") {
  // Allow "4.7uH2.3A" and "3.35A20%". A number embedded in a part number is not a rating.
  const pattern = new RegExp(String.raw`(?<![\w.])([+-]?(?:\d+\.)?\d+)\s*(m?)${unit}(?=$|[^A-Za-z0-9]|\d+(?:\.\d+)?\s*%)`, "gi");
  const matches = Array.from(text.replace(/((?:\d|\.)[unµμ]H)(?=\d)/gi, "$1 ").matchAll(pattern));
  if (matches.length !== 1) return;
  const [, number, prefix] = matches[0];
  if (prefix === "M") return;
  return Number(number) / (prefix ? 1000 : 1);
}

export function rating69(maker: string, mpn: string, own: string, nv: string): Rating69 | undefined {
  const both = (pattern: RegExp) => pattern.test(own) && pattern.test(nv);
  const unit = both(/\b(?:INDUCTOR|IND|CHOKE)\b/i) ? "A" : both(/\b(?:ZENER|MOSFET)\b/i) ? "V" : undefined;
  if (!unit) return;
  const a = measurement(own, unit), b = measurement(nv, unit);
  if (a === undefined || b === undefined || a === b) return;
  const values = `69 寫 ${a} ${unit}，NV 寫 ${b} ${unit}`;
  if (maker === "ONSEMI" && mpn === "NZ9F3V3ST5G" && a === 3.3 && b === 0.9
    && both(/\bZENER\b/i) && !/\b(?:VF|FORWARD|VZ)\b/i.test(own + " " + nv)) {
    return { confirmed: true, note: "69 的 3.3 V 是穩壓等級，NV 的 0.9 V 是順向壓降上限，兩者可同時成立。", evidence: zener };
  }
  if (maker === "CYNTEC" && mpn === "HMLQ25201B-2R2MSR-83" && unit === "A" && a === 3.35 && b === 2.4) {
    return { confirmed: false, note: values + "。基本型號分別列為飽和電流與溫升電流，尚缺 -83 版規格書。", evidence: {
      url: "https://www.cyntec.com/upfile/products/download/HMLQ25201B-000%20%28A5%29.pdf#page=2",
      checked: "2026-12-31", note: "僅供參考。Cyntec 第 2 頁只列 HMLQ25201B-2R2MSR，未列 -83。",
    } };
  }
  return { confirmed: false, note: values + (unit === "A"
    ? "。請查完整型號的規格書，確認兩邊指的是溫升電流還是飽和電流。"
    : "。請查完整型號的規格書，確認兩邊指的是哪兩端的電壓。") };
}
