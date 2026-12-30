"""Validator (design v0.2 §7.4, DR01/DR02/DR10/DR12/DR15).

Issue levels:
  ERROR  blocks publish: broken structure (sheet / column / duplicate key / dangling reference), or a bad value in a
         row that WOULD be adopted (signed / seed). `ds sign` also refuses to hash a row with an ERROR.
  DRAFT  a bad value in a row that is not adopted yet (draft, unsigned): listed so it is fixed before signing.
  WARN   worth a look, never blocks (pin table incomplete, address pin name not in the pin table ...).
"""
from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass

from . import parse
from .convert import sheet
from .mpn import package_codes, reads_package
from .schema import (
    ACQ,
    APPLY,
    ETYPE,
    I2C_MODE,
    INT_PULL,
    NC_HANDLING,
    SEED_OK,
    SEED_UNVERIFIED,
    SHEETS,
    SIGN,
    SIGNED_SHEETS,
)
from .sign import Index, state, usable

# the rules read these numbers in this unit: a DICT edit must not rescale them (VIH ... CI: the coming 'pull too weak' rule)
ENGINE_UNITS = {"VOL": "V", "VIL": "V", "VIH": "V", "II_MAX": "µA", "IOZ_MAX": "µA", "CI": "pF", "RPU_INTERNAL": "kΩ",
                "RPD_INTERNAL": "kΩ"}
# the column that must be filled, and why
RATIO_IN = {"VIL": "max", "VIH": "min"}      # the one column where 'n×VCC' is compiled
NEEDS = {"VIH": (("min",), "VIH 要有 min（接收端判高的下限；可寫 2.0 或 0.7×VCC）"),
         "II_MAX": (("max",), "輸入漏電要有 max（±5 就填 5；只有 typ 不能當上限）"),
         "IOZ_MAX": (("max",), "輸出關斷漏電要有 max（±10 就填 10；只有 typ 不能當上限）"),
         "CI": (("typ", "max"), "每腳電容要有 max 或 typ（datasheet 只給 typ 就只填 typ，不要搬到 max）"),
         "RPU_INTERNAL": (("min", "typ"), "內建電阻要有 min 或 typ（min 是最強的情況）"),
         "RPD_INTERNAL": (("min", "typ"), "內建電阻要有 min 或 typ（min 是最強的情況）")}


def _unit(s: str) -> str:
    return re.sub("[µμ]", "u", (s or "").strip()).replace("\u2126", "Ω")     # two code points each for micro and ohm


@dataclass
class Issue:
    level: str      # ERROR / DRAFT / WARN
    sheet: str
    row: int        # Excel row number (header = 1); 0 = whole sheet
    part_id: str
    msg: str

    def text(self) -> str:
        where = f"{self.sheet}" + (f" 第 {self.row} 列" if self.row else "") + (f" {self.part_id}" if self.part_id else "")
        return f"[{self.level}] {where}: {self.msg}"


SEED_PREFIX = "S"          # seed parts (built-in I2C library) are S0001.. ; datasheet parts P0001..


def validate(doc: dict) -> list[Issue]:
    out: list[Issue] = []
    names = {sh["name"]: sh for sh in doc.get("sheets") or []}
    for n in SHEETS:
        if n not in names:
            out.append(Issue("ERROR", n, 0, "", "少了這個分頁"))
            continue
        miss = [c for c in SHEETS[n]["cols"] if c not in names[n]["columns"]]
        if miss:
            out.append(Issue("ERROR", n, 0, "", f"少欄位：{', '.join(miss)}（舊範本請先跑 ds migrate）"))
    if any(i.level == "ERROR" for i in out):
        return out
    ix = Index(doc)

    def add(level, sh, i, row, msg):
        lv = level
        if level == "ERROR" and sh in SIGNED_SHEETS and row is not None and not _adopted(sh, row, ix):
            lv = "DRAFT"
        out.append(Issue(lv, sh, i, (row or {}).get("part_id", ""), msg))

    # enums, keys, signature sanity
    for n in SIGNED_SHEETS + ("DICT", "CATEGORY"):
        seen = Counter()
        for i, r in enumerate(sheet(doc, n), 2):
            if not r:
                continue
            k = tuple((r.get(c) or "").strip() for c in SHEETS[n]["key"])
            if not all(k[:1]):
                out.append(Issue("ERROR", n, i, r.get("part_id", ""), f"鍵欄位 {SHEETS[n]['key'][0]} 空白"))
                continue
            seen[k] += 1
            if seen[k] == 2:
                out.append(Issue("ERROR", n, i, r.get("part_id", ""), f"鍵重複：{' / '.join(k)}"))
            if n not in SIGNED_SHEETS:
                continue
            for col, allowed in (("取得狀態", ACQ), ("簽核狀態", SIGN), ("適用性", APPLY)):
                v = (r.get(col) or "").strip()
                if v and v not in allowed:
                    add("ERROR", n, i, r, f"{col}「{v}」不在清單（{'/'.join(allowed)}）")
            s = (r.get("簽核狀態") or "").strip()
            if s in (SEED_OK, SEED_UNVERIFIED) and not (r.get("part_id") or "").startswith(SEED_PREFIX):
                out.append(Issue("ERROR", n, i, r.get("part_id", ""), f"「{s}」只給內建庫種子（part_id S 開頭）用"))
            st = state(n, r, ix)
            if s == "已簽核" and st == "未簽":
                out.append(Issue("WARN", n, i, r.get("part_id", ""), "標了已簽核但簽核人／簽核日（YYYY-MM-DD）不全，不算簽"))
            if s == "已簽核" and st == "失效待重簽":
                out.append(Issue("WARN", n, i, r.get("part_id", ""), "簽核雜湊對不上：失效待重簽"))
            if (r.get("適用性") or "").strip() == "不適用" and st not in ("已簽核",) and s not in (SEED_OK, SEED_UNVERIFIED):
                out.append(Issue("WARN", n, i, r.get("part_id", ""), "標不適用但沒簽核：不適用要 RD 簽才算（AI 不得自標）"))
            if (r.get("取得狀態") or "").strip() in ("未填", "未找到") and s == "已簽核":
                out.append(Issue("WARN", n, i, r.get("part_id", ""), "取得狀態是未填／未找到，簽了也不會採用"))

    parts = ix.part
    for i, r in enumerate(sheet(doc, "PART"), 2):
        if not r:
            continue
        full, rx = (r.get("完整MPN") or "").strip(), (r.get("mpn_regex(已簽核才用)") or "").strip()
        if not full and not rx:
            add("ERROR", "PART", i, r, "完整MPN 跟 mpn_regex 都空白，比對不到任何料")
        if rx:
            try:
                re.compile(rx)
            except re.error as x:
                add("ERROR", "PART", i, r, f"mpn_regex 錯：{x}")

    # PACKAGE codes: can the engine read the package from a part number? (P1-1)
    for pid, r in ix.part.items():
        full = (r.get("完整MPN") or "").strip()
        pks = {k[1]: {"codes": package_codes(k[1], x.get("原廠封裝代碼") or "")} for k, x in ix.package.items() if k[0] == pid}
        if full and pks and not reads_package(full, pks):
            out.append(Issue("WARN", "PART", 0, pid, f"從 {full} 認不出是哪個封裝（{'、'.join(sorted(pks))}）：在 PACKAGE 的"
                             "原廠封裝代碼補上料號裡的封裝字母（例 SOT-23-5 / DBV）；沒補就只靠腳號加腳名認"))

    # PACKAGE
    pkg_pins: dict[tuple[str, str], list[str]] = {}
    for i, r in enumerate(sheet(doc, "PACKAGE"), 2):
        if not r:
            continue
        pid = r.get("part_id", "").strip()
        if pid not in parts:
            out.append(Issue("ERROR", "PACKAGE", i, pid, "part_id 不在 PART"))
        pins, e = parse.pin_set(r.get("物理腳號集合", ""))
        if e:
            add("ERROR", "PACKAGE", i, r, f"物理腳號集合：{e}")
            continue
        pkg_pins[(pid, r.get("package_id", "").strip())] = pins
        n = (r.get("腳數") or "").strip()
        if n and n != str(len(pins)):
            add("ERROR", "PACKAGE", i, r, f"腳數 {n} 跟物理腳號集合 {len(pins)} 支不同")

    # PIN
    pin_rows: dict[tuple[str, str], dict[str, dict]] = {}
    for i, r in enumerate(sheet(doc, "PIN"), 2):
        if not r:
            continue
        pid, pkg, no = (r.get("part_id") or "").strip(), (r.get("package_id") or "").strip(), (r.get("腳號") or "").strip()
        if (pid, pkg) not in ix.package:
            out.append(Issue("ERROR", "PIN", i, pid, f"封裝 {pkg} 不在 PACKAGE"))
            continue
        pin_rows.setdefault((pid, pkg), {})[no] = r
        if (pid, pkg) in pkg_pins and no not in pkg_pins[(pid, pkg)]:
            add("ERROR", "PIN", i, r, f"腳號 {no} 不在封裝 {pkg} 的物理腳號集合")
        et = (r.get("電氣型態") or "").strip()
        if not et:
            add("ERROR", "PIN", i, r, "電氣型態空白（LDO／eFuse／限流開關／TVS 的類比腳填 ANALOG）")
        if et and et not in ETYPE:
            add("ERROR", "PIN", i, r, f"電氣型態「{et}」不在清單")
        nc = (r.get("NC處理") or "").strip()
        ip = (r.get("內建上下拉") or "").strip()
        if ip and ip not in INT_PULL:
            add("ERROR", "PIN", i, r, f"內建上下拉「{ip}」不在清單（{'／'.join(INT_PULL)}）；阻值填在 PARAM 的 RPU_INTERNAL／RPD_INTERNAL")
        if nc and nc not in NC_HANDLING:
            add("ERROR", "PIN", i, r, f"NC處理「{nc}」不在清單")
        if not (r.get("datasheet腳名") or "").strip():
            add("ERROR", "PIN", i, r, "datasheet腳名空白（引擎靠它跟符號腳名核對）")
    for (pid, pkg), rows in pin_rows.items():
        want = pkg_pins.get((pid, pkg))
        if want is not None and set(rows) != set(want):
            miss = [p for p in want if p not in rows]
            if miss:
                out.append(Issue("WARN", "PIN", 0, pid, f"封裝 {pkg} 還有 {len(miss)} 支腳沒列：{', '.join(miss[:8])}"
                                 + (" ..." if len(miss) > 8 else "")))

    # POWER_DOMAIN: PWR pins must be PWR pins of this part / package
    for i, r in enumerate(sheet(doc, "POWER_DOMAIN"), 2):
        if not r:
            continue
        pid, pkg = (r.get("part_id") or "").strip(), (r.get("package_id") or "").strip()
        if (pid, pkg) not in ix.package:
            out.append(Issue("ERROR", "POWER_DOMAIN", i, pid, f"封裝 {pkg!r} 不在 PACKAGE"))
            continue
        pw = parse.names(r.get("PWR 腳號", ""))
        if not pw:
            add("ERROR", "POWER_DOMAIN", i, r, "PWR 腳號空白")
        rows = pin_rows.get((pid, pkg), {})
        for p in pw:
            pr = rows.get(p)
            if pr is None:
                add("ERROR", "POWER_DOMAIN", i, r, f"PWR 腳號 {p} 不在 PIN")
            elif (pr.get("電氣型態") or "").strip() != "PWR":
                add("ERROR", "POWER_DOMAIN", i, r, f"腳 {p} 在 PIN 不是 PWR（是 {pr.get('電氣型態', '')!r}）")
        if (r.get("電壓範圍") or "").strip():
            _, e = parse.volt_range(r["電壓範圍"])
            if e:
                add("ERROR", "POWER_DOMAIN", i, r, e)
    for (pid, pkg), rows in pin_rows.items():
        for no, r in rows.items():
            d = (r.get("domain_id") or "").strip()
            if d and (pid, pkg, d) not in ix.domain:
                add("ERROR", "PIN", 0, r, f"腳 {no} 的 domain_id {d} 不在 POWER_DOMAIN（{pkg}）")

    # I2C
    ds_names = {pid: {(x.get("datasheet腳名") or "").strip().upper() for (p, _), rows in pin_rows.items() if p == pid
                      for x in rows.values()} for pid in parts}
    for i, r in enumerate(sheet(doc, "I2C"), 2):
        if not r:
            continue
        pid = (r.get("part_id") or "").strip()
        if pid not in parts:
            out.append(Issue("ERROR", "I2C", i, pid, "part_id 不在 PART"))
            continue
        mode, amap = (r.get("模式") or "").strip(), {}
        if mode not in I2C_MODE:
            add("ERROR", "I2C", i, r, f"模式「{mode}」不在清單（{'/'.join(I2C_MODE)}）")
            continue
        if mode == "PIN_DECODE":
            pins, e = parse.addr_pins(r.get("位址腳(MSB先)", ""))
            if e:
                add("ERROR", "I2C", i, r, e)
                continue
            seed_empty = (r.get("簽核狀態") or "").strip() in (SEED_OK, SEED_UNVERIFIED) and \
                not (r.get("狀態→7-bit位址") or "").strip()            # MP5926: built-in entry with no table yet
            amap, e = parse.addr_map(r.get("狀態→7-bit位址", ""), len(pins), pins)
            if e and not seed_empty:
                add("ERROR", "I2C", i, r, e)
            known = ds_names.get(pid) or set()
            if known:
                bad = [a for alts in pins for a in alts if a.upper() not in known]
                if bad:
                    out.append(Issue("WARN", "I2C", i, pid, f"位址腳 {', '.join(bad)} 不在本料 PIN 的 datasheet腳名"))
        elif mode == "FIXED_SINGLE":
            _, e = parse.addr7(r.get("狀態→7-bit位址", "") or r.get("同時占用集合", ""))
            if e:
                add("ERROR", "I2C", i, r, e)
        elif mode == "NO_ADDR":
            if parse.kind_port(r.get("kind/port", ""))[0].get("kind") not in ("buffer", "passive"):
                add("ERROR", "I2C", i, r, "NO_ADDR 只給 buffer（repeater）與 passive（被動式電位轉換）用")
        elif mode == "DYNAMIC":
            out.append(Issue("WARN", "I2C", i, pid, "DYNAMIC 第一期不判位址（收錄未生效）"))
        elif mode == "FIXED_SET":
            _, e = parse.addr_set(r.get("同時占用集合", ""))
            if e:
                add("ERROR", "I2C", i, r, e)
            if (r.get("位址腳(MSB先)") or "").strip():
                add("ERROR", "I2C", i, r, "FIXED_SET 不該有位址腳（AT24C16D 腳 1~3 是 NC，不是位址腳）")
        fl = (r.get("可否懸空") or "").strip()
        if fl and fl not in ("是", "否"):
            add("ERROR", "I2C", i, r, f"可否懸空只能填 是／否（現在 {fl!r}）")
        fa = (r.get("懸空視為") or "").strip()
        if fa and fa not in ("0", "1"):
            add("ERROR", "I2C", i, r, f"懸空視為只能填 0／1（現在 {fa!r}）")
        if fl == "否" and (fa or "Z" in " ".join(amap.get("table") or {}).split()):
            add("ERROR", "I2C", i, r, "可否懸空＝否，就不能有「懸空視為」或位址表的 Z 狀態（浮接會不報）")
        _, e = parse.kind_port(r.get("kind/port", ""))
        if e:
            add("ERROR", "I2C", i, r, e)
        _, e = parse.fmax(r.get("fmax_kHz(條件)", ""))
        if e:
            add("ERROR", "I2C", i, r, e)

    # STRAP
    for i, r in enumerate(sheet(doc, "STRAP"), 2):
        if not r:
            continue
        pid, pkg = (r.get("part_id") or "").strip(), (r.get("package_id") or "").strip()
        if (pid, pkg) not in ix.package:
            out.append(Issue("ERROR", "STRAP", i, pid, f"封裝 {pkg!r} 不在 PACKAGE"))
        elif (r.get("腳號") or "").strip() not in pin_rows.get((pid, pkg), {}):
            add("ERROR", "STRAP", i, r, f"腳號 {r.get('腳號', '')} 不在 PIN")
        ip = (r.get("內建上下拉") or "").strip()
        if ip and ip not in INT_PULL:
            add("ERROR", "STRAP", i, r, f"內建上下拉「{ip}」不在清單（{'／'.join(INT_PULL)}）")

    # PARAM: dictionary, unit, numbers, conditions
    for i, r in enumerate(sheet(doc, "PARAM"), 2):
        if not r:
            continue
        pid, p = (r.get("part_id") or "").strip(), (r.get("param_id") or "").strip()
        if pid not in parts:
            out.append(Issue("ERROR", "PARAM", i, pid, "part_id 不在 PART"))
            continue
        d = ix.dict.get(p)
        if d is None:
            add("ERROR", "PARAM", i, r, f"param_id「{p}」不在 DICT（不能自創參數名）")
            continue
        unit = (r.get("單位") or "").strip()
        if p in ENGINE_UNITS and _unit(d.get("標準單位")) != _unit(ENGINE_UNITS[p]):
            add("ERROR", "PARAM", i, r, f"{p} 的標準單位引擎固定用 {ENGINE_UNITS[p]}，DICT 不能改成「{d.get('標準單位', '')}」")
        if _unit(unit) != _unit(d.get("標準單位")):
            add("ERROR", "PARAM", i, r, f"單位「{unit}」要用 DICT 標準單位「{d.get('標準單位', '')}」")
        vals, has_ratio = [], False
        for c in ("min", "typ", "max"):
            v, e = parse.number(r.get(c, ""))
            if p in RATIO_IN and parse.vcc_ratio(r.get(c, "")) is not None:
                v, e = None, "" if c == RATIO_IN[p] else f"VCC 比例只收在 {RATIO_IN[p]} 欄，這格寫不進引擎，請留空"
                has_ratio = True
            if e:
                add("ERROR", "PARAM", i, r, f"{c}：{e}")
            vals.append(v)
        if all(v is None for v in vals) and not has_ratio:
            add("ERROR", "PARAM", i, r, "min/typ/max 全空白")
        lo, _, hi = vals
        if lo is not None and hi is not None and lo > hi:
            add("ERROR", "PARAM", i, r, "min 大於 max")
        _, e = parse.vcc_cond(r.get("VCC條件", ""))
        if e:
            add("ERROR", "PARAM", i, r, f"VCC條件：{e}")
        _, e = parse.current(r.get("電流/其他條件", ""))
        if e:
            add("ERROR", "PARAM", i, r, e)
        if p == "VIL" and not (r.get("max") or "").strip():
            add("ERROR", "PARAM", i, r, "VIL 要有 max（A2 拿它當接收端判低的上限；可寫 0.8 或 0.35×VCC）")
        if p in NEEDS and not any((r.get(c) or "").strip() for c in NEEDS[p][0]):
            add("ERROR", "PARAM", i, r, NEEDS[p][1])
        sized = vals[1:] if p in ("II_MAX", "IOZ_MAX") else vals if p in ("CI", "RPU_INTERNAL", "RPD_INTERNAL") else []
        if any(v is not None and v < 0 for v in sized):
            add("ERROR", "PARAM", i, r, f"{p} 要填大小，不帶負號（漏電的 min 可以是負的）")
        if p == "VOL":
            if not (r.get("max") or "").strip():
                add("ERROR", "PARAM", i, r, "VOL 要有 max（A2 只用 max，不用 typ）")
            cur, _ = parse.current(r.get("電流/其他條件", ""))
            if not cur or cur[0] != "IOL":
                add("ERROR", "PARAM", i, r, "VOL 列要在同一列寫 IOL 條件（例 IOL=16mA），不得跨列拼值")
        known = ds_names.get(pid) or set()
        doms = {k[2].upper() for k in ix.domain if k[0] == pid}
        tgt = parse.names(r.get("適用腳/domain", ""))
        if known and tgt and tgt != ["全部輸入"]:
            bad = [t for t in tgt if t.upper() not in known and t.upper() not in doms]
            if bad:
                out.append(Issue("WARN", "PARAM", i, pid, f"適用腳 {', '.join(bad)} 不在本料 PIN 腳名或 domain"))
    return out


def _adopted(sheet_name: str, row: dict, ix: Index) -> bool:
    """A row with a signature (valid or stale) or a seed counts as 'would be adopted' for ERROR vs DRAFT."""
    s = (row.get("簽核狀態") or "").strip()
    return s in ("已簽核", SEED_OK, SEED_UNVERIFIED) or usable(sheet_name, row, ix)


def blocking(issues: list[Issue]) -> list[Issue]:
    return [x for x in issues if x.level == "ERROR"]
