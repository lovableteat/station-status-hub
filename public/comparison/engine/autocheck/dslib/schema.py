"""Datasheet library (datasheet -> Rule, phase 1): sheet layout of the Excel master and its JSON twin.

Design: ds2rule design v0.2 (12-15, GPT no objection, QA PARTIAL folded in §13), template xlsx v0.2.
Phase-1 changes to the template (reported to the owner 12-22):
  - POWER_DOMAIN and STRAP get a package_id column: PWR / strap pin NUMBERS differ per package (AVC4T774 RSV vs PW).
  - I2C gets 懸空視為 / 名稱 / 通道或兩側 columns so the 38 built-in entries fit (float_as, mux / buffer regex).
  - 簽核狀態 gets 內建沿用 / 內建未驗證 for those seeds (no RD name is invented for them).
Every cell is TEXT. The JSON keeps the column order of each sheet so Excel -> JSON -> Excel is lossless.
"""
from __future__ import annotations

FORMAT = "autocheck-datasheet-lib"
FORMAT_VERSION = 1

ACQ = ("未填", "AI草稿", "人工填", "未找到")                       # 取得狀態
SIGN = ("未簽", "已簽核", "失效待重簽", "內建沿用", "內建未驗證")    # 簽核狀態
SIGNED, STALE, SEED_OK, SEED_UNVERIFIED = "已簽核", "失效待重簽", "內建沿用", "內建未驗證"
APPLY = ("適用", "不適用")                                         # 適用性
ETYPE = ("IN", "OUT_PP", "OUT_OD", "IO", "IO_OD", "OUT_3S", "PWR", "GND", "NC", "ANALOG")
NC_HANDLING = ("必須不接", "允許特定接法", "保留", "DNU")
# internal pull resistor of a pin (owner 12-22: collected with the datasheet, read by the coming 'pull too weak' rule).
# 固定 = always there; 預設開 / 預設關 = programmable, state after power-up. Its value: PARAM RPU_INTERNAL / RPD_INTERNAL
INT_PULL = ("無", "PU 固定", "PU 預設開", "PU 預設關", "PD 固定", "PD 預設開", "PD 預設關", "PU/PD 預設關")
I2C_MODE = ("PIN_DECODE", "FIXED_SINGLE", "FIXED_SET", "NO_ADDR", "DYNAMIC")   # NO_ADDR = repeater / buffer

# the four status / signature columns every signed sheet ends with
STATUS_COLS = ["取得狀態", "簽核狀態", "適用性", "簽核人", "簽核日", "簽核雜湊"]
# not part of the signed content: the signature itself
SIG_COLS = ("簽核狀態", "簽核雜湊")

SHEETS: dict[str, dict] = {
    "PART": {
        "cols": ["part_id", "原廠", "完整MPN", "mpn_regex(已簽核才用)", "類別", "datasheet 名稱/版次", "URL或檔案SHA",
                 "頁碼/證據"] + STATUS_COLS,
        "key": ["part_id"],
    },
    "PACKAGE": {
        "cols": ["part_id", "package_id", "原廠封裝代碼", "物理腳號集合", "腳數", "頁碼/證據"] + STATUS_COLS,
        "key": ["part_id", "package_id"],
    },
    "POWER_DOMAIN": {
        "cols": ["part_id", "package_id", "domain_id", "PWR 腳號", "電壓範圍", "頁碼/證據"] + STATUS_COLS,
        "key": ["part_id", "package_id", "domain_id"],
    },
    "PIN": {
        "cols": ["part_id", "package_id", "腳號", "datasheet腳名", "電氣型態", "功能角色", "適用模式", "domain_id",
                 "內建上下拉", "NC處理", "未用時處理", "頁碼/證據"] + STATUS_COLS,
        "key": ["part_id", "package_id", "腳號"],
    },
    "I2C": {
        "cols": ["part_id", "模式", "位址腳(MSB先)", "狀態→7-bit位址", "同時占用集合", "可否懸空", "懸空視為",
                 "fmax_kHz(條件)", "kind/port", "名稱", "頁碼/證據"] + STATUS_COLS,
        "key": ["part_id"],
    },
    "STRAP": {
        "cols": ["part_id", "package_id", "腳號", "允許狀態", "狀態→意義", "內建上下拉", "懸空行為", "取樣時機", "可分壓",
                 "頁碼/證據"] + STATUS_COLS,
        "key": ["part_id", "package_id", "腳號"],
    },
    "PARAM": {
        "cols": ["part_id", "param_id", "適用腳/domain", "VCC條件", "電流/其他條件", "溫度/模式", "min", "typ", "max",
                 "單位", "表名/欄/列/原文"] + STATUS_COLS,
        # PARAM may hold several rows of one parameter (one complete condition set each): the key is the row content
        "key": ["part_id", "param_id", "適用腳/domain", "VCC條件", "電流/其他條件", "溫度/模式"],
    },
    "DICT": {"cols": ["param_id", "中文名", "標準單位", "吃它的規則", "必填類別", "dict版本"], "key": ["param_id"]},
    "CONSUMER": {"cols": ["Fact", "目標 YAML 欄位", "Rule ID", "檢查目標/選列規則", "支援條件", "不支援時行為"], "key": []},
    "CATEGORY": {"cols": ["類別", "必填分頁", "必填參數", "真板依據"], "key": ["類別"]},
}
SIGNED_SHEETS = ("PART", "PACKAGE", "POWER_DOMAIN", "PIN", "I2C", "STRAP", "PARAM")
NOTES_SHEET = "說明"
SHEET_ORDER = [NOTES_SHEET, "PART", "PACKAGE", "POWER_DOMAIN", "PIN", "I2C", "STRAP", "PARAM", "DICT", "CONSUMER",
               "CATEGORY"]

# drop-down lists written into the Excel file (column -> allowed values); PARAM.param_id points at DICT
ENUMS = {"取得狀態": ACQ, "簽核狀態": SIGN, "適用性": APPLY, "電氣型態": ETYPE, "NC處理": NC_HANDLING, "模式": I2C_MODE,
         "內建上下拉": INT_PULL}


def key_of(sheet: str, row: dict) -> tuple[str, ...]:
    return tuple((row.get(c) or "").strip() for c in SHEETS[sheet]["key"])
